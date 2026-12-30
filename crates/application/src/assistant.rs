//! All assistants (rules or local inference) submit exactly the same reviewed transaction.
use gen_domain::{catalog::*, checks, commands::apply_batch, simulation, *};
use std::sync::atomic::{AtomicBool, Ordering};

fn component_description(p: &ProjectSnapshot, c: &ComponentInstance) -> DomainResult<String> {
    let d = definition(p, &c.definition_id)?;
    let values = d
        .parameters
        .iter()
        .filter_map(|v| {
            c.values
                .get(&v.key)
                .map(|n| format!("{} : {} {}", v.label, n, v.unit))
        })
        .collect::<Vec<_>>()
        .join(", ");
    Ok(format!(
        "{} · {}{}",
        c.reference,
        d.name,
        if values.is_empty() {
            String::new()
        } else {
            format!(" ({values})")
        }
    ))
}

/// A short, bounded DC check is independent of every number authored in model prose.
/// Complex circuits and firmware keep their explicit laboratory workflow.
fn preview_dc(p: &ProjectSnapshot) -> Vec<Diagnostic> {
    if p.components.is_empty()
        || p.components.len() > 24
        || p.nets.is_empty()
        || !p.components.iter().all(|c| {
            definition(p, &c.definition_id)
                .is_ok_and(|d| ["source", "resistor", "led"].contains(&d.kind.as_str()))
        })
        || !p
            .components
            .iter()
            .any(|c| definition(p, &c.definition_id).is_ok_and(|d| d.kind == "source"))
    {
        return vec![];
    }
    let settings = SimulationSettings {
        duration: 0.02,
        mode: "interactive".into(),
        max_time_step: Some(0.001),
        ..p.simulation_settings.clone()
    };
    match simulation::simulate(p, &settings, &AtomicBool::new(false)) {
        Ok(run) => run
            .samples
            .last()
            .map(|sample| {
                p.components
                    .iter()
                    .filter_map(|c| {
                        sample.readings.get(&c.id).map(|r| Diagnostic {
                            code: "assistant.previewDc".into(),
                            severity: "info".into(),
                            component_id: Some(c.id.clone()),
                            title: format!("{} · essai numérique Rust à 20 ms", c.reference),
                            message: format!(
                                "U = {:.4} V · I = {:+.3} mA · P dissipée = {:.3} mW · état : {}",
                                r.voltage,
                                r.current * 1000.,
                                r.power * 1000.,
                                r.state
                            ),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default(),
        Err(error) => vec![Diagnostic {
            code: "assistant.previewDcUnavailable".into(),
            severity: "warning".into(),
            component_id: None,
            title: "Essai DC de l’aperçu indisponible".into(),
            message: format!(
                "{error}. Aucun résultat numérique n’est affirmé ; vérifiez le circuit au laboratoire."
            ),
        }],
    }
}

pub fn preview(
    p: &ProjectSnapshot,
    answer: AssistantAnswer,
    catalog: &[ComponentDefinition],
    provider: &str,
) -> DomainResult<ChangeProposal> {
    if answer.summary.trim().is_empty()
        || answer.summary.len() > 6000
        || answer.commands.is_empty()
        || answer.commands.len() > MAX_ASSISTANT_COMMANDS
    {
        return Err("Proposition hors budget de commandes ou de résumé.".into());
    }
    if answer
        .commands
        .iter()
        .any(|c| matches!(c,ProjectCommand::SetFirmware{source} if source.len()>16000))
    {
        return Err("Proposition de firmware limitée à 16 Ko.".into());
    }
    let batch = CommandBatch {
        expected_revision: p.revision,
        commands: answer.commands,
    };
    let after = apply_batch(p, &batch, catalog)?;
    let mut changes = vec![];
    if p.name != after.name {
        changes.push(format!("Projet : {} → {}", p.name, after.name));
    }
    for c in &p.components {
        match after.components.iter().find(|n| n.id == c.id) {
            None => changes.push(format!("Supprimer {}", c.reference)),
            Some(n) if c.definition_id != n.definition_id => changes.push(format!(
                "Remplacer {} · {} par {}",
                c.reference,
                definition(p, &c.definition_id)?.name,
                component_description(&after, n)?
            )),
            Some(n) => {
                for (key, value) in &n.values {
                    if c.values.get(key) != Some(value) {
                        changes.push(format!(
                            "{} · {} : {} → {}",
                            c.reference,
                            key,
                            c.values.get(key).unwrap_or(&0.),
                            value
                        ));
                    }
                }
                if c.position != n.position {
                    changes.push(format!(
                        "Déplacer {} : ({:.1}, {:.1}) → ({:.1}, {:.1}) mm",
                        c.reference, c.position.x, c.position.y, n.position.x, n.position.y
                    ));
                }
                if c.rotation != n.rotation {
                    changes.push(format!(
                        "Tourner {} : {}° → {}°",
                        c.reference, c.rotation, n.rotation
                    ));
                }
                if p.schematic.get(&c.id) != after.schematic.get(&c.id) {
                    changes.push(format!("Modifier le symbole {}", c.reference));
                }
            }
        }
    }
    for c in &after.components {
        if !p.components.iter().any(|old| old.id == c.id) {
            changes.push(format!("Ajouter {}", component_description(&after, c)?));
        }
    }
    if p.nets != after.nets {
        changes.push("Modifier les connexions logiques / noms de réseaux".into());
    }
    if p.board != after.board {
        changes.push(format!(
            "Carte : {} × {} mm",
            after.board.width, after.board.height
        ));
    }
    if p.traces != after.traces || p.vias != after.vias {
        changes.push(format!(
            "Cuivre : {} → {} pistes, {} → {} vias",
            p.traces.len(),
            after.traces.len(),
            p.vias.len(),
            after.vias.len()
        ));
    }
    if p.firmware != after.firmware {
        changes.push(format!(
            "Remplacer le firmware : {} → {} octets",
            p.firmware.source.len(),
            after.firmware.source.len()
        ));
    }
    if p.simulation_settings != after.simulation_settings {
        changes.push("Modifier les réglages du banc de simulation".into());
    }
    if p.world != after.world {
        changes.push("Modifier l’environnement physique et ses liaisons".into());
    }
    if p.simulation_recipe != after.simulation_recipe {
        changes.push("Réinitialiser la recette et les sondes pour la nouvelle carte".into());
    }
    if p.thermal_links != after.thermal_links {
        changes.push(format!(
            "Échanges thermiques : {} → {} liaisons",
            p.thermal_links.len(),
            after.thermal_links.len()
        ));
    }
    if p.assembly != after.assembly {
        for command in &batch.commands {
            match command {
                ProjectCommand::SetMachineDemand {
                    part_id,
                    time,
                    demand,
                } => changes.push(format!(
                    "Axe {part_id} à {time} s · consigne {:.1} %",
                    100. * demand
                )),
                ProjectCommand::SetMountProgram {
                    instance_id,
                    source,
                } => changes.push(format!(
                    "Programme de l’exemplaire {instance_id} · {} octets",
                    source.len()
                )),
                ProjectCommand::SetAssemblyPose {
                    id,
                    position,
                    rotation,
                } => changes.push(format!(
                    "Pose de {id} · ({}, {}, {}) mm · ({}, {}, {}) °",
                    position.x, position.y, position.z, rotation.x, rotation.y, rotation.z
                )),
                _ => {}
            }
        }
    }
    if changes.is_empty() {
        return Err("Cette proposition ne modifie pas le projet.".into());
    }
    let mut warnings=vec!["Les modifications restent une proposition. Vérifiez les valeurs et relancez les contrôles après application.".into()];
    if after.components.len() < p.components.len() {
        warnings.push("Cette proposition supprime des composants et leurs connexions.".into());
    }
    if after.traces.len() < p.traces.len() {
        warnings.push("Les déplacements invalident le cuivre des réseaux concernés ; un nouveau routage sera nécessaire.".into());
    }
    let mut diagnostics = checks::check(&after);
    if !diagnostics.iter().any(|d| d.severity == "error") {
        diagnostics.extend(preview_dc(&after));
    }
    Ok(ChangeProposal {
        id: String::new(),
        provider: provider.into(),
        title: answer
            .summary
            .lines()
            .next()
            .unwrap_or("Proposition")
            .chars()
            .take(120)
            .collect(),
        explanation: answer.summary,
        batch,
        changes,
        diagnostics,
        warnings,
    })
}

pub fn analyze(
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
    cancel: &AtomicBool,
) -> DomainResult<DesignReview> {
    let mut diagnostics = checks::check(p);
    let mut proposals = vec![];
    let mut settings = p.simulation_settings.clone();
    settings.mode = "interactive".into();
    let run = simulation::simulate(p, &settings, cancel);
    let mut warnings=vec!["Dimensionnement indicatif sur les modèles du projet ; un changement de calibre nécessite le choix d’une référence physique correspondante.".into()];
    match run {
        Ok(run) => {
            warnings.extend(run.warnings);
            for c in &p.components {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Analyse annulée.".into());
                }
                let d = definition(p, &c.definition_id)?;
                let readings: Vec<_> = run
                    .samples
                    .iter()
                    .filter_map(|s| s.readings.get(&c.id))
                    .collect();
                if readings.is_empty() {
                    continue;
                }
                let max_voltage = readings.iter().map(|r| r.voltage.abs()).fold(0., f64::max);
                let max_temp = readings
                    .iter()
                    .map(|r| r.temperature)
                    .fold(settings.ambient, f64::max);
                let energy = run
                    .samples
                    .windows(2)
                    .map(|pair| {
                        let a = pair[0].readings.get(&c.id).map(|r| r.power).unwrap_or(0.);
                        let b = pair[1].readings.get(&c.id).map(|r| r.power).unwrap_or(0.);
                        (a + b) * 0.5 * (pair[1].time - pair[0].time)
                    })
                    .sum::<f64>();
                let avg_power = energy / run.duration;
                for (key, required, standards) in [
                    (
                        "ratedPower",
                        avg_power * 1.5,
                        vec![
                            0.125, 0.25, 0.5, 1., 2., 3., 5., 10., 25., 50., 100., 200., 500.,
                        ],
                    ),
                    (
                        "voltageRating",
                        max_voltage * if d.kind == "capacitor" { 1.25 } else { 1. },
                        vec![
                            6.3, 10., 16., 25., 35., 50., 63., 100., 160., 250., 400., 630., 1000.,
                        ],
                    ),
                ] {
                    if let (Some(current), Some(spec)) = (
                        c.values.get(key),
                        d.parameters.iter().find(|s| s.key == key),
                    ) {
                        if *current + 1e-9 < required {
                            diagnostics.push(Diagnostic{code:format!("rating.{key}"),severity:"warning".into(),title:"Marge de dimensionnement insuffisante".into(),message:format!("{} : {} ; besoin estimé avec marge {:.3} {} (moyenne thermique pour la puissance).",c.reference,spec.label,required,spec.unit),component_id:Some(c.id.clone())});
                            if let Some(target) = standards
                                .into_iter()
                                .find(|v| *v >= required && *v >= spec.min && *v <= spec.max)
                            {
                                proposals.push(preview(p,AssistantAnswer{summary:format!("{} : augmenter {} à {} {}\nValeur issue du calcul du circuit, avec une marge indicative. Cela modifie le calibre déclaré et suppose de choisir une pièce adaptée.",c.reference,spec.label,target,spec.unit),commands:vec![ProjectCommand::SetParameter{id:c.id.clone(),key:key.into(),value:target}]},catalog,"rules")?);
                            }
                        }
                    }
                }
                if d.thermal
                    .as_ref()
                    .is_some_and(|t| max_temp > t.max_temperature)
                {
                    diagnostics.push(Diagnostic{code:"rating.thermal".into(),severity:"error".into(),title:"Température limite dépassée".into(),message:format!("{} atteint {:.1} °C sur la durée du calcul ; revoir la dissipation et le refroidissement.",c.reference,max_temp),component_id:Some(c.id.clone())});
                }
            }
        }
        Err(e) => {
            if cancel.load(Ordering::Relaxed) {
                return Err(e);
            }
            warnings.push(format!("Analyse électrique non disponible : {e}"));
        }
    }
    let count = diagnostics
        .iter()
        .filter(|d| d.severity == "error" || d.severity == "warning")
        .count();
    Ok(DesignReview {
        revision: p.revision,
        summary: format!(
            "{count} point(s) à examiner · {} proposition(s) de dimensionnement",
            proposals.len()
        ),
        diagnostics,
        proposals,
        warnings,
    })
}
