use gen_domain::{catalog::builtin_catalog, checks, commands::apply_batch, document, pcb::*, *};
use std::collections::BTreeSet;

fn board() -> ProjectSnapshot {
    generator::generate(
        &DesignIntent {
            template: "resistorLab".into(),
            name: "Géométrie".into(),
            input_voltage: 12.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap()
}
fn at(x: f64, y: f64) -> Point {
    Point { x, y }
}
fn trace(id: &str, layer: &str, points: Vec<Point>) -> Trace {
    Trace {
        id: id.into(),
        net_id: "vin".into(),
        layer: layer.into(),
        width: 0.4,
        points,
    }
}
fn via(position: Point) -> Via {
    Via {
        id: "interlayer".into(),
        net_id: "vin".into(),
        position,
        drill: 0.4,
        diameter: 0.8,
    }
}
#[test]
fn copper_edge_includes_trace_and_annular_ring_and_honours_a_stricter_board() {
    let mut p = board();
    p.traces = vec![trace("near-edge", "B.Cu", vec![at(50., 0.7), at(55., 0.7)])];
    p.vias = vec![via(at(55., 0.9))];
    assert!(!error(&p, "drc.trace-edge"));
    assert!(!error(&p, "drc.via-edge"));
    p.board.clearance = 0.55;
    assert!(error(&p, "drc.trace-edge"));
    assert!(error(&p, "drc.via-edge"));
    p.board.clearance = 0.25;
    p.traces[0].points[0].y = 0.5;
    p.vias[0].position.y = 0.8;
    assert!(error(&p, "drc.trace-edge"));
    assert!(error(&p, "drc.via-edge"));
}

#[test]
fn antenna_reservation_follows_the_pin_origin_on_both_faces() {
    let mut p = generator::demo(&builtin_catalog());
    let d = catalog::definition(&p, "esp32-devkit").unwrap().clone();
    let at = Point { x: 60., y: 45. };
    for angle in [0., 90., 180., 270., 36.] {
        let arm = p
            .components
            .iter_mut()
            .find(|c| c.definition_id == d.id)
            .unwrap();
        arm.position = at;
        arm.rotation = angle;
        let local = |x, y| translate(at, rotate(Point { x, y }, angle));
        let keepout = antenna_keepout(&d, angle).unwrap().at(at);
        let inside = local(0., -27.);
        assert!(keepout.segment_gap(inside, inside) < 1e-6);
        let outside = local(0., -10.);
        assert!(keepout.segment_gap(outside, outside) > 9.);
        for layer in ["B.Cu", "F.Cu"] {
            p.traces = vec![trace(
                "probe",
                layer,
                vec![local(-10., -26.), local(10., -26.)],
            )];
            assert!(!Footprint::new(&d, angle).clears_copper(&p, at));
            assert!(
                checks::check(&p)
                    .iter()
                    .any(|m| m.code == "drc.antenna" && m.severity == "warning")
            );
        }
        p.traces.clear();
        p.vias = vec![via(inside)];
        assert!(checks::check(&p).iter().any(|m| m.code == "drc.antenna"));
        p.vias.clear();
        assert!(!checks::check(&p).iter().any(|m| m.code == "drc.antenna"));
    }
}

#[test]
fn new_ports_face_free_edges_in_model_coordinates_without_moving_old_footprints() {
    let catalogue = builtin_catalog();
    let mut p = document::empty("ports".into(), "Bords".into(), 36., 36.);
    let insert = |p: &ProjectSnapshot, id: &str| {
        apply_batch(
            p,
            &CommandBatch {
                expected_revision: p.revision,
                commands: vec![ProjectCommand::InsertComponent {
                    definition_id: id.into(),
                }],
            },
            &catalogue,
        )
        .unwrap()
    };
    // The four terminal blocks cannot share an edge on this small board.
    for angle in [0., 90., 180., 270.] {
        let next = insert(&p, "terminal");
        assert!(next.components.starts_with(&p.components));
        let c = next.components.last().unwrap();
        let d = catalog::definition(&next, &c.definition_id).unwrap();
        assert_eq!(c.rotation, angle);
        assert!(locked(c, d));
        assert_eq!(next.schematic[&c.id].rotation, 0.);
        let port = translate(c.position, rotate(at(0., d.depth / 2.), angle));
        let edge = port.x.min(port.y).min(36. - port.x).min(36. - port.y);
        assert!((edge - p.board.clearance - 1.).abs() < EPS);
        assert!(checks::check(&next).iter().all(|d| d.severity != "error"));
        p = next;
    }
    // A fifth part may still use the interior, allowing a manual adjustment.
    let crowded = insert(&p, "terminal");
    assert_eq!(crowded.components.last().unwrap().position, at(18., 18.));

    // At 40 mm the corner holes leave the board clearance but preclude
    // the preferred extra millimetre. At 42 mm there is room for both.
    for (height, extra) in [(40., 0.), (42., 1.)] {
        let narrow = document::empty("devkit".into(), "Carte étroite".into(), 80., height);
        let p = insert(&narrow, "esp32-devkit");
        let c = &p.components[0];
        assert_eq!(c.rotation, 90.);
        let d = catalog::definition(&p, &c.definition_id).unwrap();
        assert!((c.position.x - d.depth / 2. - p.board.clearance - extra).abs() < EPS);
        assert!(checks::check(&p).iter().all(|d| d.severity != "error"));
    }
    let pico = insert(
        &document::empty("pico".into(), "Carte".into(), 90., 90.),
        "raspberry-pi-pico",
    );
    let c = &pico.components[0];
    let d = catalog::definition(&pico, &c.definition_id).unwrap();
    assert!((c.position.y - d.depth / 2. - 1.25).abs() < EPS);
    let mut previous = d.clone();
    previous.depth += 0.1;
    let versioned = catalog::insertion_profile(&[previous], d).unwrap();
    assert_ne!(d.id, versioned.id);
    assert!(locked(c, &versioned));
}

#[test]
fn edge_insertion_slides_along_the_board_when_copper_blocks_the_centre() {
    let mut p = board();
    let cat = builtin_catalog();
    let d = cat.iter().find(|d| d.id == "supply-dc").unwrap();
    let target = at(60., 85.25);
    let f = Footprint::new(d, 0.);
    let x = target.x + f.pads[0].center.x;
    p.traces
        .push(trace("vertical", "B.Cu", vec![at(x, 70.), at(x, 88.)]));
    assert!(!f.clears_copper(&p, target));
    let (pos, rotation) = insertion(&p, d, &BTreeSet::new()).unwrap();
    assert_eq!(rotation, 0.);
    assert_eq!(pos.y, target.y);
    assert_ne!(pos.x, target.x);
    assert!(f.clears_copper(&p, pos));
}

#[test]
fn insertion_finds_a_free_lane_even_when_copper_blocks_the_centre_and_edges() {
    let mut p = board();
    let def = catalog::definition(&p, &p.components[1].definition_id)
        .unwrap()
        .clone();
    let footprint = Footprint::new(&def, 0.);
    let gap = p.board.clearance;
    let x = footprint.pads[0].center.x;
    let positions = [
        gap - footprint.bounds.min.x,
        5.6 + gap - footprint.bounds.min.x,
        60.,
        114.4 - gap - footprint.bounds.max.x,
        120. - gap - footprint.bounds.max.x,
    ];
    for (i, cx) in positions.into_iter().enumerate() {
        let line = cx + x;
        p.traces.push(trace(
            &format!("lane-{i}"),
            "F.Cu",
            vec![at(line, 0.), at(line, 90.)],
        ));
    }
    let site = find_space(
        &p.board,
        &[footprint.bounds],
        &[],
        at(60., 45.),
        gap,
        |pos| footprint.clears_copper(&p, pos),
    )
    .unwrap();
    assert!(footprint.clears_copper(&p, site));
    assert!(site.x > 10. && site.x < 110.);
    assert!((site.x - 60.).abs() > 1.);
}

fn error(p: &ProjectSnapshot, code: &str) -> bool {
    checks::check(p)
        .iter()
        .any(|d| d.severity == "error" && d.code == code)
}
#[test]
fn pad_profile_is_exact_after_rotation_for_both_sided_and_surface_parts() {
    let mut d = board().definitions.remove(0);
    let pin = &mut d.pins[0];
    pin.x = 2.;
    pin.y = 0.;
    pin.pad = Some(PadGeometry {
        width: 4.,
        height: 1.,
        drill: None,
        shape: "rect".into(),
    });
    let rect = pad(&d, &d.pins[0], at(15., 10.), 90.);
    assert_eq!(rect.layers, FRONT);
    assert!(checks::distance(rect.center, at(15., 12.)) < EPS);
    assert!((rect.shape.segment_gap(at(16., 11.), at(16., 14.)) - 0.5).abs() < EPS);
    assert!(rect.shape.segment_gap(at(15., 11.), at(15., 14.)) <= EPS);
    d.pins[0].pad = Some(PadGeometry {
        width: 4.,
        height: 1.,
        drill: Some(0.5),
        shape: "oval".into(),
    });
    let oval = pad(&d, &d.pins[0], at(15., 10.), 90.);
    assert_eq!(oval.layers, BOTH);
    // The corner of the rectangular envelope lies outside the rounded end.
    assert!(oval.shape.segment_gap(at(15.5, 14.), at(15.5, 14.)) > 0.2);
    let outside = Shape::disk(at(15., 15.), 0.5);
    assert!((outside.gap(oval.shape) - 0.5).abs() < EPS);
    assert!((outside.gap(rect.shape) - 0.5).abs() < EPS);
}

#[test]
fn a_surface_terminal_has_no_back_contact_and_a_via_cannot_duplicate_a_hole() {
    let mut p = board();
    let n = p.nets[0].clone();
    let source = node_pad(&p, &n.nodes[0]).unwrap().center;
    let load = node_pad(&p, &n.nodes[1]).unwrap().center;
    let d = p
        .definitions
        .iter_mut()
        .find(|d| d.kind == "source")
        .unwrap();
    d.pins[0].pad.as_mut().unwrap().drill = None;
    p.traces.push(trace("return", "B.Cu", vec![source, load]));
    assert!(!checks::net_is_routed(&p, &n));
    assert_eq!(copper_anchors(&p), BTreeSet::from(["load".into()]));
    let bridge = at(35., 45.);
    p.traces.push(trace("out", "F.Cu", vec![source, bridge]));
    assert!(!checks::net_is_routed(&p, &n));
    p.vias.push(via(bridge));
    assert!(checks::net_is_routed(&p, &n));
    assert!(airwires(&p).iter().all(|w| w.net_id != n.id));
    p.vias[0].position = load;
    assert!(error(&p, "drc.drill-overlap"));
}

#[test]
fn dangling_copper_reports_the_free_face_without_inventing_a_missing_connection() {
    let mut p = board();
    let rail = &p.nets[0];
    let a = node_pad(&p, &rail.nodes[0]).unwrap().center;
    let b = node_pad(&p, &rail.nodes[1]).unwrap().center;
    let mid = at((a.x + b.x) / 2., (a.y + b.y) / 2.);
    let tip = at(mid.x, mid.y + 8.);
    p.traces = vec![
        trace("rail", "F.Cu", vec![a, b]),
        trace("spur", "F.Cu", vec![mid, tip]),
    ];
    let check = checks::board_check(&p);
    assert!(check.airwires.iter().all(|w| w.net_id != rail.id));
    assert_eq!(check.open_copper.len(), 1);
    let end = &check.open_copper[0];
    assert_eq!(end.id, "spur");
    assert_eq!(end.position, tip);
    assert_eq!(end.layer.as_deref(), Some("F.Cu"));
    assert!(check.diagnostics.iter().any(|d| d.code == "drc.dangling"));
    p.vias.push(via(tip));
    let check = checks::board_check(&p);
    assert_eq!(check.open_copper.len(), 1);
    assert!(check.open_copper[0].via);
    assert_eq!(check.open_copper[0].layer.as_deref(), Some("B.Cu"));
    p.traces.push(trace("return", "B.Cu", vec![tip, b]));
    let check = checks::board_check(&p);
    assert!(check.open_copper.is_empty());
    assert!(!check.diagnostics.iter().any(|d| d.code == "drc.dangling"));
}

#[test]
fn continuous_path_reconciles_every_copper_island_it_crosses() {
    let mut p = board();
    let mut middle = p.components[1].clone();
    middle.position = at(49., 25.);
    middle.id = "middle".into();
    middle.reference = "R2".into();
    p.components.push(middle);
    p.nets[0].nodes.push(PinRef {
        component_id: "middle".into(),
        pin_id: "1".into(),
    });
    document::initialize_symbols(&mut p);
    let n = p.nets[0].clone();
    let terminal = |i: usize| node_pad(&p, &n.nodes[i]).unwrap().center;
    let (a, b, c) = (terminal(0), terminal(1), terminal(2));
    p.traces
        .push(trace("branch", "F.Cu", vec![c, at(c.x, 50.)]));
    let mut graph = CopperGraph::new(&p, &n);
    assert_eq!(graph.bridges().len(), 2);
    p.traces.push(trace("horizontal", "B.Cu", vec![a, b]));
    assert!(graph.append_path(&p, 1, 0));
    assert_eq!(graph.bridges().len(), 1);
    assert_eq!(
        graph.bridges().len(),
        CopperGraph::new(&p, &n).bridges().len()
    );
    p.vias.push(via(at(c.x, a.y)));
    assert!(graph.append_path(&p, 2, 0));
    assert!(graph.connected(&n) && checks::net_is_routed(&p, &n));
    assert!(graph.bridges().is_empty());
}

#[test]
fn incremental_routing_rejects_disconnected_or_wrong_net_copper_without_mutating_the_graph() {
    let mut p = board();
    let net = &p.nets[0];
    let a = node_pad(&p, &net.nodes[0]).unwrap().center;
    let b = node_pad(&p, &net.nodes[1]).unwrap().center;
    let joint = at((a.x + b.x) / 2., (a.y + b.y) / 2.);
    let mut graph = CopperGraph::new(&p, net);
    p.traces = vec![
        trace("a", "F.Cu", vec![a, joint]),
        trace("b", "B.Cu", vec![joint, b]),
    ];
    assert!(!graph.append_path(&p, 0, 0));
    assert_eq!(graph.bridges().len(), 1);
    assert!(graph.islands.iter().all(|i| i.traces.is_empty()));
    p.vias.push(via(joint));
    p.vias[0].net_id.clone_from(&p.nets[1].id);
    assert!(!graph.append_path(&p, 0, 0));
    p.vias[0].net_id.clone_from(&net.id);
    assert!(graph.append_path(&p, 0, 0));
    assert!(graph.connected(net));
    assert!(checks::net_is_routed(&p, net));
    assert!(graph.islands[0].open_ends.is_empty());
}

#[test]
fn two_new_paths_can_join_through_a_preserved_floating_fragment() {
    let mut p = board();
    let net = &p.nets[0];
    let a = node_pad(&p, &net.nodes[0]).unwrap().center;
    let b = node_pad(&p, &net.nodes[1]).unwrap().center;
    let c = at(a.x + (b.x - a.x) / 3., a.y);
    let d = at(b.x - (b.x - a.x) / 3., b.y);
    p.traces = vec![trace("reuse", "F.Cu", vec![c, d])];
    let mut graph = CopperGraph::new(&p, net);
    p.traces.push(trace("first", "F.Cu", vec![a, c]));
    p.traces.push(trace("last", "F.Cu", vec![d, b]));
    assert!(graph.append_path(&p, 1, 0));
    assert!(graph.connected(net));
    assert_eq!(graph.islands[0].traces.len(), 3);
    assert!(graph.islands[0].open_ends.is_empty());
    assert!(checks::net_is_routed(&p, net));
}

#[test]
fn duplicate_endpoints_do_not_hide_an_open_branch() {
    let mut p = board();
    let a = node_pad(&p, &p.nets[0].nodes[0]).unwrap().center;
    let b = node_pad(&p, &p.nets[0].nodes[1]).unwrap().center;
    let tip = at(b.x + 5., b.y);
    p.traces = vec![trace("spur", "F.Cu", vec![a, b, tip, tip])];
    let report = checks::board_check(&p);
    assert_eq!(report.open_copper.len(), 1);
    assert_eq!(report.open_copper[0].position, tip);
    p.traces[0].points.reverse();
    let report = checks::board_check(&p);
    assert_eq!(report.open_copper.len(), 1);
    assert_eq!(report.open_copper[0].position, tip);
    p.traces[0].points = vec![a, a];
    assert!(copper_anchors(&p).is_empty());
    // A wide zero-length segment between two stubs is absent from KiCad.
    let mid = at((a.x + b.x) / 2., (a.y + b.y) / 2.);
    p.traces = vec![
        trace("left", "F.Cu", vec![a, at(mid.x - 0.8, mid.y)]),
        trace("right", "F.Cu", vec![at(mid.x + 0.8, mid.y), b]),
        trace("empty", "F.Cu", vec![mid, mid]),
    ];
    p.traces[2].width = 2.;
    assert!(!checks::net_is_routed(&p, &p.nets[0]));
}

#[test]
fn drill_web_is_checked_even_for_same_net_holes_and_surface_mount_pads_are_reported() {
    let mut p = board();
    let mut second = via(at(40., 25.));
    second.id = "second".into();
    p.vias = vec![via(at(40.5, 25.)), second];
    assert!(error(&p, "drc.drill-clearance"));
    p.vias[0].position.x = 40.4 + p.board.clearance;
    assert!(!error(&p, "drc.drill-clearance"));
    p.vias.pop();
    let pad = node_pad(&p, &p.nets[0].nodes[0]).unwrap();
    p.vias[0].position = at(
        pad.center.x + (pad.drill.unwrap() + 0.4) / 2. + 0.1,
        pad.center.y,
    );
    assert!(error(&p, "drc.drill-clearance"));
    let source = p
        .definitions
        .iter_mut()
        .find(|d| d.kind == "source")
        .unwrap();
    source.pins[0].pad.as_mut().unwrap().drill = None;
    p.vias[0].position = pad.center;
    assert!(checks::check(&p).iter().any(|d| d.code == "drc.via-in-pad"));
}

#[test]
fn editing_only_trims_incident_segments_and_ignores_zero_length_steps() {
    let mut p = board();
    let source = node_pad(&p, &p.nets[0].nodes[0]).unwrap().center;
    let path = vec![
        at(10., 35.),
        at(10., 45.),
        source,
        at(19., 45.),
        at(19., 38.),
    ];
    p.traces.push(trace("original", "F.Cu", path.clone()));
    let mut next = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: vec![
                ProjectCommand::MoveComponent {
                    id: "source".into(),
                    x: 20.,
                    y: 18.,
                },
                ProjectCommand::AddTrace {
                    layer: "B.Cu".into(),
                    net_id: "vin".into(),
                    width: 0.4,
                    points: vec![at(80., 38.), at(80., 38.), at(85., 38.)],
                },
            ],
        },
        &[],
    )
    .unwrap();
    assert_eq!(next.traces.len(), 3);
    assert_eq!(next.traces[0].id, "original");
    assert_eq!(next.traces[0].points, path[0..2]);
    assert_eq!(next.traces[1].points, path[3..5]);
    assert_eq!(next.traces[2].points.len(), 2);
    assert_eq!(p.traces[0].points, path);
    next.traces
        .push(trace("through-hole", "F.Cu", vec![at(4., 1.), at(4., 14.)]));
    assert!(error(&next, "drc.mounting-hole"));
}

