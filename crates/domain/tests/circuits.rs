use gen_domain::{catalog::*, commands::*, generator, simulation, spice, *};
use std::{collections::BTreeMap, sync::atomic::AtomicBool};

fn fixture() -> ProjectSnapshot {
    let cat = builtin_catalog();
    let mut p = generator::generate(
        &DesignIntent {
            name: "Analytical test".into(),
            template: "resistorLab".into(),
            input_voltage: 10.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &cat,
    )
    .unwrap();
    p.components[1].values.insert("tempco".into(), 0.);
    p
}
fn near(actual: f64, expected: f64, tolerance: f64) {
    assert!(
        (actual - expected).abs() <= tolerance,
        "{actual} != {expected} ± {tolerance}"
    );
}

#[test]
fn catalog_definitions_are_valid_and_versioned_with_project() {
    let p = generator::demo(&builtin_catalog());
    validate_project(&p).unwrap();
    assert_eq!(p.components.len(), 12);
    assert!(builtin_catalog().len() >= 40);
    let restored: ProjectSnapshot =
        serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
    assert_eq!(restored, p);
}
#[test]
fn dc_obeys_ohms_law_and_power_balance() {
    let p = fixture();
    let run = simulation::simulate(&p, &p.simulation_settings, &AtomicBool::new(false)).unwrap();
    let r = run.samples.last().unwrap();
    let i = 10. / 100.05;
    near(r.readings["load"].current, i, 1e-8);
    near(r.readings["source"].current, i, 1e-8);
    near(
        r.readings["load"].power + r.readings["source"].power,
        10. * i,
        1e-7,
    );
}

#[test]
fn resistor_temperature_in_spice_matches_the_interactive_starting_point() {
    let mut p = fixture();
    for (ambient, tempco, ohms) in [
        (19., 100., 99.94),
        (25., 100., 100.),
        (85., 100., 100.6),
        (85., -100., 99.4),
    ] {
        p.components[1].values.insert("tempco".into(), tempco);
        let settings = SimulationSettings {
            ambient,
            duration: 0.001,
            ..p.simulation_settings.clone()
        };
        let deck = spice::netlist(&p, &settings).unwrap();
        let exported = deck
            .lines()
            .find(|line| line.starts_with("R1 p1_1 p1_2 "))
            .unwrap()
            .split_whitespace()
            .last()
            .unwrap()
            .parse::<f64>()
            .unwrap();
        near(exported, ohms, 1e-10);
        let run = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
        near(
            run.samples[0].readings["load"].current,
            10. / (ohms + 0.05),
            1e-8,
        );
    }
    p.simulation_settings.fault = "short".into();
    assert!(
        spice::netlist(&p, &p.simulation_settings)
            .unwrap()
            .contains("R1 p1_1 p1_2 0.05\n")
    );
}

#[test]
fn every_documented_esp32_ground_pin_supports_the_same_bench_circuit() {
    let p = generator::demo(&builtin_catalog());
    let settings = SimulationSettings {
        duration: 0.002,
        ..p.simulation_settings.clone()
    };
    let baseline = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
    let last = baseline.samples.last().unwrap();
    let m = p
        .components
        .iter()
        .find(|c| c.definition_id == "esp32-devkit")
        .unwrap();
    for ground in ["14", "20", "26"] {
        let mut candidate = p.clone();
        for n in &mut candidate.nets {
            for pin in &mut n.nodes {
                if pin.component_id == m.id && ["14", "20", "26"].contains(&pin.pin_id.as_str()) {
                    pin.pin_id = ground.into();
                }
            }
            let mut unique = Vec::new();
            for pin in &n.nodes {
                if !unique.contains(pin) {
                    unique.push(pin.clone());
                }
            }
            n.nodes = unique;
        }
        let run = simulation::simulate(&candidate, &settings, &AtomicBool::new(false)).unwrap();
        let sample = run.samples.last().unwrap();
        for id in ["source", "load"] {
            near(
                sample.readings[id].voltage,
                last.readings[id].voltage,
                1e-10,
            );
            near(
                sample.readings[id].current,
                last.readings[id].current,
                1e-10,
            );
        }
    }
}
#[test]
fn thermal_matches_independent_first_order_step() {
    let mut p = fixture();
    // The closed-form reference is a single RC connected to an infinite ambient sink.
    p.board.thermal_stack = None;
    let run = simulation::simulate(&p, &p.simulation_settings, &AtomicBool::new(false)).unwrap();
    let power = (10_f64 / 100.05).powi(2) * 100.;
    let expected = p.simulation_settings.ambient + power * 8. * (1. - (-10_f64 / 16.).exp());
    near(
        run.samples.last().unwrap().readings["load"].temperature,
        expected,
        1e-6,
    );
    near(
        simulation::thermal_step(25., 25., 1., 10., 1., 10.),
        31.3212055883,
        1e-9,
    );
}
#[test]
fn rc_charges_with_expected_time_constant() {
    let mut p = fixture();
    let cat = builtin_catalog();
    let def = cat.iter().find(|d| d.id == "electrolytic").unwrap().clone();
    p.definitions.push(def.clone());
    p.components.push(ComponentInstance {
        placement_locked: None,
        id: "cap".into(),
        definition_id: def.id,
        reference: "C1".into(),
        position: Point { x: 90., y: 60. },
        rotation: 0.,
        values: BTreeMap::from([
            ("capacitance".into(), 0.01),
            ("voltageRating".into(), 50.),
            ("esr".into(), 0.001),
        ]),
    });
    p.nets[1].nodes.retain(|n| n.component_id != "load");
    p.nets[1].nodes.push(PinRef {
        component_id: "cap".into(),
        pin_id: "2".into(),
    });
    p.nets.push(Net {
        id: "out".into(),
        name: "OUT".into(),
        nodes: vec![
            PinRef {
                component_id: "load".into(),
                pin_id: "2".into(),
            },
            PinRef {
                component_id: "cap".into(),
                pin_id: "1".into(),
            },
        ],
    });
    let s = SimulationSettings {
        duration: 5.,
        ..Default::default()
    };
    gen_domain::document::initialize_symbols(&mut p);
    let run = simulation::simulate(&p, &s, &AtomicBool::new(false)).unwrap();
    let r = run
        .samples
        .iter()
        .min_by(|a, b| (a.time - 1.).abs().total_cmp(&(b.time - 1.).abs()))
        .unwrap();
    let expected = 10. * (1. - (-r.time / 1.00051).exp());
    near(r.nodes["out"], expected, 0.012);
    assert!(run.samples[0].nodes["out"] < 0.001);
}
#[test]
fn fuse_opens_the_actual_electrical_path() {
    let p = generator::demo(&builtin_catalog());
    let s = SimulationSettings {
        duration: 0.1,
        fault: "short".into(),
        ..Default::default()
    };
    let run = simulation::simulate(&p, &s, &AtomicBool::new(false)).unwrap();
    assert!(run.events.iter().any(|e| e.kind == "fuse-open"));
    let final_sample = run.samples.last().unwrap();
    assert_eq!(final_sample.readings["fuse"].state, "open");
    assert!(final_sample.readings["source"].current.abs() < 1e-5);
    assert!(final_sample.readings["load"].current.abs() < 1e-4);
}
#[test]
fn pwm_reduces_dissipated_energy_and_uses_virtual_time() {
    let p = generator::demo(&builtin_catalog());
    let full = simulation::simulate(
        &p,
        &SimulationSettings {
            duration: 0.2,
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    let settings = SimulationSettings {
        duration: 0.2,
        duty: 0.5,
        frequency: 100.,
        ..Default::default()
    };
    let half = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
    let avg = half
        .samples
        .iter()
        .map(|s| s.readings["load"].power)
        .sum::<f64>()
        / half.samples.len() as f64;
    assert!(avg > 4. && avg < 8.);
    assert!(
        half.samples.last().unwrap().readings["load"].temperature
            < full.samples.last().unwrap().readings["load"].temperature
    );
    let replay = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
    assert_eq!(
        serde_json::to_string(&half).unwrap(),
        serde_json::to_string(&replay).unwrap()
    );
}
#[test]
fn transactions_are_atomic_and_stale_changes_are_rejected() {
    let p = fixture();
    let original = p.clone();
    let batch = CommandBatch {
        expected_revision: 0,
        commands: vec![
            ProjectCommand::RenameProject {
                name: "Changed".into(),
            },
            ProjectCommand::SetParameter {
                id: "load".into(),
                key: "resistance".into(),
                value: -1.,
            },
        ],
    };
    assert!(apply_batch(&p, &batch, &builtin_catalog()).is_err());
    assert_eq!(p, original);
    let stale = CommandBatch {
        expected_revision: 8,
        commands: vec![ProjectCommand::RenameProject {
            name: "Changed".into(),
        }],
    };
    assert!(apply_batch(&p, &stale, &builtin_catalog()).is_err());
}
#[test]
fn moving_parts_invalidates_their_copper_but_preserves_nets() {
    let mut p = fixture();
    p.traces.push(Trace {
        id: "t1".into(),
        net_id: "vin".into(),
        layer: "F.Cu".into(),
        width: 0.5,
        points: vec![Point { x: 17.46, y: 45. }, Point { x: 59.84, y: 45. }],
    });
    let moved = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: vec![ProjectCommand::MoveComponent {
                id: "load".into(),
                x: 80.,
                y: 40.,
            }],
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert!(moved.traces.is_empty());
    assert_eq!(p.nets, moved.nets);
}
#[test]
fn deletion_prunes_references_and_undo_input_is_self_contained() {
    let p = fixture();
    let next = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: vec![ProjectCommand::DeleteComponent { id: "load".into() }],
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert!(next.nets.is_empty());
    assert_eq!(p.components.len(), 2);
}
#[test]
fn unsafe_component_assets_and_invalid_imports_are_rejected() {
    let mut p = fixture();
    p.definitions[0].color = "url(https://invalid.example/a)".into();
    assert!(validate_project(&p).is_err());
    let mut p = fixture();
    let duplicate = p.nets[1].nodes[0].clone();
    p.nets[0].nodes.push(duplicate);
    assert!(validate_project(&p).is_err());
    let mut p = fixture();
    p.schema_version = 99;
    assert!(validate_project(&p).is_err());
}
#[test]
fn unsupported_models_fail_without_fabricated_results() {
    let p = fixture();
    let next = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: vec![ProjectCommand::AddComponent {
                definition_id: "display-oled".into(),
                x: 50.,
                y: 20.,
            }],
        },
        &builtin_catalog(),
    )
    .unwrap();
    let error = simulation::simulate(&next, &next.simulation_settings, &AtomicBool::new(false))
        .unwrap_err();
    assert!(error.contains("modèle compatible"));
}
#[test]
fn cancellation_is_observed_and_numerical_budget_is_bounded() {
    let p = fixture();
    assert!(
        simulation::simulate(&p, &p.simulation_settings, &AtomicBool::new(true))
            .unwrap_err()
            .contains("annulée")
    );
    let p = generator::demo(&builtin_catalog());
    assert!(
        simulation::simulate(
            &p,
            &SimulationSettings {
                duration: 120.,
                frequency: 10000.,
                duty: 0.5,
                ..Default::default()
            },
            &AtomicBool::new(false)
        )
        .is_err()
    );
}
#[test]
fn spice_export_is_numeric_and_documents_fidelity() {
    let p = generator::demo(&builtin_catalog());
    let circuit = spice::netlist(&p, &p.simulation_settings).unwrap();
    assert!(circuit.contains(".tran"));
    assert!(circuit.contains("firmware non execute"));
    assert!(!circuit.contains(".control"));
    assert!(!circuit.contains(".include"));
}

#[test]
fn disconnected_copper_layers_are_not_mistaken_for_a_via() {
    let mut p = fixture();
    let n = p.nets[0].clone();
    let a = pin_position(&p, &n.nodes[0]).unwrap();
    let b = pin_position(&p, &n.nodes[1]).unwrap();
    let middle = Point {
        x: (a.x + b.x) / 2.,
        y: a.y + 10.,
    };
    p.traces = vec![
        Trace {
            id: "front".into(),
            net_id: n.id.clone(),
            layer: "F.Cu".into(),
            width: 0.3,
            points: vec![a, middle],
        },
        Trace {
            id: "back".into(),
            net_id: n.id.clone(),
            layer: "B.Cu".into(),
            width: 0.3,
            points: vec![middle, b],
        },
    ];
    assert!(!gen_domain::checks::net_is_routed(&p, &n));
    p.traces[1].layer = "F.Cu".into();
    assert!(gen_domain::checks::net_is_routed(&p, &n));
}

#[test]
fn trace_crossing_a_mounting_hole_is_reported() {
    let mut p = fixture();
    p.traces.push(Trace {
        id: "unsafe".into(),
        net_id: p.nets[0].id.clone(),
        layer: "F.Cu".into(),
        width: 0.3,
        points: vec![Point { x: 2., y: 4. }, Point { x: 10., y: 4. }],
    });
    assert!(
        gen_domain::checks::check(&p)
            .iter()
            .any(|d| d.code == "drc.mounting-hole")
    );
}

#[test]
fn ambiguous_ground_names_are_rejected_at_import() {
    let mut p = fixture();
    p.nets[0].name = "0".into();
    assert!(validate_project(&p).is_err());
}
