use gen_adapters::{
    manufacturing::{KiCadAdapter, footprint, pcb},
    routing_exchange, schematic, sexpr,
};
use gen_application::{ports::ManufacturingBackend, routing};
use gen_domain::{catalog::builtin_catalog, commands::apply_batch, generator, *};
use std::sync::atomic::AtomicBool;
#[test]
fn parser_bounds_nesting_and_treats_quoted_parentheses_as_data() {
    assert_eq!(
        sexpr::parse("(value \"literal (text) \\\"quoted\\\"\")")
            .unwrap()
            .field(1)
            .unwrap(),
        "literal (text) \"quoted\""
    );
    for source in [
        "(a",
        "(a) (b)",
        "(a \"unfinished)",
        ")",
        "(value \"\\xZZ\")",
    ] {
        assert!(sexpr::parse(source).is_err());
    }
    assert!(sexpr::parse(&format!("{}x{}", "(".repeat(65), ")".repeat(65))).is_err());
}
#[test]
fn schematic_has_matching_pins_references_paths_and_electrical_labels() {
    let p = generator::demo(&builtin_catalog());
    let schematic = schematic::kicad(&p).unwrap();
    let root = sexpr::parse(&schematic).unwrap();
    assert_eq!(root.head(), Some("kicad_sch"));
    assert_eq!(root.children("symbol").count(), p.components.len());
    let lib = root.child("lib_symbols").unwrap();
    assert_eq!(lib.children("symbol").count(), p.definitions.len());
    let labels: Vec<_> = root
        .children("label")
        .map(|n| n.field(1).unwrap())
        .collect();
    assert_eq!(
        labels.len(),
        p.nets.iter().map(|n| n.nodes.len()).sum::<usize>()
    );
    for net in &p.nets {
        assert_eq!(
            labels.iter().filter(|&&name| name == net.name).count(),
            net.nodes.len()
        );
    }
    let board = pcb(&p).unwrap();
    for c in &p.components {
        assert!(board.contains(&schematic::symbol_path(&p, &c.id)));
    }
    for d in &p.definitions {
        let model = gen_domain::symbols::definition(d);
        assert_eq!(model.pins.len(), d.pins.len());
        assert_eq!(
            sexpr::parse(&footprint(d)).unwrap().children("pad").count(),
            d.pins.len()
        );
    }
}
#[test]
fn export_bundle_contains_a_portable_kicad_project_and_local_footprints() {
    let p = generator::demo(&builtin_catalog());
    let bundle = KiCadAdapter {
        root: std::env::temp_dir(),
    }
    .export_design(&p)
    .unwrap();
    for name in [
        "board.kicad_sch",
        "board.kicad_pcb",
        "board.kicad_pro",
        "fp-lib-table",
        "GenElectronic.pretty/MountingHole_3.2mm.kicad_mod",
        "GenElectronic.kicad_sym",
        "sym-lib-table",
    ] {
        assert!(bundle.files.iter().any(|f| f.name == name));
    }
    assert_eq!(
        bundle
            .files
            .iter()
            .filter(|f| f.name.ends_with(".kicad_mod"))
            .count(),
        p.definitions.len() + 1
    );
    let library = sexpr::parse(
        &bundle
            .files
            .iter()
            .find(|f| f.name == "GenElectronic.kicad_sym")
            .unwrap()
            .content,
    )
    .unwrap();
    assert_eq!(library.head(), Some("kicad_symbol_lib"));
    assert_eq!(library.children("symbol").count(), p.definitions.len());
    for d in &p.definitions {
        let symbol = library
            .children("symbol")
            .find(|s| s.field(1).ok() == Some(d.id.as_str()))
            .unwrap();
        assert_eq!(
            symbol
                .children("symbol")
                .flat_map(|s| s.children("pin"))
                .count(),
            d.pins.len()
        );
    }
}
#[test]
fn routed_board_import_is_a_reviewable_copper_only_transaction() {
    let p = generator::demo(&builtin_catalog());
    let routed = routing::route(&p, &AtomicBool::new(false)).unwrap();
    let source = pcb(&routed).unwrap();
    let proposal = routing_exchange::proposal(&p, &source).unwrap();
    let next = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: proposal.commands,
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert_eq!(next.components, p.components);
    assert_eq!(next.nets, p.nets);
    assert_eq!(next.firmware, p.firmware);
    assert!(next.traces.len() > 0);
    assert!(
        !gen_domain::checks::check(&next)
            .iter()
            .any(|d| d.code == "drc.unrouted" || d.severity == "error")
    );
    assert!(p.traces.is_empty());
}
#[test]
fn antenna_keepout_uses_board_coordinates_and_rejects_modified_rules_on_return() {
    let mut p = generator::demo(&builtin_catalog());
    let def = catalog::definition(&p, "esp32-devkit").unwrap();
    let library = footprint(def);
    assert!(library.contains("(xy -9.000000 -30.170000)"));
    let c = p
        .components
        .iter_mut()
        .find(|c| c.definition_id == "esp32-devkit")
        .unwrap();
    c.position = Point { x: 60., y: 45. };
    c.rotation = 90.;
    let src = pcb(&p).unwrap();
    assert!(src.contains("(xy 90.170000 36.000000)"));
    routing_exchange::proposal(&p, &src).unwrap();
    for (from, to) in [
        ("(tracks not_allowed)", "(tracks allowed)"),
        ("(xy 90.170000 36.000000)", "(xy 90.170000 31.000000)"),
        ("(zone (net 0)", "(zone (net 1)"),
        ("(hatch edge 0.5)", "(filled_polygon) (hatch edge 0.5)"),
        ("(layers \"F.Cu\" \"B.Cu\")", "(layers \"B.Cu\")"),
    ] {
        let changed = src.replacen(from, to, 1);
        assert_ne!(changed, src);
        assert!(
            routing_exchange::proposal(&p, &changed).is_err(),
            "{from} → {to}"
        );
    }
}