#[test]
fn fixed_and_automatic_families_can_each_be_overridden() {
    let p = board();
    let mut c = p.components[0].clone();
    let catalogue = builtin_catalog();
    for (id, default) in [
        ("supply-dc", true),
        ("source-ac", true),
        ("source-current", true),
        ("regulator-7805", true),
        ("buck-lm2596", true),
        ("esp32-devkit", true),
        ("raspberry-pi-pico", true),
        ("terminal", true),
        ("battery-liion-18650", true),
        ("solar-panel-6v-1w", true),
        ("resistor", false),
        ("led", false),
    ] {
        let d = catalogue.iter().find(|d| d.id == id).unwrap();
        c.definition_id = id.into();
        c.placement_locked = None;
        assert_eq!(locked(&c, d), default, "{id}");
        c.placement_locked = Some(!default);
        assert_eq!(locked(&c, d), !default, "{id}");
    }
}

#[test]
fn check_and_board_view_share_residual_links_and_distinguish_floating_copper() {
    let mut p = board();
    p.traces
        .push(trace("unused", "B.Cu", vec![at(21., 27.), at(23., 27.)]));
    let checks::BoardCheck {
        diagnostics,
        airwires: links,
        open_copper,
    } = checks::board_check(&p);
    assert_eq!(open_copper.len(), 2);
    assert!(
        open_copper
            .iter()
            .all(|tip| tip.id == "unused" && tip.layer.as_deref() == Some("B.Cu"))
    );
    assert_eq!(links, airwires(&p));
    assert!(
        diagnostics
            .iter()
            .any(|d| d.code == "drc.floating-copper" && d.severity == "warning")
    );
    assert_eq!(diagnostics.len(), checks::check(&p).len());
    p.vias.push(via(at(21., 27.)));
    p.vias.push(Via {
        id: "second".into(),
        ..via(at(21.3, 27.))
    });
    assert!(error(&p, "drc.drill-overlap"));
    p.vias[1].position.x = 22.;
    assert!(!error(&p, "drc.drill-overlap"));
}
