use gen_application::{Session, layout, routing};
use gen_domain::{
    catalog::builtin_catalog,
    checks::{check, distance},
    *,
};
use std::{sync::atomic::AtomicBool, time::Instant};

const TEMPLATES: [&str; 15] = [
    "resistorLab",
    "linearSupply",
    "rectifierSupply",
    "timerOscillator",
    "powerDriver",
    "motorDriver",
    "opticalLab",
    "displayLab",
    "gardenRobot",
    "rainwaterSystem",
    "solarCharging",
    "machineCarriage",
    "conveyorCell",
    "pneumaticStation",
    "robotArm",
];

fn fixtures() -> Vec<(String, ProjectSnapshot)> {
    let catalog = builtin_catalog();
    let mut fixtures = Vec::new();
    for (i, template) in TEMPLATES.iter().enumerate() {
        let intent = DesignIntent {
            name: template.to_string(),
            template: template.to_string(),
            input_voltage: if *template == "solarCharging" {
                6.
            } else {
                12.
            },
            load_current: if *template == "timerOscillator" {
                0.02
            } else {
                1.
            },
            board_width: if i < 6 { 120. } else { 200. },
            board_height: if i < 6 { 90. } else { 140. },
        };
        let session = Session::new(generator::generate(&intent, &catalog).unwrap()).unwrap();
        if session.project.assembly.is_some() {
            for board in ["control", "drive"] {
                fixtures.push((
                    format!("{template}/{board}"),
                    session.snapshot_for(Some(board)).unwrap(),
                ));
            }
        } else {
            fixtures.push((template.to_string(), session.project));
        }
    }
    fixtures
}

fn assert_clean(name: &str, p: &ProjectSnapshot) {
    let errors: Vec<_> = check(p)
        .into_iter()
        .filter(|d| {
            d.severity == "error"
                || matches!(
                    d.code.as_str(),
                    "drc.zero-segment"
                        | "drc.antenna"
                        | "drc.dangling"
                        | "drc.floating-copper"
                        | "drc.via-isolated"
                )
        })
        .collect();
    assert!(errors.is_empty(), "{name} {errors:?}");
    for t in &p.traces {
        for s in t.points.windows(2) {
            let dx = (s[0].x - s[1].x).abs();
            let dy = (s[0].y - s[1].y).abs();
            assert!(
                dx.min(dy) < 1e-6 || (dx - dy).abs() < 1e-6,
                "{name} segment {s:?}"
            );
            assert!(distance(s[0], s[1]) >= 1e-7);
        }
    }
}

#[test]
fn legacy_antenna_copper_is_reported_preserved_and_only_removed_on_request() {
    let mut p = generator::demo(&builtin_catalog());
    let net = p.nets.iter().find(|n| n.name == "3V3").unwrap();
    let pin = net
        .nodes
        .iter()
        .find(|pin| pin.component_id == "esp32")
        .unwrap();
    let a = catalog::pin_position(&p, pin).unwrap();
    let b = Point {
        x: a.x + 12.7,
        y: a.y,
    };
    p.traces.push(Trace {
        id: "legacy-track".into(),
        net_id: net.id.clone(),
        layer: "B.Cu".into(),
        width: 0.3,
        points: vec![a, b],
    });
    p.vias.push(Via {
        id: "legacy-via".into(),
        net_id: net.id.clone(),
        position: b,
        diameter: 0.8,
        drill: 0.4,
    });
    let preview = |policy| {
        layout::preview(&p, PcbLayoutMode::Combined, policy, &AtomicBool::new(false)).unwrap()
    };
    let keep = preview(CopperPolicy::Preserve);
    assert!(keep.traces.starts_with(&p.traces) && keep.vias.starts_with(&p.vias));
    assert!(keep.warnings.iter().any(|w| w.contains("antenne")));
    assert!(!keep.poses.iter().any(|pose| pose.id == "esp32"));
    let fresh = preview(CopperPolicy::Reroute);
    assert!(fresh.applicable);
    assert_eq!(fresh.after.missing_connections, 0);
    assert!(!fresh.diagnostics.iter().any(|d| d.code == "drc.antenna"));
    assert!(!fresh.traces.contains(&p.traces[0]) && !fresh.vias.contains(&p.vias[0]));
}

fn length(p: &ProjectSnapshot) -> f64 {
    p.traces
        .iter()
        .flat_map(|t| t.points.windows(2))
        .map(|s| distance(s[0], s[1]))
        .sum()
}

