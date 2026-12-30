use gen_domain::{simulation::engine::Circuit, *};
use std::sync::atomic::AtomicBool;
fn fixture() -> ProjectSnapshot {
    let cat = gen_domain::catalog::builtin_catalog();
    gen_domain::generator::generate(
        &DesignIntent {
            name: "Lab".into(),
            template: "resistorLab".into(),
            input_voltage: 10.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &cat,
    )
    .unwrap()
}
fn advance(c: &mut Circuit, until: f64) {
    let cancel = AtomicBool::new(false);
    let mut guard = 0;
    while c.time() + 1e-12 < until {
        c.advance_step(until, &cancel).unwrap();
        guard += 1;
        assert!(guard < 300_000);
    }
}
#[test]
fn incremental_dc_matches_analytic_and_inputs_do_not_mutate_the_document() {
    let p = fixture();
    let before = serde_json::to_string(&p).unwrap();
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.1);
    assert!((c.snapshot().readings["load"].current - 10. / 100.05).abs() < 0.001);
    c.schedule(SimulationStimulus::Parameter {
        time: c.time(),
        component_id: "load".into(),
        key: "resistance".into(),
        value: 200.,
    })
    .unwrap();
    advance(&mut c, 0.2);
    assert!((c.snapshot().readings["load"].current - 10. / 200.05).abs() < 0.001);
    assert_eq!(serde_json::to_string(&p).unwrap(), before);
}
#[test]
fn timed_faults_apply_to_an_arbitrarily_named_load_and_can_be_removed() {
    let mut p = fixture();
    p.components.iter_mut().find(|c| c.id == "load").unwrap().id = "custom-part".into();
    for net in &mut p.nets {
        for pin in &mut net.nodes {
            if pin.component_id == "load" {
                pin.component_id = "custom-part".into();
            }
        }
    }
    let symbol = p.schematic.remove("load").unwrap();
    p.schematic.insert("custom-part".into(), symbol);
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    c.schedule(SimulationStimulus::Fault {
        time: 0.05,
        component_id: "custom-part".into(),
        kind: "open".into(),
        enabled: true,
    })
    .unwrap();
    advance(&mut c, 0.05);
    assert!(c.snapshot().readings["custom-part"].current.abs() < 1e-6);
    c.schedule(SimulationStimulus::Fault {
        time: 0.06,
        component_id: "custom-part".into(),
        kind: "open".into(),
        enabled: false,
    })
    .unwrap();
    advance(&mut c, 0.07);
    assert!(c.snapshot().readings["custom-part"].current > 0.09);
}
#[test]
fn source_waveforms_and_current_limiting_are_electrical_inputs() {
    let mut p = fixture();
    p.simulation_recipe = Some(SimulationRecipe {
        physics: std::collections::BTreeMap::from([(
            "source".into(),
            PhysicsProfile {
                model: "engineering-v2".into(),
                source: "test".into(),
                estimated: true,
                parameters: std::collections::BTreeMap::from([("currentLimit".into(), 0.02)]),
                failure: None,
            },
        )]),
        ..Default::default()
    });
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.01);
    assert!((c.snapshot().readings["load"].current - 0.02).abs() < 1e-5);
    c.schedule(SimulationStimulus::Source {
        time: 0.02,
        component_id: "source".into(),
        waveform: SourceWaveform::Constant { value: 1. },
    })
    .unwrap();
    advance(&mut c, 0.03);
    assert!((c.snapshot().readings["load"].current - 1. / 100.05).abs() < 1e-5);
}
#[test]
fn cooling_clears_present_overheat_and_irreversible_damage_is_explicit() {
    let mut p = fixture();
    p.simulation_recipe = Some(SimulationRecipe {
        physics: std::collections::BTreeMap::from([(
            "load".into(),
            PhysicsProfile {
                model: "engineering-v2".into(),
                source: "test-only exposure".into(),
                estimated: true,
                parameters: std::collections::BTreeMap::from([
                    ("thermalResistance".into(), 100.),
                    ("thermalCapacity".into(), 0.001),
                ]),
                failure: Some(FailureProfile {
                    mode: "open".into(),
                    temperature: 35.,
                    exposure: 0.01,
                    source: "test threshold, not manufacturer data".into(),
                }),
            },
        )]),
        ..Default::default()
    });
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.2);
    assert_eq!(c.snapshot().readings["load"].state, "damaged");
    assert!(c.snapshot().readings["load"].current.abs() < 1e-6);
    assert_eq!(c.events().iter().filter(|e| e.kind == "damage").count(), 1);
}
#[test]
fn invalid_or_retroactive_inputs_and_nonfinite_waves_are_refused() {
    let p = fixture();
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.1);
    for input in [
        SimulationStimulus::Ambient {
            time: 0.,
            value: 25.,
        },
        SimulationStimulus::Parameter {
            time: 0.1,
            component_id: "load".into(),
            key: "resistance".into(),
            value: -1.,
        },
        SimulationStimulus::Source {
            time: 0.1,
            component_id: "source".into(),
            waveform: SourceWaveform::Sine {
                offset: 0.,
                amplitude: 1.,
                frequency: f64::NAN,
                phase: 0.,
            },
        },
    ] {
        assert!(c.schedule(input).is_err());
    }
}

