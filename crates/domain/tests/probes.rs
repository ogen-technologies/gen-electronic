use gen_domain::{catalog::builtin_catalog, generator, probes, simulation, *};
use std::sync::atomic::AtomicBool;
fn project() -> ProjectSnapshot {
    let mut p = generator::generate(
        &DesignIntent {
            name: "Probe reference".into(),
            template: "resistorLab".into(),
            input_voltage: 10.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap();
    p.components
        .iter_mut()
        .find(|c| c.id == "load")
        .unwrap()
        .values
        .insert("tempco".into(), 0.);
    p
}
#[test]
fn accumulator_integrates_nonuniform_time_and_clips_the_measurement_window() {
    let mut accumulator = probes::Accumulator::new(0.25).unwrap();
    for t in [0., 0.1, 0.3, 0.8, 1.] {
        accumulator.push(t, 2. * t).unwrap();
    }
    let stats = accumulator.finish().unwrap();
    assert!((stats.mean - 1.25).abs() < 1e-12);
    assert!((stats.rms.powi(2) - 1.75).abs() < 1e-12);
    assert_eq!(stats.minimum, 0.5);
    assert_eq!(stats.maximum, 2.);
    assert_eq!(stats.peak_time, 1.);
    let mut bad = probes::Accumulator::new(0.).unwrap();
    bad.push(0., 1.).unwrap();
    assert!(bad.push(0., 2.).is_err());
    assert!(bad.push(1., f64::NAN).is_err());
}
#[test]
fn probes_use_all_solver_steps_and_differential_polarity_without_changing_the_document() {
    let p = project();
    let original = serde_json::to_string(&p).unwrap();
    let settings = SimulationSettings {
        duration: 0.015,
        max_time_step: Some(0.000005),
        ..Default::default()
    };
    let observation = simulation::observe(
        &p,
        &settings,
        &AtomicBool::new(false),
        &Probe::Component {
            component_id: "load".into(),
            quantity: "current".into(),
        },
        0.,
        &mut simulation::Budget::study(),
    )
    .unwrap();
    let stats = observation.statistics;
    let run = simulation::simulate(&p, &settings, &AtomicBool::new(false)).unwrap();
    let expected = 10. / 100.05;
    assert!((stats.mean - expected).abs() < 1e-9);
    assert!((stats.rms - expected).abs() < 1e-9);
    assert!(stats.samples as usize > run.samples.len() * 3);
    assert_eq!(stats.end_time, settings.duration);
    let observation = simulation::observe(
        &p,
        &settings,
        &AtomicBool::new(false),
        &Probe::Voltage {
            positive: "ground".into(),
            negative: "vin".into(),
        },
        settings.duration,
        &mut simulation::Budget::study(),
    )
    .unwrap();
    let voltage = observation.statistics;
    assert!((voltage.final_value + expected * 100.).abs() < 1e-9);
    assert_eq!(voltage.samples, 1);
    assert_eq!(serde_json::to_string(&p).unwrap(), original);
}
#[test]
fn delayed_pulses_integrate_exactly_across_edges_and_linear_ramps() {
    let mut p = project();
    let settings = SimulationSettings {
        duration: 0.01,
        ..Default::default()
    };
    for (rise, fall) in [(0., 0.), (0.00005, 0.00012)] {
        let frequency = 1000.;
        let duty = 0.25;
        p.simulation_recipe = Some(SimulationRecipe {
            stimuli: vec![SimulationStimulus::Source {
                time: 0.,
                component_id: "source".into(),
                waveform: SourceWaveform::Pulse {
                    low: 0.,
                    high: 8.,
                    duty,
                    frequency,
                    delay: 0.0004,
                    rise,
                    fall,
                },
            }],
            ..Default::default()
        });
        let stats = simulation::observe(
            &p,
            &settings,
            &AtomicBool::new(false),
            &Probe::Component {
                component_id: "load".into(),
                quantity: "current".into(),
            },
            0.,
            &mut simulation::Budget::study(),
        )
        .unwrap()
        .statistics;
        let high = 8. / 100.05;
        let mean = high * (duty + frequency * (fall - rise) / 2.);
        let rms = high * (duty + frequency * (fall - 2. * rise) / 3.).sqrt();
        assert!((stats.mean - mean).abs() < 1e-9, "{} vs {mean}", stats.mean);
        assert!((stats.rms - rms).abs() < 1e-9, "{} vs {rms}", stats.rms);
        assert!(stats.final_value.abs() < 1e-9);
        // The clipped window starts exactly at the first positive edge.
        let voltage = simulation::observe(
            &p,
            &settings,
            &AtomicBool::new(false),
            &Probe::Voltage {
                positive: "vin".into(),
                negative: "ground".into(),
            },
            0.0004,
            &mut simulation::Budget::study(),
        )
        .unwrap()
        .statistics;
        assert!((voltage.mean - mean * 100. / 0.96).abs() < 1e-9);
        assert!((voltage.rms - rms * 100. / 0.96_f64.sqrt()).abs() < 1e-9);
    }
}

#[test]
fn invalid_probes_and_excessive_time_resolution_are_rejected_before_long_computations() {
    let p = project();
    assert!(
        probes::validate(
            &p,
            &Probe::Voltage {
                positive: "vin".into(),
                negative: "vin".into()
            }
        )
        .is_err()
    );
    assert!(
        probes::validate(
            &p,
            &Probe::Component {
                component_id: "load".into(),
                quantity: "angularVelocity".into()
            }
        )
        .is_err()
    );
    let s = SimulationSettings {
        duration: 1.,
        max_time_step: Some(1e-9),
        ..Default::default()
    };
    assert!(
        simulation::simulate(&p, &s, &AtomicBool::new(false))
            .unwrap_err()
            .contains("Budget")
    );
    assert!(
        simulation::simulate(&p, &s, &AtomicBool::new(true))
            .unwrap_err()
            .contains("annulée")
    );
    let mut legacy = serde_json::to_value(&p).unwrap();
    legacy["simulationSettings"]
        .as_object_mut()
        .unwrap()
        .remove("maxTimeStep");
    let restored = gen_domain::document::decode(&serde_json::to_vec(&legacy).unwrap()).unwrap();
    assert_eq!(restored.simulation_settings.max_time_step, None);
}