#[test]
fn large_common_rail_routes_reproducibly_and_repairs_only_missing_branches() {
    let (_, mut p) = fixtures().remove(0);
    let resistor = p
        .components
        .iter()
        .find(|c| c.id == "load")
        .unwrap()
        .clone();
    p.board.width = 436.;
    p.board.height = 180.;
    p.components = (0..256)
        .map(|i| ComponentInstance {
            id: format!("r-{i}"),
            reference: format!("R{}", i + 1),
            position: Point {
                x: 18. + 26. * (i % 16) as f64,
                y: 10. + 10. * (i / 16) as f64,
            },
            ..resistor.clone()
        })
        .collect();
    p.nets = vec![Net {
        id: "common".into(),
        name: "GND".into(),
        nodes: p
            .components
            .iter()
            .map(|c| PinRef {
                component_id: c.id.clone(),
                pin_id: "1".into(),
            })
            .collect(),
    }];
    p.schematic.clear();
    document::initialize_symbols(&mut p);
    let cancel = AtomicBool::new(false);
    let routed = routing::route(&p, &cancel).unwrap();
    assert_clean("full rail", &routed);
    assert!(routed.vias.is_empty());
    assert_eq!(routed.traces.len(), p.components.len() - 1);
    assert!(pcb::airwires(&routed).is_empty());
    let mut partial = routed.clone();
    partial.traces = routed
        .traces
        .into_iter()
        .enumerate()
        .filter_map(|(i, t)| (i % 7 != 0).then_some(t))
        .collect();
    assert!(!pcb::airwires(&partial).is_empty());
    let repaired = routing::route(&partial, &cancel).unwrap();
    assert_clean("repaired rail", &repaired);
    assert!(pcb::airwires(&repaired).is_empty());
    assert!(repaired.traces.starts_with(&partial.traces));
    assert_eq!(repaired, routing::route(&partial, &cancel).unwrap());
}

#[test]
fn a_missing_via_only_needs_one_hole_even_off_the_grid() {
    let cancel = AtomicBool::new(false);
    let mut p = fixtures().remove(0).1;
    let n = &p.nets[0];
    let a = pcb::node_pad(&p, &n.nodes[0]).unwrap().center;
    let b = pcb::node_pad(&p, &n.nodes[1]).unwrap().center;
    let at = Point {
        x: 41.137,
        y: a.y - 7.393,
    };
    for (layer, pad) in [("F.Cu", a), ("B.Cu", b)] {
        p.traces.push(Trace {
            id: format!("existing-{}", p.traces.len()),
            net_id: n.id.clone(),
            layer: layer.into(),
            width: 0.4,
            points: vec![pad, Point { x: pad.x, y: at.y }, at],
        });
    }
    let fixed = routing::route(&p, &cancel).unwrap();
    assert!(fixed.traces.starts_with(&p.traces));
    assert_eq!(fixed.traces.iter().filter(|t| t.net_id == n.id).count(), 2);
    let vias: Vec<_> = fixed.vias.iter().filter(|v| v.net_id == n.id).collect();
    assert_eq!(vias.len(), 1);
    assert_eq!(vias[0].position, at);
    assert_clean("via", &fixed);
    assert!(pcb::airwires(&fixed).is_empty());
}

#[test]
fn repair_reuses_clipped_tracks_and_vias_without_erasing_preserved_copper() {
    let cancel = AtomicBool::new(false);
    for (name, p) in fixtures().into_iter().filter(|(name, _)| {
        matches!(
            name.as_str(),
            "powerDriver" | "displayLab" | "rainwaterSystem"
        )
    }) {
        let preview =
            layout::preview(&p, PcbLayoutMode::Combined, CopperPolicy::Preserve, &cancel).unwrap();
        let placed = commands::apply_batch(
            &p,
            &CommandBatch {
                expected_revision: p.revision,
                commands: layout::commands(&preview),
            },
            &[],
        )
        .unwrap();
        let ids: &[&str] = match name.as_str() {
            "powerDriver" => &["source", "esp32", "led-r"],
            "displayLab" => &["esp32", "sda-pullup"],
            _ => &["esp32", "pump-driver", "lcd", "scl-pullup"],
        };
        let mut clipped = 0;
        for &id in ids {
            // The wide LCD has to clear the pump and its driver.
            let (x, y) = if id == "lcd" {
                (0.75, 0.84)
            } else {
                (0.78, 0.48)
            };
            let moved = commands::apply_batch(
                &placed,
                &CommandBatch {
                    expected_revision: placed.revision,
                    commands: vec![ProjectCommand::MoveComponent {
                        id: id.into(),
                        x: x * p.board.width,
                        y: y * p.board.height,
                    }],
                },
                &[],
            )
            .unwrap();
            let before = checks::board_check(&moved);
            assert!(
                !before.diagnostics.iter().any(|d| d.severity == "error"),
                "{name} {id}"
            );
            assert!(!before.airwires.is_empty(), "{name} {id}");
            // A direct run to a relocated component may disappear entirely.
            // Exercise at least two actual clipping cases on each board.
            clipped += usize::from(!before.open_copper.is_empty());
            let fixed = routing::route(&moved, &cancel).unwrap();
            assert_eq!(fixed.components, moved.components);
            assert!(fixed.traces.starts_with(&moved.traces));
            assert!(fixed.vias.starts_with(&moved.vias));
            assert!(pcb::airwires(&fixed).is_empty(), "{name} {id}");
            assert!(
                checks::board_check(&fixed).open_copper.is_empty(),
                "{name} {id}"
            );
            assert_clean(id, &fixed);
        }
        assert!(clipped >= 2, "{name}");
    }
}

