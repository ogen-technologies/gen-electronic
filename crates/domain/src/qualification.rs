//! Evidence belongs to a particular simulation/geometry model and operating envelope.
use crate::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const DOMAINS: [&str; 4] = ["electrical", "thermal", "mechanical", "footprint"];

fn evidence<'a>(d: &'a ComponentDefinition, domain: &str) -> Option<&'a ModelEvidence> {
    let q = d.qualification.as_ref()?;
    match domain {
        "electrical" => q.electrical.as_ref(),
        "thermal" => q.thermal.as_ref(),
        "mechanical" => q.mechanical.as_ref(),
        "footprint" => q.footprint.as_ref(),
        _ => None,
    }
}

// Increment the relevant engine revision when its physical equations change.
pub fn model_revision(d: &ComponentDefinition, domain: &str) -> String {
    use serde_json::json;
    let model = match domain {
        "footprint" => json!([d.package_name, d.width, d.depth, d.pins]),
        "thermal" => json!([d.kind, d.thermal, d.parameters]),
        "mechanical" => json!([d.kind, d.width, d.depth, d.height, d.parameters]),
        _ => json!([d.kind, d.electrical_model, d.pins, d.parameters]),
    };
    let revision = if d.package.is_some() { 2 } else { 1 };
    let model = if matches!(domain, "footprint" | "mechanical") && d.package.is_some() {
        json!([model, d.package])
    } else {
        model
    };
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(revision, domain, &d.id, model)).unwrap())
    )
}

fn range_valid(r: &ParameterRange) -> bool {
    r.minimum.is_finite() && r.maximum.is_finite() && r.minimum <= r.maximum
}

pub fn valid_source(e: &ModelEvidence) -> bool {
    let text = |s: &str| !s.trim().is_empty() && s.len() <= 512;
    e.level != EvidenceLevel::Estimated
        && text(&e.reference)
        && text(&e.conditions)
        && text(&e.unit)
        && range_valid(&e.range)
        && e.model_revision.len() == 64
        && e.model_revision.bytes().all(|c| c.is_ascii_hexdigit())
        && e.maximum_error.is_none_or(|v| v.is_finite() && v >= 0.)
        && (e.level != EvidenceLevel::Measured || e.maximum_error.is_some())
}

pub fn machine_revision(p: &ProjectSnapshot) -> String {
    let mut boards = crate::assembly::designs(p);
    boards.sort_by(|a, b| a.id.cmp(&b.id));
    for b in &mut boards {
        b.name.clear();
        b.schematic.clear();
        for d in &mut b.definitions {
            d.qualification = None;
        }
    }
    let assembly = p
        .assembly
        .as_ref()
        .map(|a| (&a.plant, &a.parts, &a.mounts, &a.wires));
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(1, boards, assembly)).unwrap())
    )
}
pub fn validate(d: &ComponentDefinition) -> DomainResult<()> {
    if let Some(pack) = &d.package {
        if pack.family.is_empty()
            || pack.family.len() > 100
            || !(0.0..=300.).contains(&pack.standoff_mm)
            || pack
                .manufacturer_part
                .as_ref()
                .is_some_and(|p| p.len() > 200)
            || pack.data.len() > 100
            || pack.data.iter().any(|v| {
                v.quantity.trim().is_empty()
                    || v.quantity.len() > 200
                    || v.unit.len() > 60
                    || v.source.trim().is_empty()
                    || v.source.len() > 1024
                    || v.conditions.trim().is_empty()
                    || v.conditions.len() > 500
                    || !v.nominal.is_finite()
                    || v.minimum.is_some_and(|x| !x.is_finite() || x > v.nominal)
                    || v.maximum.is_some_and(|x| !x.is_finite() || x < v.nominal)
            })
        {
            return Err("Boîtier ou donnée physique de référence invalide".into());
        }
    }
    for domain in DOMAINS {
        let Some(e) = evidence(d, domain) else {
            continue;
        };
        if !valid_source(e)
            || e.parameters.iter().any(|(k, r)| {
                !range_valid(r)
                    || !d
                        .parameters
                        .iter()
                        .any(|s| s.key == *k && r.minimum >= s.min && r.maximum <= s.max)
            })
        {
            return Err(format!(
                "Qualification {domain} incomplète ou plage de paramètres invalide"
            ));
        }
        if domain == "thermal" && d.thermal.is_none() {
            return Err("Modèle thermique absent".into());
        }
        if domain == "footprint" && (d.pins.is_empty() || d.pins.iter().any(|p| p.pad.is_none())) {
            return Err("Une empreinte documentée demande les cotes de chaque pastille".into());
        }
    }
    Ok(())
}