#[test]
fn incompatible_or_partially_unsupported_ecad_changes_are_rejected() {
    let p = generator::demo(&builtin_catalog());
    let source = pcb(&p).unwrap();
    let moved = source.replacen("(at 15 22", "(at 16 22", 1);
    assert!(
        routing_exchange::proposal(&p, &moved)
            .unwrap_err()
            .contains("déplacé")
    );
    let zones = source.replacen("(general", "(zone (net 1)) (general", 1);
    assert!(routing_exchange::proposal(&p, &zones).is_err());
    let changed_pin = source.replacen("(size 1.7 1.7)", "(size 2 2)", 1);
    assert!(routing_exchange::proposal(&p, &changed_pin).is_err());
    let changed_layers = source.replacen(
        "(layers \"*.Cu\" \"*.Mask\")",
        "(layers \"F.Cu\" \"F.Mask\")",
        1,
    );
    assert_ne!(changed_layers, source);
    assert!(routing_exchange::proposal(&p, &changed_layers).is_err());
    let offset_drill = source.replacen("(drill 0.8)", "(drill 0.8 (offset 0.4 0))", 1);
    assert!(routing_exchange::proposal(&p, &offset_drill).is_err());
    let geometry = source.replacen("(end 120 90)", "(end 130 90)", 1);
    assert!(routing_exchange::proposal(&p, &geometry).is_err());
    assert!(
        routing_exchange::proposal_cancellable(&p, &source, &AtomicBool::new(true))
            .unwrap_err()
            .contains("annulé")
    );
}

