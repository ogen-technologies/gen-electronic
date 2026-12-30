use gen_application::{assistant, placement};
use gen_domain::{catalog::builtin_catalog, commands::apply_batch, generator, *};
use std::sync::atomic::AtomicBool;
#[test]
fn analysis_uses_calculated_power_and_proposes_review_without_mutating() {
    let catalog = builtin_catalog();
    let mut p = generator::demo(&catalog);
    p.components
        .iter_mut()
        .find(|c| c.id == "load")
        .unwrap()
        .values
        .insert("ratedPower".into(), 1.);
    let original = p.clone();
    let review = assistant::analyze(&p, &catalog, &AtomicBool::new(false)).unwrap();
    assert_eq!(p, original);
    assert!(
        review
            .diagnostics
            .iter()
            .any(|d| d.code == "rating.ratedPower")
    );
    let proposal = review
        .proposals
        .iter()
        .find(|p| p.changes.iter().any(|c| c.contains("ratedPower")))
        .unwrap();
    let next = apply_batch(&p, &proposal.batch, &catalog).unwrap();
    assert_eq!(
        next.components
            .iter()
            .find(|c| c.id == "load")
            .unwrap()
            .values["ratedPower"],
        25.
    );
}
#[test]
fn invalid_or_over_budget_model_commands_fail_before_preview() {
    let catalog = builtin_catalog();
    let p = generator::demo(&catalog);
    for commands in [
        vec![ProjectCommand::SetParameter {
            id: "load".into(),
            key: "resistance".into(),
            value: -1.,
        }],
        (0..=MAX_ASSISTANT_COMMANDS)
            .map(|_| ProjectCommand::RenameProject {
                name: "Extra".into(),
            })
            .collect(),
    ] {
        assert!(
            assistant::preview(
                &p,
                AssistantAnswer {
                    summary: "Invalid".into(),
                    commands
                },
                &catalog,
                "llama.cpp"
            )
            .is_err()
        );
    }
}
#[test]
fn preview_names_a_replacement_when_delete_and_add_reuse_a_component_id() {
    let catalog = builtin_catalog();
    let original = generator::demo(&catalog);
    let p = apply_batch(
        &original,
        &CommandBatch {
            expected_revision: original.revision,
            commands: vec![ProjectCommand::AddComponent {
                definition_id: "resistor".into(),
                x: 75.,
                y: 75.,
            }],
        },
        &catalog,
    )
    .unwrap();
    let added = p
        .components
        .iter()
        .find(|c| !original.components.iter().any(|old| old.id == c.id))
        .unwrap();
    let review = assistant::preview(
        &p,
        AssistantAnswer {
            summary: "Remplacer la pièce".into(),
            commands: vec![
                ProjectCommand::DeleteSelection {
                    ids: vec![added.id.clone()],
                },
                ProjectCommand::AddComponent {
                    definition_id: "led".into(),
                    x: 75.,
                    y: 75.,
                },
            ],
        },
        &catalog,
        "test",
    )
    .unwrap();
    assert!(
        review
            .changes
            .iter()
            .any(|c| c.starts_with("Remplacer ") && c.contains("LED")),
        "{:?}",
        review.changes
    );
    assert_eq!(
        p.components
            .iter()
            .find(|c| c.id == added.id)
            .unwrap()
            .definition_id,
        "resistor"
    );
}
#[test]
fn placement_proposes_a_deterministic_improvement_and_preserves_fixed_modules() {
    let catalog = builtin_catalog();
    let p = generator::demo(&catalog);
    let original = p.clone();
    let a = placement::propose(&p, &catalog, &AtomicBool::new(false)).unwrap();
    let b = placement::propose(&p, &catalog, &AtomicBool::new(false)).unwrap();
    assert_eq!(
        serde_json::to_value(&a.batch).unwrap(),
        serde_json::to_value(&b.batch).unwrap()
    );
    let next = apply_batch(&p, &a.batch, &catalog).unwrap();
    assert!(placement::wire_length(&next) < placement::wire_length(&p));
    for id in ["source", "esp32"] {
        assert_eq!(
            next.components
                .iter()
                .find(|c| c.id == id)
                .unwrap()
                .position,
            p.components.iter().find(|c| c.id == id).unwrap().position
        );
    }
    assert_eq!(p, original);
    assert_eq!(p.schematic, next.schematic);
    assert!(
        !gen_domain::checks::check(&next)
            .iter()
            .any(|d| d.severity == "error")
    );
    assert!(placement::propose(&p, &catalog, &AtomicBool::new(true)).is_err());
}

#[test]
fn placement_considers_connected_parts_beyond_the_old_prefix() {
    let cat = builtin_catalog();
    let mut p = generator::demo(&cat);
    p.board.width = 520.;
    p.board.height = 220.;
    let commands = (0..72)
        .map(|i| ProjectCommand::AddComponent {
            definition_id: "resistor".into(),
            x: 180. + (i % 12) as f64 * 20.,
            y: 20. + (i / 12) as f64 * 22.,
        })
        .collect();
    let mut p = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands,
        },
        &cat,
    )
    .unwrap();
    let last = p.components.last().unwrap().clone();
    p.nets[0].nodes.push(PinRef {
        component_id: last.id.clone(),
        pin_id: "1".into(),
    });
    let proposal = placement::propose(&p, &cat, &AtomicBool::new(false)).unwrap();
    let placed = apply_batch(&p, &proposal.batch, &cat).unwrap();
    assert_ne!(placed.components.last().unwrap().position, last.position);
    assert!(placement::wire_length(&placed) < placement::wire_length(&p));
    assert_eq!(p.schematic, placed.schematic);
}