pub fn for_project(p: &ProjectSnapshot) -> BTreeMap<String, BTreeMap<String, EvidenceStatus>> {
    let defs: BTreeMap<_, _> = p
        .definitions
        .iter()
        .map(|d| {
            let revisions: BTreeMap<_, _> = DOMAINS
                .into_iter()
                .filter(|k| evidence(d, k).is_some())
                .map(|k| (k, model_revision(d, k)))
                .collect();
            (&d.id, (d, revisions))
        })
        .collect();
    p.components
        .iter()
        .filter_map(|c| {
            let (d, revisions) = defs.get(&c.definition_id)?;
            let domains = DOMAINS
                .into_iter()
                .map(|k| {
                    let e = evidence(d, k);
                    let non_nominal = |e: &ModelEvidence| {
                        k != "footprint"
                            && d.parameters.iter().any(|s| {
                                !e.parameters.contains_key(&s.key)
                                    && c.values.get(&s.key).is_some_and(|v| *v != s.initial)
                            })
                    };
                    let outside_range = e.is_some_and(|e| {
                        revisions.get(k) != Some(&e.model_revision)
                            || non_nominal(e)
                            || e.parameters.iter().any(|(key, r)| {
                                c.values
                                    .get(key)
                                    .copied()
                                    .or_else(|| {
                                        d.parameters
                                            .iter()
                                            .find(|s| &s.key == key)
                                            .map(|s| s.initial)
                                    })
                                    .is_none_or(|v| v < r.minimum || v > r.maximum)
                            })
                    });
                    let level = e
                        .filter(|_| !outside_range)
                        .map_or(EvidenceLevel::Estimated, |e| e.level.clone());
                    (
                        k.into(),
                        EvidenceStatus {
                            level,
                            outside_range,
                        },
                    )
                })
                .collect();
            Some((c.id.clone(), domains))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn evidence_follows_model_and_parameters_across_revisions() {
        let catalog = crate::catalog::builtin_catalog();
        let mut p = crate::generator::demo(&catalog);
        let c = p
            .components
            .iter()
            .find(|c| {
                p.definitions
                    .iter()
                    .any(|d| d.id == c.definition_id && d.kind == "resistor")
            })
            .unwrap()
            .clone();
        assert_eq!(
            for_project(&p)[&c.id]["electrical"].level,
            EvidenceLevel::Estimated
        );
        let d = p
            .definitions
            .iter_mut()
            .find(|d| d.id == c.definition_id)
            .unwrap();
        let ranges = d
            .parameters
            .iter()
            .map(|s| {
                (
                    s.key.clone(),
                    ParameterRange {
                        minimum: s.min,
                        maximum: s.max,
                    },
                )
            })
            .collect();
        let key = d.parameters[0].key.clone();
        let v = c
            .values
            .get(&key)
            .copied()
            .unwrap_or(d.parameters[0].initial);
        let mut e = ModelEvidence {
            level: EvidenceLevel::Measured,
            reference: "Fixture de laboratoire".into(),
            model_revision: model_revision(d, "electrical"),
            conditions: "Banc de test".into(),
            unit: "V".into(),
            range: ParameterRange {
                minimum: 0.,
                maximum: 5.,
            },
            parameters: ranges,
            maximum_error: Some(0.01),
        };
        e.parameters.insert(
            key.clone(),
            ParameterRange {
                minimum: v,
                maximum: v,
            },
        );
        d.qualification = Some(ComponentEvidence {
            electrical: Some(e),
            thermal: None,
            mechanical: None,
            footprint: None,
        });
        validate(d).unwrap();
        p.revision += 1;
        p.name.push('x');
        assert_eq!(
            for_project(&p)[&c.id]["electrical"].level,
            EvidenceLevel::Measured
        );
        p.components
            .iter_mut()
            .find(|x| x.id == c.id)
            .unwrap()
            .values
            .insert(key.clone(), v + 1.);
        assert!(for_project(&p)[&c.id]["electrical"].outside_range);
        p.components
            .iter_mut()
            .find(|x| x.id == c.id)
            .unwrap()
            .values
            .insert(key, v);
        let d = p
            .definitions
            .iter_mut()
            .find(|d| d.id == c.definition_id)
            .unwrap();
        d.electrical_model.push('x');
        assert!(for_project(&p)[&c.id]["electrical"].outside_range);
        let d = p
            .definitions
            .iter_mut()
            .find(|d| d.id == c.definition_id)
            .unwrap();
        let e = d
            .qualification
            .as_mut()
            .unwrap()
            .electrical
            .as_mut()
            .unwrap();
        e.maximum_error = None;
        assert!(validate(d).is_err());
        d.qualification
            .as_mut()
            .unwrap()
            .electrical
            .as_mut()
            .unwrap()
            .level = EvidenceLevel::Datasheet;
        assert!(validate(d).is_ok());
    }
}
