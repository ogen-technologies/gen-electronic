use gen_domain::{
    CommandBatch, ProjectCommand, catalog::builtin_catalog, commands::apply_batch, generator, *,
};
fn p() -> ProjectSnapshot {
    generator::demo(&builtin_catalog())
}
fn apply(p: &ProjectSnapshot, command: ProjectCommand) -> DomainResult<ProjectSnapshot> {
    apply_batch(
        p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: vec![command],
        },
        &builtin_catalog(),
    )
}
#[test]
fn group_translation_is_atomic_preserves_offsets_and_schematic_independence() {
    let p = p();
    let ids = vec!["load".into(), "mosfet".into()];
    let next = apply(
        &p,
        ProjectCommand::TranslateSelection {
            ids: ids.clone(),
            dx: -5.,
            dy: 2.,
            schematic: false,
        },
    )
    .unwrap();
    for id in &ids {
        let a = p.components.iter().find(|c| &c.id == id).unwrap();
        let b = next.components.iter().find(|c| &c.id == id).unwrap();
        assert_eq!(b.position.x, a.position.x - 5.);
        assert_eq!(b.position.y, a.position.y + 2.);
    }
    assert_eq!(p.schematic, next.schematic);
    assert_eq!(p.nets, next.nets);
    let invalid = apply(
        &p,
        ProjectCommand::TranslateSelection {
            ids,
            dx: 500.,
            dy: 0.,
            schematic: false,
        },
    );
    assert!(invalid.is_err());
    assert_eq!(p.revision, 0);
}
#[test]
fn duplicate_clones_internal_connections_and_thermal_links_with_unique_references() {
    let mut p = p();
    p.thermal_links.push(ThermalLink {
        id: "t1".into(),
        from: "load".into(),
        to: "mosfet".into(),
        resistance: 20.,
    });
    let before = p.components.len();
    let next = apply(
        &p,
        ProjectCommand::DuplicateSelection {
            ids: vec!["load".into(), "mosfet".into()],
            dx: -8.,
            dy: 8.,
        },
    )
    .unwrap();
    assert_eq!(next.components.len(), before + 2);
    assert_eq!(next.thermal_links.len(), 2);
    assert_eq!(
        next.components
            .iter()
            .map(|c| &c.reference)
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        before + 2
    );
    let added: Vec<_> = next
        .components
        .iter()
        .skip(before)
        .map(|c| c.id.clone())
        .collect();
    assert!(
        next.nets
            .iter()
            .any(|n| n.nodes.len() == 2 && n.nodes.iter().all(|r| added.contains(&r.component_id)))
    );
    let gnd = next.nets.iter().find(|n| n.name == "GND").unwrap();
    assert!(gnd.nodes.iter().any(|r| r.component_id == added[1]));
    let original = ["load", "mosfet"];
    let groups = |space: bool| {
        let at = |id: &str| {
            if space {
                next.schematic[id].position
            } else {
                next.components
                    .iter()
                    .find(|c| c.id == id)
                    .unwrap()
                    .position
            }
        };
        let shift = |i: usize| {
            let (a, b) = (at(original[i]), at(&added[i]));
            Point {
                x: b.x - a.x,
                y: b.y - a.y,
            }
        };
        assert!(checks::distance(shift(0), shift(1)) < 1e-6);
    };
    groups(false);
    groups(true);
    for id in &added {
        let at = next.schematic[id].position;
        for s in p.schematic.values() {
            assert!((s.position.x - at.x).abs() >= 15.24 || (s.position.y - at.y).abs() >= 10.16);
        }
    }
    assert!(
        p.components
            .iter()
            .all(|c| next.components.iter().any(|n| n == c))
    );
}
#[test]
fn group_delete_prunes_connectivity_thermal_state_and_copper() {
    let mut p = p();
    p.vias.push(Via {
        id: "v1".into(),
        net_id: "drain".into(),
        position: Point { x: 80., y: 40. },
        diameter: 0.8,
        drill: 0.4,
    });
    let next = apply(
        &p,
        ProjectCommand::DeleteSelection {
            ids: vec!["load".into(), "mosfet".into()],
        },
    )
    .unwrap();
    assert!(next.vias.is_empty());
    assert!(!next.schematic.contains_key("load"));
    assert!(next.nets.iter().all(|n| {
        n.nodes.len() >= 2
            && n.nodes
                .iter()
                .all(|r| r.component_id != "load" && r.component_id != "mosfet")
    }));
}
#[test]
fn rotating_symbols_as_a_group_keeps_physical_footprints_unchanged() {
    let p = p();
    let ids = vec!["load".into(), "mosfet".into()];
    let next = apply(
        &p,
        ProjectCommand::RotateSelection {
            ids,
            schematic: true,
        },
    )
    .unwrap();
    assert_eq!(next.components, p.components);
    assert_eq!(next.schematic["load"].rotation, 90.);
    let a = p.schematic["load"].position;
    let b = p.schematic["mosfet"].position;
    let c = next.schematic["load"].position;
    let d = next.schematic["mosfet"].position;
    assert!(((a.x - b.x).hypot(a.y - b.y) - (c.x - d.x).hypot(c.y - d.y)).abs() < 1e-9);
}

#[test]
fn explicit_footprint_pose_normalizes_angles_and_only_invalidates_attached_copper() {
    let mut p = p();
    let attached = |n: &&Net| n.nodes.iter().any(|r| r.component_id == "load");
    let affected = p.nets.iter().find(attached).unwrap().id.clone();
    let other = p.nets.iter().find(|n| !attached(n)).unwrap().id.clone();
    let node = p
        .nets
        .iter()
        .find(attached)
        .unwrap()
        .nodes
        .iter()
        .find(|r| r.component_id == "load")
        .unwrap();
    let contact = catalog::pin_position(&p, node).unwrap();
    p.vias = [affected.clone(), other.clone(), affected.clone()]
        .into_iter()
        .enumerate()
        .map(|(i, net)| Via {
            id: format!("qual-{i}"),
            net_id: net,
            position: if i == 0 {
                contact
            } else {
                Point {
                    x: 80. + i as f64 * 2.,
                    y: 40.,
                }
            },
            diameter: 0.8,
            drill: 0.4,
        })
        .collect();
    let original = p
        .components
        .iter()
        .find(|c| c.id == "load")
        .unwrap()
        .position;
    let command = |rotation| ProjectCommand::SetComponentPose {
        id: "load".into(),
        position: original,
        rotation,
    };
    let next = apply(&p, command(-15.)).unwrap();
    assert_eq!(
        next.components
            .iter()
            .find(|c| c.id == "load")
            .unwrap()
            .rotation,
        345.
    );
    assert_eq!(next.nets, p.nets);
    assert_eq!(next.schematic, p.schematic);
    // Only the via at the pad moves out of scope. An isolated via and other
    // branches of the same network must survive a footprint operation.
    assert_eq!(next.vias, p.vias[1..]);
    assert!(next.vias.iter().any(|v| v.net_id == other));
    assert!(apply(&p, command(f64::NAN)).is_err());
}

#[test]
fn serializing_small_pose_values_preserves_the_exact_persisted_coordinates() {
    let p = Point {
        x: 0.0011951190000000001,
        y: 359.99999999999994,
    };
    let wire = serde_json::to_vec(&p).unwrap();
    assert_eq!(serde_json::from_slice::<Point>(&wire).unwrap(), p);
}