#[test]
fn route_examples() {
    let boards = fixtures();
    assert_eq!(boards.len(), 19);
    let cancel = AtomicBool::new(false);
    let (mut n, mut baseline, mut optimized) = (0, 0., 0.);
    for (name, p) in boards {
        assert_clean(&name, &p);
        let routed = routing::route(&p, &cancel).unwrap();
        assert_clean(&name, &routed);
        assert!(
            pcb::airwires(&routed).is_empty(),
            "{name} {:?}",
            pcb::airwires(&routed)
        );
        let start = Instant::now();
        let preview =
            layout::preview(&p, PcbLayoutMode::Combined, CopperPolicy::Preserve, &cancel).unwrap();
        assert!(preview.applicable, "{name} {:?}", preview.diagnostics);
        let next = commands::apply_batch(
            &p,
            &CommandBatch {
                expected_revision: p.revision,
                commands: layout::commands(&preview),
            },
            &[],
        )
        .unwrap();
        assert_clean(&name, &next);
        assert_eq!(next.schematic, p.schematic);
        assert_eq!(next.nets, p.nets);
        assert_eq!(next.traces, preview.traces);
        assert_eq!(next.vias, preview.vias);
        assert_eq!(pcb::silkscreen(&next).unwrap(), preview.silkscreen);
        assert!(
            pcb::airwires(&next).is_empty(),
            "{name} {:?}",
            pcb::airwires(&next)
        );
        assert!(length(&next) <= length(&routed) + 0.001);
        assert_eq!(next.components.len(), p.components.len());
        for (c, original) in next.components.iter().zip(&p.components) {
            if pcb::locked(original, catalog::definition(&p, &c.definition_id).unwrap()) {
                assert_eq!(c, original);
            }
        }
        n += next.nets.len();
        baseline += length(&routed);
        optimized += length(&next);
        println!(
            "{name}: {} nets, {:.1} -> {:.1} mm, {} -> {} vias, {} moves, {:?}",
            p.nets.len(),
            length(&routed),
            length(&next),
            routed.vias.len(),
            next.vias.len(),
            preview.poses.len(),
            start.elapsed()
        );
    }
    assert_eq!(n, 153);
    assert!(optimized < baseline * 0.95);
    println!("Total {n} nets, {baseline:.1} -> {optimized:.1} mm");
}

#[test]
fn generated_sheets_keep_all_terminals_and_names_clear_of_symbols() {
    for (name, p) in fixtures() {
        let wires = symbols::wires(&p);
        assert_eq!(wires, symbols::wires(&p), "{name} must be deterministic");
        let bodies: Vec<_> = p
            .components
            .iter()
            .map(|c| {
                let model = symbols::definition(catalog::definition(&p, &c.definition_id).unwrap());
                let s = &p.schematic[&c.id];
                pcb::Shape::rect(s.position, model.width, model.height, s.rotation).bounds()
            })
            .collect();
        for (i, b) in bodies.iter().enumerate() {
            assert!(
                !bodies[..i].iter().any(|a| b.overlaps(*a, 0.)),
                "{name} overlaps"
            );
        }
        let mut labels = vec![];
        for net in &p.nets {
            let links: Vec<_> = wires.iter().filter(|w| w.net_id == net.id).collect();
            for node in &net.nodes {
                assert!(
                    links
                        .iter()
                        .any(|w| &w.from == node || w.to.as_ref() == Some(node)),
                    "{name} {node:?}"
                );
            }
            assert!(
                links.iter().any(|w| w.label.is_some()),
                "{name} {}",
                net.name
            );
            for w in links {
                let at = |pin: &PinRef| symbols::pin_position(&p, pin).unwrap();
                assert!(distance(at(&w.from), w.points[0]) < 1e-6);
                if let Some(to) = &w.to {
                    assert!(distance(at(to), *w.points.last().unwrap()) < 1e-6);
                } else {
                    assert!(w.label.is_some())
                }
                for pair in w.points.windows(2) {
                    let dx = (pair[0].x - pair[1].x).abs();
                    let dy = (pair[0].y - pair[1].y).abs();
                    assert!(dx.min(dy) < 1e-6 && dx.max(dy) > 1e-6, "{name} {w:?}");
                }
                if let Some(center) = w.label {
                    let area =
                        pcb::Shape::rect(center, net.name.chars().count() as f64 * 1.24, 2.08, 0.)
                            .bounds();
                    assert!(
                        !bodies.iter().chain(&labels).any(|b| area.overlaps(*b, 0.)),
                        "{name} {}",
                        net.name
                    );
                    labels.push(area);
                }
            }
        }
    }
}
