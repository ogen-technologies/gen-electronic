use gen_domain::{catalog::*, commands::*, document, generator, simulation, *};
use std::sync::atomic::AtomicBool;
fn base() -> ProjectSnapshot {
    generator::generate(
        &DesignIntent {
            name: "Models".into(),
            template: "resistorLab".into(),
            input_voltage: 12.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap()
}

#[test]
fn updated_catalog_profiles_coexist_with_frozen_definitions_and_preserve_smd_pad_style() {
    let catalog = builtin_catalog();
    let mut p = base();
    let mut frozen = catalog.iter().find(|d| d.id == "timer").unwrap().clone();
    frozen.electrical_model = "geometry".into();
    frozen.parameters.clear();
    p.definitions.push(frozen.clone());
    let add = ProjectCommand::AddComponent {
        definition_id: "timer".into(),
        x: 45.,
        y: 65.,
    };
    let first = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: vec![add.clone()],
        },
        &catalog,
    )
    .unwrap();
    let inserted = first.components.last().unwrap();
    assert_ne!(inserted.definition_id, "timer");
    let profile = definition(&first, &inserted.definition_id).unwrap();
    assert_eq!(profile.electrical_model, "functional");
    assert_eq!(definition(&first, "timer").unwrap(), &frozen);
    let second = apply_batch(
        &first,
        &CommandBatch {
            expected_revision: first.revision,
            commands: vec![add],
        },
        &catalog,
    )
    .unwrap();
    assert_eq!(second.definitions.len(), first.definitions.len());
    assert_eq!(
        second.components.last().unwrap().definition_id,
        inserted.definition_id
    );
    let shunt = catalog.iter().find(|d| d.id == "shunt").unwrap();
    let mut old_shunt = shunt.clone();
    old_shunt.name = "Frozen shunt".into();
    let revised = insertion_profile(&[old_shunt], shunt).unwrap();
    assert_ne!(revised.id, shunt.id);
    assert!(is_smd(&revised));
    assert!(revised.id.len() <= 100);
}
fn add(p: &mut ProjectSnapshot, id: &str, definition_id: &str) {
    let d = builtin_catalog()
        .into_iter()
        .find(|d| d.id == definition_id)
        .unwrap();
    p.components.push(ComponentInstance {
        placement_locked: None,
        id: id.into(),
        definition_id: d.id.clone(),
        reference: format!("X{}", p.components.len()),
        position: Point { x: 80., y: 70. },
        rotation: 0.,
        values: d
            .parameters
            .iter()
            .map(|s| (s.key.clone(), s.initial))
            .collect(),
    });
    if !p.definitions.iter().any(|x| x.id == d.id) {
        p.definitions.push(d);
    }
    document::initialize_symbols(p);
}
fn pin(c: &str, id: &str) -> PinRef {
    PinRef {
        component_id: c.into(),
        pin_id: id.into(),
    }
}
#[test]
fn legacy_project_migrates_without_changing_circuit_or_copper() {
    let mut p = base();
    p.traces.push(Trace {
        id: "original-track".into(),
        net_id: p.nets[0].id.clone(),
        layer: "F.Cu".into(),
        width: 0.3,
        points: vec![Point { x: 17.46, y: 45. }, Point { x: 59.84, y: 45. }],
    });
    let mut value = serde_json::to_value(&p).unwrap();
    value["schemaVersion"] = 1.into();
    value.as_object_mut().unwrap().remove("schematic");
    value.as_object_mut().unwrap().remove("vias");
    let migrated = document::decode(&serde_json::to_vec(&value).unwrap()).unwrap();
    assert_eq!(p, migrated);
    value["schemaVersion"] = 99.into();
    assert!(document::decode(&serde_json::to_vec(&value).unwrap()).is_err());
}
#[test]
fn moving_symbol_keeps_physical_position_nets_copper_and_measurements() {
    let mut p = base();
    p.traces.push(Trace {
        id: "t".into(),
        net_id: p.nets[0].id.clone(),
        layer: "F.Cu".into(),
        width: 0.3,
        points: vec![Point { x: 17.46, y: 45. }, Point { x: 59.84, y: 45. }],
    });
    let moved = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: vec![
                ProjectCommand::MoveSymbol {
                    id: "load".into(),
                    x: 200.,
                    y: 120.,
                },
                ProjectCommand::RotateSymbol { id: "load".into() },
            ],
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert_eq!(p.components, moved.components);
    assert_eq!(p.nets, moved.nets);
    assert_eq!(p.traces, moved.traces);
    assert_eq!(moved.schematic["load"].position.x, 200.);
    assert_eq!(moved.schematic["load"].rotation, 90.);
}
#[test]
fn copper_only_connects_layers_through_actual_via() {
    let mut p = base();
    let n = p.nets[0].clone();
    let a = pin_position(&p, &n.nodes[0]).unwrap();
    let b = pin_position(&p, &n.nodes[1]).unwrap();
    let mid = Point { x: 45., y: 50. };
    p.traces = vec![
        Trace {
            id: "f".into(),
            net_id: n.id.clone(),
            layer: "F.Cu".into(),
            width: 0.3,
            points: vec![a, mid],
        },
        Trace {
            id: "b".into(),
            net_id: n.id.clone(),
            layer: "B.Cu".into(),
            width: 0.3,
            points: vec![mid, b],
        },
    ];
    assert!(!gen_domain::checks::net_is_routed(&p, &n));
    let next = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: vec![ProjectCommand::AddVia {
                net_id: n.id.clone(),
                x: mid.x,
                y: mid.y,
                diameter: 0.8,
                drill: 0.4,
            }],
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert!(gen_domain::checks::net_is_routed(&next, &n));
    assert!(
        apply_batch(
            &p,
            &CommandBatch {
                expected_revision: 0,
                commands: vec![ProjectCommand::AddVia {
                    net_id: n.id,
                    x: 45.,
                    y: 50.,
                    diameter: 0.5,
                    drill: 0.49
                }]
            },
            &builtin_catalog()
        )
        .is_err()
    );
}
#[test]
fn motor_spinup_converges_to_independent_electromechanical_equilibrium() {
    let mut p = base();
    p.components.retain(|c| c.id != "load");
    add(&mut p, "motor", "motor");
    p.nets = vec![
        Net {
            id: "vin".into(),
            name: "VIN".into(),
            nodes: vec![pin("source", "1"), pin("motor", "1")],
        },
        Net {
            id: "gnd".into(),
            name: "GND".into(),
            nodes: vec![pin("source", "2"), pin("motor", "2")],
        },
    ];
    let settings = SimulationSettings {
        duration: 3.,
        ..Default::default()
    };
    let run = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
    let first = &run.samples[0].readings["motor"];
    assert_eq!(first.angular_velocity, Some(0.));
    let last = &run.samples.last().unwrap().readings["motor"];
    let omega = 12. / (0.02 + 4.05 * 0.00001 / 0.02);
    assert!((last.angular_velocity.unwrap() - omega).abs() < 0.1);
    assert!((last.current - omega * 0.00001 / 0.02).abs() < 0.001);
    assert!(run.samples[1].readings["motor"].current > last.current);
}
#[test]
fn tvs_clamps_both_polarities_at_the_declared_dynamic_resistance() {
    for sign in [1., -1.] {
        let mut p = base();
        p.components[0].values.insert("voltage".into(), sign * 24.);
        p.components[0]
            .values
            .insert("internalResistance".into(), 10.);
        p.components[1].values.insert("tempco".into(), 0.);
        p.components[1].values.insert("resistance".into(), 1000.);
        add(&mut p, "protection", "tvs");
        p.nets[0].nodes.push(pin("protection", "1"));
        p.nets[1].nodes.push(pin("protection", "2"));
        let run = simulation::simulate(
            &p,
            &SimulationSettings {
                duration: 0.1,
                ..Default::default()
            },
            &AtomicBool::new(false),
        )
        .unwrap();
        let v = run.samples.last().unwrap().readings["protection"].voltage;
        let expected = sign * (24. / 10. + 15. / 0.5) / (1. / 10. + 1. / 1000. + 1. / 0.5);
        assert!((v - expected).abs() < 1e-6);
    }
}
#[test]
fn ptc_heating_reduces_fault_current() {
    let mut p = base();
    p.components[1].values.insert("resistance".into(), 1.);
    p.components[1].values.insert("tempco".into(), 0.);
    add(&mut p, "ptc", "ptc");
    p.nets[0].nodes.retain(|r| r.component_id != "load");
    p.nets[0].nodes.push(pin("ptc", "1"));
    p.nets.push(Net {
        id: "limited".into(),
        name: "LIMITED".into(),
        nodes: vec![pin("ptc", "2"), pin("load", "1")],
    });
    let run = simulation::simulate(
        &p,
        &SimulationSettings {
            duration: 5.,
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    let cold = &run.samples[0].readings["ptc"];
    let hot = &run.samples.last().unwrap().readings["ptc"];
    assert!(hot.current < cold.current / 3.);
    assert!(hot.temperature > 70.);
}
#[test]
fn all_catalog_variants_validate_and_keep_parameters_in_si() {
    let cat = builtin_catalog();
    assert!(cat.len() >= 800);
    let mut p = base();
    p.components.clear();
    p.nets.clear();
    p.schematic.clear();
    p.definitions = cat;
    validate_project(&p).unwrap();
    let ids: std::collections::BTreeSet<_> = p.definitions.iter().map(|d| &d.id).collect();
    assert_eq!(ids.len(), p.definitions.len());
    let cap = p
        .definitions
        .iter()
        .find(|d| d.id == "ceramic-100nF")
        .unwrap();
    assert_eq!(
        cap.parameters
            .iter()
            .find(|s| s.key == "capacitance")
            .unwrap()
            .initial,
        1e-7
    );
}

#[test]
fn motor_driver_template_has_flyback_and_locked_rotor_draws_more_current() {
    let p = generator::generate(
        &DesignIntent {
            name: "Motor bench".into(),
            template: "motorDriver".into(),
            input_voltage: 12.,
            load_current: 1.,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert_eq!(p.components.len(), 13);
    assert_eq!(
        p.components.iter().find(|c| c.id == "load").unwrap().values["resistance"],
        12.
    );
    let normal = simulation::simulate(
        &p,
        &SimulationSettings {
            duration: 0.5,
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    let stall = simulation::simulate(
        &p,
        &SimulationSettings {
            duration: 0.5,
            fault: "stall".into(),
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    let last = &stall.samples.last().unwrap().readings["load"];
    assert_eq!(last.angular_velocity, Some(0.));
    assert!(last.current > normal.samples.last().unwrap().readings["load"].current);
}

#[test]
fn thermal_exchange_conserves_energy_and_matches_analytical_temperature_difference() {
    let (a, b) = simulation::thermal_exchange(100., 20., 2., 5., 10., 3.);
    assert!((2. * a + 5. * b - 300.).abs() < 1e-10);
    let delta = 80. * (-3_f64 / 10. * (1. / 2. + 1. / 5.)).exp();
    assert!((a - b - delta).abs() < 1e-10);
}

#[test]
fn explicit_thermal_link_warms_cold_component_and_is_removed_with_component() {
    let mut p = base();
    add(&mut p, "neighbor", "resistor-power");
    p.components
        .iter_mut()
        .find(|c| c.id == "load")
        .unwrap()
        .values
        .insert("resistance".into(), 12.);
    p.components
        .iter_mut()
        .find(|c| c.id == "neighbor")
        .unwrap()
        .values
        .insert("resistance".into(), 1000000.);
    p.nets[0].nodes.push(pin("neighbor", "1"));
    p.nets[1].nodes.push(pin("neighbor", "2"));
    let settings = SimulationSettings {
        duration: 5.,
        ..Default::default()
    };
    let isolated = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
    let linked = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: 0,
            commands: vec![ProjectCommand::AddThermalLink {
                from: "load".into(),
                to: "neighbor".into(),
                resistance: 1.,
            }],
        },
        &builtin_catalog(),
    )
    .unwrap();
    let run = simulation::simulate(&linked, &settings, &AtomicBool::new(false)).unwrap();
    assert!(
        run.samples.last().unwrap().readings["neighbor"].temperature
            > isolated.samples.last().unwrap().readings["neighbor"].temperature + 2.
    );
    assert!(
        run.samples.last().unwrap().readings["load"].temperature
            < isolated.samples.last().unwrap().readings["load"].temperature
    );
    let removed = apply_batch(
        &linked,
        &CommandBatch {
            expected_revision: 1,
            commands: vec![ProjectCommand::DeleteComponent {
                id: "neighbor".into(),
            }],
        },
        &builtin_catalog(),
    )
    .unwrap();
    assert!(removed.thermal_links.is_empty());
}
