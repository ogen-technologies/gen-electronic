//! Model feedback reports newly introduced faults without blocking an existing document's repairs.
use gen_domain::checks::shorted_sources;
use gen_domain::{commands::apply_batch, *};
use std::collections::BTreeSet;
pub fn validate(
    p: &ProjectSnapshot,
    answer: &AssistantAnswer,
    catalog: &[ComponentDefinition],
) -> DomainResult<()> {
    let preview =
        gen_application::assistant::preview(p, answer.clone(), catalog, "validation du modèle")?;
    let baseline: BTreeSet<_> = gen_domain::checks::check(p)
        .into_iter()
        .filter(|d| d.severity == "error")
        .map(|d| format!("{}:{:?}:{}", d.code, d.component_id, d.message))
        .collect();
    let mut faults: Vec<_> = preview
        .diagnostics
        .iter()
        .filter(|d| {
            d.severity == "error"
                && !baseline.contains(&format!("{}:{:?}:{}", d.code, d.component_id, d.message))
        })
        .map(|d| format!("{} : {}", d.title, d.message))
        .take(4)
        .collect();
    let after = apply_batch(p, &preview.batch, catalog)?;
    let old_shorts = shorted_sources(p);
    for id in shorted_sources(&after).difference(&old_shorts).take(2) {
        faults.push(format!("Les deux bornes de la source {id} sont fusionnées dans le même réseau : retirez la connexion qui court-circuite les rails. Deux résistances parallèles ont chacune une borne sur chaque rail ; aucune liaison supplémentaire entre rails."));
    }
    faults.extend(
        direct_led_faults(&after)
            .difference(&direct_led_faults(p))
            .cloned()
            .take(2),
    );
    let ground = |p: &ProjectSnapshot| {
        p.nets
            .iter()
            .any(|n| n.id == "ground" || ["GND", "0"].contains(&n.name.to_uppercase().as_str()))
    };
    if ground(p)
        && !ground(&after)
        && !after.nets.is_empty()
        && answer
            .commands
            .iter()
            .any(|c| matches!(c, ProjectCommand::ConnectPins { .. }))
    {
        faults.push("Le retour GND existant a disparu. Ajoutez et câblez les nouvelles pièces avant de supprimer l’ancienne afin de conserver les réseaux existants.".into());
    }
    if faults.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "L’aperçu introduit des défauts : {}. Si les positions ne sont pas imposées, omettez x/y des addComponent pour laisser Rust implanter les pièces.",
            faults.join(" ; ")
        ))
    }
}

/// The same direct-source LED protection applies to both new boards and edits.
pub(crate) fn direct_led_faults(candidate: &ProjectSnapshot) -> BTreeSet<String> {
    let mut faults = BTreeSet::new();
    let terminals = |c: &ComponentInstance| -> Option<[&str; 2]> {
        let d = candidate
            .definitions
            .iter()
            .find(|d| d.id == c.definition_id)?;
        if d.pins.len() != 2 {
            return None;
        }
        let net = |pin: &str| {
            candidate
                .nets
                .iter()
                .find(|n| {
                    n.nodes
                        .iter()
                        .any(|r| r.component_id == c.id && r.pin_id == pin)
                })
                .map(|n| n.id.as_str())
        };
        Some([net(&d.pins[0].id)?, net(&d.pins[1].id)?])
    };
    for led in candidate.components.iter().filter(|c| {
        candidate
            .definitions
            .iter()
            .any(|d| d.id == c.definition_id && d.kind == "led")
    }) {
        let Some(ln) = terminals(led) else {
            continue;
        };
        for source in candidate.components.iter().filter(|c| {
            candidate
                .definitions
                .iter()
                .any(|d| d.id == c.definition_id && d.kind == "source")
        }) {
            let Some(sn) = terminals(source) else {
                continue;
            };
            let voltage = source.values.get("voltage").copied().unwrap_or(0.);
            let applied = if ln == sn {
                voltage
            } else if ln == [sn[1], sn[0]] {
                -voltage
            } else {
                continue;
            };
            if applied > led.values.get("forwardVoltage").copied().unwrap_or(0.) {
                faults.insert(format!(
                    "{} est directement aux bornes de la source, sans limitation du courant. Reliez source+ → résistance → anode LED, puis cathode → GND ; la résistance doit partager un seul réseau avec la LED",
                    led.reference
                ));
            }
        }
    }
    faults
}
