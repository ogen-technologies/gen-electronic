use gen_application::{Session, routing};
use gen_domain::{catalog::builtin_catalog, checks, commands::validate_project, generator, *};
use std::sync::atomic::AtomicBool;
#[test]
fn undo_redo_and_revision_guard_form_a_single_history() {
    let cat = builtin_catalog();
    let mut session = Session::new(generator::demo(&cat)).unwrap();
    let initial = session.project.clone();
    let view = session
        .execute(
            &CommandBatch {
                expected_revision: 0,
                commands: vec![ProjectCommand::RenameProject {
                    name: "Changed".into(),
                }],
            },
            &cat,
        )
        .unwrap();
    assert!(view.dirty);
    assert_eq!(view.project.revision, 1);
    let view = session.undo().unwrap();
    assert_eq!(view.project.name, initial.name);
    assert_eq!(view.project.revision, 2);
    assert!(!view.dirty);
    let view = session.redo().unwrap();
    assert_eq!(view.project.name, "Changed");
    assert_eq!(view.project.revision, 3);
    session.mark_saved();
    assert!(!session.view().dirty);
}
#[test]
fn router_produces_connected_copper_for_the_resistive_fixture() {
    let p = generator::generate(
        &DesignIntent {
            name: "Routing".into(),
            template: "resistorLab".into(),
            input_voltage: 12.,
            load_current: 1.,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap();
    let routed = routing::route(&p, &AtomicBool::new(false)).unwrap();
    validate_project(&routed).unwrap();
    assert!(
        routed
            .nets
            .iter()
            .all(|n| checks::net_is_routed(&routed, n))
    );
    assert!(!checks::check(&routed).iter().any(|d| d.severity == "error"));
    assert_eq!(p.nets, routed.nets);
}
#[test]
fn route_cancellation_does_not_mutate_the_document() {
    let p = generator::demo(&builtin_catalog());
    let initial = p.clone();
    assert!(routing::route(&p, &AtomicBool::new(true)).is_err());
    assert_eq!(p, initial);
}

#[test]
fn power_driver_routes_all_nets_without_internal_clearance_errors() {
    let p = gen_domain::generator::demo(&gen_domain::catalog::builtin_catalog());
    let routed =
        gen_application::routing::route(&p, &std::sync::atomic::AtomicBool::new(false)).unwrap();
    let diagnostics = gen_domain::checks::check(&routed);
    assert!(
        !diagnostics
            .iter()
            .any(|d| d.severity == "error" || d.code == "drc.unrouted"),
        "{diagnostics:?}"
    );
    assert!(routed.traces.len() >= p.nets.len());
}