#[test]
fn native_netlist_comparison_detects_lost_connections_extra_connections_and_missing_parts() {
    let p = generator::generate(
        &DesignIntent {
            name: "Netlist comparison".into(),
            template: "resistorLab".into(),
            input_voltage: 10.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap();
    // A parser fixture, not a substituted native-engine result.
    let source = r#"(export (version E)
        (components
          (comp (ref J1) (footprint GenElectronic:supply-dc))
          (comp (ref R1) (footprint GenElectronic:resistor-power)))
        (nets
          (net (code 1) (name /VIN) (node (ref J1) (pin 1)) (node (ref R1) (pin 1)))
          (net (code 2) (name /GND) (node (ref J1) (pin 2)) (node (ref R1) (pin 2)))))"#;
    gen_adapters::ecad_validation::verify_connections(&p, source).unwrap();
    for changed in [
        source.replace("(node (ref R1) (pin 1))", ""),
        source.replace("(name /VIN)", "(name /LOST)"),
        source.replace(
            "(comp (ref R1) (footprint GenElectronic:resistor-power))",
            "",
        ),
        source.replacen("(pin 1)", "(pin 2)", 1),
        source.replace("GenElectronic:resistor-power", "Other:changed"),
    ] {
        assert!(gen_adapters::ecad_validation::verify_connections(&p, &changed).is_err());
    }
}

#[test]
fn routed_import_matches_local_names_and_the_rotated_pad_profile() {
    let mut p = generator::demo(&builtin_catalog());
    let load = p.components.iter_mut().find(|c| c.id == "load").unwrap();
    load.rotation = 90.;
    let d = p
        .definitions
        .iter_mut()
        .find(|d| d.id == load.definition_id)
        .unwrap();
    d.pins[0].pad = Some(PadGeometry {
        shape: "rect".into(),
        width: 2.4,
        height: 1.6,
        drill: Some(0.8),
    });
    let landmark = format!("(at {} {} -90) (size 2.4 1.6)", d.pins[0].x, d.pins[0].y);
    let source = pcb(&p).unwrap();
    assert!(source.contains(&landmark));
    assert!(source.contains("\"/VIN\""));
    assert!(source.contains("unconnected-(U1-"));
    routing_exchange::proposal(&p, &source).unwrap();
    let half_turn = source.replacen(&landmark, &landmark.replace("-90", "90"), 1);
    routing_exchange::proposal(&p, &half_turn).unwrap();
    let changed = source.replacen(&landmark, &landmark.replace("-90", "0"), 1);
    assert!(
        routing_exchange::proposal(&p, &changed)
            .unwrap_err()
            .contains("orientation")
    );
    let legacy = p.nets.iter().fold(source.clone(), |file, n| {
        file.replace(&format!("\"/{}\"", n.name), &format!("\"{}\"", n.name))
    });
    routing_exchange::proposal(&p, &legacy).unwrap();
    let mixed = source.replace("\"/VIN\"", "\"VIN\"");
    assert!(routing_exchange::proposal(&p, &mixed).is_err());
    let segment = |net: usize, end: usize| {
        source.replacen("(general",&format!("(segment (start 15 15) (end 15 {end}) (net {net}) (width 0.35) (layer \"F.Cu\")) (general"),1)
    };
    assert!(routing_exchange::proposal(&p, &segment(p.nets.len() + 1, 20)).is_err());
    assert!(
        routing_exchange::proposal(&p, &segment(1, 15))
            .unwrap_err()
            .contains("longueur nulle")
    );
}

#[test]
fn explicit_three_volt_rail_replaces_bench_power_in_spice_and_kicad() {
    let mut p = generator::demo(&builtin_catalog());
    assert_eq!(
        spice::netlist(&p, &p.simulation_settings)
            .unwrap()
            .matches("Vlogic")
            .count(),
        1
    );
    let mut source = p
        .components
        .iter()
        .find(|c| c.id == "source")
        .unwrap()
        .clone();
    source.id = "external".into();
    source.reference = "J2".into();
    source.position = Point { x: 65., y: 10. };
    source.values.insert("voltage".into(), 3.3);
    p.components.push(source);
    document::initialize_symbols(&mut p);
    for (id, pin) in [("logic", "1"), ("ground", "2")] {
        p.nets
            .iter_mut()
            .find(|n| n.id == id)
            .unwrap()
            .nodes
            .push(PinRef {
                component_id: "external".into(),
                pin_id: pin.into(),
            });
    }
    let deck = spice::netlist(&p, &p.simulation_settings).unwrap();
    assert!(!deck.contains("Vlogic"));
    assert!(deck.contains("Vbench"));
    let sch = schematic::kicad(&p).unwrap();
    assert!(sch.contains(".External3V3"));
    assert!(sch.contains(".CommonReturn"));
    assert!(
        !checks::check(&p)
            .iter()
            .any(|d| d.code == "erc.parallel-supplies")
    );
    let board = pcb(&p).unwrap();
    routing_exchange::proposal(&p, &board).unwrap();
    p = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: vec![ProjectCommand::ConnectPins {
                from: PinRef {
                    component_id: "source".into(),
                    pin_id: "1".into(),
                },
                to: PinRef {
                    component_id: "external".into(),
                    pin_id: "1".into(),
                },
            }],
        },
        &[],
    )
    .unwrap();
    assert!(
        checks::check(&p)
            .iter()
            .any(|d| d.code == "erc.parallel-supplies"
                && d.message.contains("J1")
                && d.message.contains("J2"))
    );
}