#[test]
fn pwm_discontinuities_preserve_both_sides_of_each_edge() {
    let p = gen_domain::generator::demo(&gen_domain::catalog::builtin_catalog());
    let settings = SimulationSettings {
        duration: 0.02,
        duty: 0.37,
        frequency: 1700.,
        ..Default::default()
    };
    let mut c = Circuit::new(&p, &settings).unwrap();
    for cycle in 0..12 {
        for (phase, rising) in [(settings.duty, false), (1., true)] {
            let edge = (cycle as f64 + phase) / settings.frequency;
            advance(&mut c, edge);
            let before = c.take_discontinuity().unwrap();
            let after = c.snapshot();
            assert!((edge - before.time).abs() <= 1e-12 && before.time == after.time);
            assert_eq!(before.nodes["pwm"] > 1.65, !rising, "left of {edge}");
            assert_eq!(after.nodes["pwm"] > 1.65, rising, "right of {edge}");
        }
    }
}

#[test]
fn real_gpio_drive_converges_through_a_mosfet_turn_on_and_release() {
    let cat = gen_domain::catalog::builtin_catalog();
    let mut p = gen_domain::generator::generate(
        &DesignIntent {
            name: "GPIO".into(),
            template: "powerDriver".into(),
            input_voltage: 12.,
            load_current: 1.,
            board_width: 120.,
            board_height: 90.,
        },
        &cat,
    )
    .unwrap();
    let mut recipe = gen_domain::physics::recipe(&p);
    recipe.firmware.as_mut().unwrap().mode = "program".into();
    let id = recipe.firmware.as_ref().unwrap().component_id.clone();
    p.simulation_recipe = Some(recipe);
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.001);
    let pin = PinRef {
        component_id: id,
        pin_id: "21".into(),
    };
    c.set_pin_voltage(&pin, Some(3.3)).unwrap();
    advance(&mut c, 0.00101); // Finite gate charge and GPIO output impedance.
    assert!(c.snapshot().readings["load"].current > 0.8);
    c.set_pin_voltage(&pin, Some(0.)).unwrap();
    advance(&mut c, 0.00102);
    assert!(c.snapshot().readings["load"].current < 1e-6);
}

#[test]
fn heat_follows_the_rc_reference_and_cooling_clears_the_present_alarm() {
    let mut p = fixture();
    p.board.thermal_stack = None; // Isolate the reference single RC from board conduction.
    p.components
        .iter_mut()
        .find(|c| c.id == "load")
        .unwrap()
        .values
        .insert("tempco".into(), 0.);
    p.simulation_recipe = Some(SimulationRecipe {
        physics: std::collections::BTreeMap::from([(
            "load".into(),
            PhysicsProfile {
                model: "engineering-v2".into(),
                source: "analytic RC test".into(),
                estimated: true,
                parameters: std::collections::BTreeMap::from([
                    ("thermalResistance".into(), 1000.),
                    ("thermalCapacity".into(), 0.0001),
                ]),
                failure: None,
            },
        )]),
        ..Default::default()
    });
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.1);
    let hot = c.snapshot().readings["load"].clone();
    let expected = p.simulation_settings.ambient + hot.power * 1000. * (1. - (-1f64).exp());
    assert!((hot.temperature - expected).abs() < 1e-5);
    assert_eq!(hot.state, "overheat");
    c.schedule(SimulationStimulus::Source {
        time: 0.1,
        component_id: "source".into(),
        waveform: SourceWaveform::Constant { value: 0. },
    })
    .unwrap();
    advance(&mut c, 1.5);
    let cold = &c.snapshot().readings["load"];
    assert!((cold.temperature - p.simulation_settings.ambient).abs() < 0.01);
    assert_eq!(cold.state, "normal");
    assert_eq!(
        c.events().iter().filter(|e| e.kind == "overheat").count(),
        1
    );
}

#[test]
fn fuse_clearing_time_matches_the_constant_current_i_squared_t_reference() {
    let cat = gen_domain::catalog::builtin_catalog();
    let mut p = fixture();
    p = gen_domain::commands::apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: vec![ProjectCommand::AddComponent {
                definition_id: "fuse".into(),
                x: 40.,
                y: 30.,
            }],
        },
        &cat,
    )
    .unwrap();
    let id = p.components.last().unwrap().id.clone();
    for c in &mut p.components {
        if c.id == "load" {
            c.values.insert("resistance".into(), 10.);
            c.values.insert("tempco".into(), 0.);
        }
        if c.id == id {
            c.values.insert("ratedCurrent".into(), 0.1);
            c.values.insert("i2t".into(), 1.);
        }
    }
    p.nets
        .iter_mut()
        .find(|n| n.id == "vin")
        .unwrap()
        .nodes
        .retain(|n| n.component_id != "load");
    p.nets
        .iter_mut()
        .find(|n| n.id == "vin")
        .unwrap()
        .nodes
        .push(PinRef {
            component_id: id.clone(),
            pin_id: "1".into(),
        });
    p.nets.push(Net {
        id: "after-fuse".into(),
        name: "FUSED".into(),
        nodes: vec![
            PinRef {
                component_id: id.clone(),
                pin_id: "2".into(),
            },
            PinRef {
                component_id: "load".into(),
                pin_id: "1".into(),
            },
        ],
    });
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    let current = c.snapshot().readings[&id].current;
    let expected = 1. / (current * current - 0.01);
    advance(&mut c, expected + 0.05);
    let event = c.events().iter().find(|e| e.kind == "fuse-open").unwrap();
    assert!(
        (event.time - expected).abs() < 1e-7,
        "{} vs {expected}",
        event.time
    );
    assert!(c.snapshot().readings["load"].current < 1e-6);
}
