//! Compare installed profiles to the design snapshot. Applying is an ordinary
//! revision-checked transaction, including when editing a mounted board.
use crate::{catalog, *};
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Difference {
    pub id: String,
    pub name: String,
    pub references: Vec<String>,
    pub before: String,
    pub after: String,
    pub parameters: Vec<String>,
    pub pads: usize,
    pub blocked: Option<String>,
}
pub fn preview(p: &ProjectSnapshot, lib: &[ComponentDefinition]) -> Vec<Difference> {
    fn describe(d: &ComponentDefinition) -> String {
        format!(
            "{} · {} × {} × {} mm · {}",
            d.package_name, d.width, d.depth, d.height, d.electrical_model
        )
    }
    let mut differences = Vec::new();
    for old in &p.definitions {
        let Some(new) = lib.iter().find(|d| d.id == old.id && d.package.is_some()) else {
            continue;
        };
        if old == new {
            continue;
        }
        let parts: Vec<_> = p
            .components
            .iter()
            .filter(|c| c.definition_id == old.id)
            .collect();
        let mut blocked =
            (old.pins.len() != new.pins.len()).then(|| "Nombre de bornes différent".to_string());
        let mut pads = 0;
        for pin in &old.pins {
            let Some(next) = new
                .pins
                .iter()
                .find(|b| b.id == pin.id && b.name == pin.name && b.role == pin.role)
            else {
                blocked = Some(format!(
                    "Correspondance ambiguë pour la broche {} ({})",
                    pin.id, pin.name
                ));
                continue;
            };
            let moved = (pin.x - next.x).hypot(pin.y - next.y) > 1e-6;
            if moved || catalog::pad_geometry(old, pin) != catalog::pad_geometry(new, next) {
                pads += 1;
            }
            if moved
                && parts.iter().any(|c| {
                    catalog::net_for(p, &c.id, &pin.id)
                        .is_some_and(|net| p.traces.iter().any(|t| t.net_id == net.id))
                })
            {
                blocked = Some("Une borne déplacée est reliée à une piste. Révisez le routage de ce réseau avant la mise à jour.".into());
            }
        }
        for param in &old.parameters {
            let compatible = new
                .parameters
                .iter()
                .find(|k| k.key == param.key && k.unit == param.unit)
                .is_some_and(|spec| {
                    parts.iter().all(|c| {
                        c.values
                            .get(&spec.key)
                            .is_none_or(|x| (spec.min..=spec.max).contains(x))
                    })
                });
            if !compatible {
                blocked = Some(format!(
                    "Paramètre personnalisé incompatible « {} »",
                    param.label
                ));
            }
        }
        let mut parameters = Vec::new();
        for next in &new.parameters {
            let detail = match old.parameters.iter().find(|s| s.key == next.key) {
                None => format!("{} ajouté ({} {})", next.label, next.initial, next.unit),
                Some(prev)
                    if prev.initial != next.initial
                        || prev.min != next.min
                        || prev.max != next.max =>
                {
                    format!(
                        "{} · défaut {} → {} {} · plage {}–{} → {}–{} {}",
                        next.label,
                        prev.initial,
                        next.initial,
                        next.unit,
                        prev.min,
                        prev.max,
                        next.min,
                        next.max,
                        next.unit
                    )
                }
                _ => continue,
            };
            parameters.push(detail);
        }
        differences.push(Difference {
            id: old.id.clone(),
            name: old.name.clone(),
            references: parts.iter().map(|c| c.reference.clone()).collect(),
            before: describe(old),
            after: describe(new),
            pads,
            parameters,
            blocked,
        });
    }
    differences
}
pub fn apply(
    p: &mut ProjectSnapshot,
    lib: &[ComponentDefinition],
    ids: &[String],
    thermal: bool,
) -> DomainResult<()> {
    if ids.is_empty() && !thermal {
        return Err("Aucun modèle sélectionné".into());
    }
    let differences = preview(p, lib);
    for id in ids {
        let diff = differences
            .iter()
            .find(|d| d.id == *id)
            .ok_or("Modèle déjà à jour ou absent")?;
        if let Some(reason) = &diff.blocked {
            return Err(reason.clone());
        }
    }
    for id in ids {
        let d = lib.iter().find(|d| d.id == *id).unwrap();
        for c in p.components.iter_mut().filter(|c| c.definition_id == *id) {
            for param in &d.parameters {
                c.values.entry(param.key.clone()).or_insert(param.initial);
            }
        }
        *p.definitions.iter_mut().find(|d| d.id == *id).unwrap() = d.clone();
    }
    if thermal && p.board.thermal_stack.is_none() {
        p.board.thermal_stack = Some(ThermalStack::default());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_is_pure_and_routed_pad_motion_or_ambiguous_names_block_the_transaction() {
        let catalog = catalog::builtin_catalog();
        let mut p = crate::generator::generate(
            &DesignIntent {
                name: "Ancien".into(),
                template: "resistorLab".into(),
                input_voltage: 10.,
                load_current: 0.1,
                board_width: 120.,
                board_height: 90.,
            },
            &catalog,
        )
        .unwrap();
        let raw: Vec<ComponentDefinition> =
            serde_json::from_str(include_str!("../../../data/catalog/components.json")).unwrap();
        for d in &mut p.definitions {
            *d = raw.iter().find(|old| old.id == d.id).unwrap().clone();
        }
        for c in &mut p.components {
            let d = p
                .definitions
                .iter()
                .find(|d| d.id == c.definition_id)
                .unwrap();
            c.values
                .retain(|k, _| d.parameters.iter().any(|s| s.key == *k));
        }
        p.board.thermal_stack = None;
        let bytes = serde_json::to_vec(&p).unwrap();
        let diff = preview(&p, &catalog);
        assert_eq!(serde_json::to_vec(&p).unwrap(), bytes);
        let ids: Vec<_> = diff.iter().map(|d| d.id.clone()).collect();
        let mut updated = p.clone();
        apply(&mut updated, &catalog, &ids, true).unwrap();
        crate::commands::validate_project(&updated).unwrap();
        assert_eq!(updated.nets, p.nets);
        assert!(updated.board.thermal_stack.is_some());
        p.definitions[0].pins[0].name = "custom terminal".into();
        assert!(preview(&p, &catalog).iter().any(|d| d.blocked.is_some()));
        assert!(apply(&mut p, &catalog, &ids, false).is_err());
    }
}
