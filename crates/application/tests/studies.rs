use gen_application::studies;
use gen_domain::{catalog::builtin_catalog, generator, *};
use std::sync::atomic::AtomicBool;
fn project() -> ProjectSnapshot {
    let mut p = generator::generate(
        &DesignIntent {
            name: "Study reference".into(),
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
fn request(p: &ProjectSnapshot) -> StudyRequest {
    StudyRequest {
        expected_revision: p.revision,
        plan: StudyPlan::Sweep {
            component_id: "load".into(),
            key: "resistance".into(),
            from: 50.,
            to: 200.,
            scale: "linear".into(),
        },
        points: 5,
        probe: Probe::Component {
            component_id: "load".into(),
            quantity: "current".into(),
        },
        metric: "mean".into(),
        window_start: 0.,
        minimum: Some(0.08),
        maximum: Some(0.15),
        settings: SimulationSettings {
            duration: 0.01,
            ..Default::default()
        },
    }
}
#[test]
fn resistance_sweep_matches_ohms_law_preserves_snapshot_and_prepares_a_separate_proposal() {
    let p = project();
    let before = serde_json::to_string(&p).unwrap();
    let result =
        studies::run(&p, request(&p), &builtin_catalog(), &AtomicBool::new(false)).unwrap();
    assert!((result.nominal.mean - 10. / 100.05).abs() < 1e-9);
    for point in &result.points {
        let expected = 10. / (point.values[0].value + 0.05);
        assert!((point.measured.unwrap() - expected).abs() < 1e-9);
        assert_eq!(point.accepted, Some((0.08..=0.15).contains(&expected)));
    }
    assert_eq!(serde_json::to_string(&p).unwrap(), before);
    let proposal = studies::proposal(&p, &result, 0).unwrap();
    assert!(matches!(
        proposal.commands[0],
        ProjectCommand::SetParameter { value: 50., .. }
    ));
    let mut changed = p.clone();
    changed.revision += 1;
    assert!(
        studies::proposal(&changed, &result, 0)
            .unwrap_err()
            .contains("changé")
    );
    let mut log = request(&p);
    log.points = 3;
    log.plan = StudyPlan::Sweep {
        component_id: "load".into(),
        key: "resistance".into(),
        from: 10.,
        to: 1000.,
        scale: "log".into(),
    };
    let log = studies::run(&p, log, &builtin_catalog(), &AtomicBool::new(false)).unwrap();
    assert!((log.points[1].values[0].value - 100.).abs() < 1e-10);
}
#[test]
fn tolerance_is_seeded_bounded_and_reports_empirical_percentiles_and_acceptance() {
    let p = project();
    let mut request = request(&p);
    request.points = 24;
    request.plan = StudyPlan::Tolerance {
        parameters: vec![ToleranceParameter {
            component_id: "load".into(),
            key: "resistance".into(),
            percent: 10.,
        }],
        seed: 42,
    };
    request.minimum = Some(0.097);
    request.maximum = Some(0.103);
    let a = studies::run(
        &p,
        request.clone(),
        &builtin_catalog(),
        &AtomicBool::new(false),
    )
    .unwrap();
    let b = studies::run(
        &p,
        request.clone(),
        &builtin_catalog(),
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(
        serde_json::to_string(&a).unwrap(),
        serde_json::to_string(&b).unwrap()
    );
    for point in &a.points {
        assert!((90.0..=110.).contains(&point.values[0].value));
    }
    let d = a.distribution.unwrap();
    assert!(d.minimum <= d.p05 && d.p05 <= d.median && d.median <= d.p95 && d.p95 <= d.maximum);
    assert!(d.accepted > 0 && d.accepted < 24 && d.failed == 0);
    assert!(d.standard_deviation > 0.);
    if let StudyPlan::Tolerance { seed, .. } = &mut request.plan {
        *seed = 43;
    }
    let c = studies::run(&p, request, &builtin_catalog(), &AtomicBool::new(false)).unwrap();
    assert_ne!(a.points[0].values[0].value, c.points[0].values[0].value);
}
#[test]
fn studies_reject_bad_inputs_stale_revision_cancellation_and_unbounded_total_work() {
    let p = project();
    let mut r = request(&p);
    r.expected_revision = 3;
    assert!(
        studies::run(&p, r, &builtin_catalog(), &AtomicBool::new(false))
            .unwrap_err()
            .contains("changé")
    );
    let mut r = request(&p);
    r.points = 65;
    assert!(studies::run(&p, r, &builtin_catalog(), &AtomicBool::new(false)).is_err());
    let mut r = request(&p);
    r.plan = StudyPlan::Tolerance {
        parameters: vec![ToleranceParameter {
            component_id: "load".into(),
            key: "resistance".into(),
            percent: 101.,
        }],
        seed: 0,
    };
    assert!(studies::run(&p, r, &builtin_catalog(), &AtomicBool::new(false)).is_err());
    assert!(
        studies::run(&p, request(&p), &builtin_catalog(), &AtomicBool::new(true))
            .unwrap_err()
            .contains("annulée")
    );
    // At 4 µs, 65 × 25 000 intervals fit, but the two accepted half-steps per
    // interval exceed the aggregate limit even before adaptive refinement.
    for step in [1e-6, 4e-6] {
        let mut r = request(&p);
        r.points = 64;
        r.settings.duration = 0.1;
        r.settings.max_time_step = Some(step);
        assert!(
            studies::run(&p, r, &builtin_catalog(), &AtomicBool::new(false))
                .unwrap_err()
                .contains("Budget numérique total")
        );
    }
}

#[test]
fn invalid_corners_are_kept_as_failures_instead_of_zero_measurements_or_successes() {
    let p = project();
    let pin = |id: &str, n: &str| PinRef {
        component_id: id.into(),
        pin_id: n.into(),
    };
    let p = gen_domain::commands::apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: vec![
                ProjectCommand::AddComponent {
                    definition_id: "relay".into(),
                    x: 50.,
                    y: 60.,
                },
                ProjectCommand::ConnectPins {
                    from: pin("part-1", "1"),
                    to: pin("source", "1"),
                },
                ProjectCommand::ConnectPins {
                    from: pin("part-1", "2"),
                    to: pin("source", "2"),
                },
                ProjectCommand::ConnectPins {
                    from: pin("part-1", "3"),
                    to: pin("source", "1"),
                },
                ProjectCommand::ConnectPins {
                    from: pin("part-1", "4"),
                    to: pin("load", "1"),
                },
            ],
        },
        &builtin_catalog(),
    )
    .unwrap();
    let mut r = request(&p);
    r.points = 3;
    r.minimum = Some(0.);
    r.maximum = Some(1.);
    r.plan = StudyPlan::Sweep {
        component_id: "part-1".into(),
        key: "dropoutVoltage".into(),
        from: 1.,
        to: 5.,
        scale: "linear".into(),
    };
    let result = studies::run(&p, r, &builtin_catalog(), &AtomicBool::new(false)).unwrap();
    let failed = &result.points[2];
    assert!(failed.error.is_some());
    assert!(failed.measured.is_none() && failed.statistics.is_none());
    assert_eq!(failed.accepted, Some(false));
    assert_eq!(result.distribution.as_ref().unwrap().failed, 1);
    assert_eq!(result.distribution.as_ref().unwrap().accepted, 2);
    assert!(studies::proposal(&p, &result, 2).is_err());
}
