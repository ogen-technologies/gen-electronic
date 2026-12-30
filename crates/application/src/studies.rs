//! Read-only numerical experiments. Only a separately reviewed proposal can change a project.
use gen_domain::{
    catalog::*,
    commands::{apply_batch, validate_settings},
    probes, simulation, *,
};
use std::{
    collections::BTreeSet,
    sync::atomic::{AtomicBool, Ordering},
};

fn parameter<'a>(
    p: &'a ProjectSnapshot,
    id: &str,
    key: &str,
) -> DomainResult<(&'a ComponentInstance, &'a ParameterSpec)> {
    let c = p
        .components
        .iter()
        .find(|c| c.id == id)
        .ok_or("Composant de variation absent")?;
    let spec = definition(p, &c.definition_id)?
        .parameters
        .iter()
        .find(|s| s.key == key)
        .ok_or("Paramètre de variation absent")?;
    if ["polarity", "closed"].contains(&key) {
        return Err("Choisissez un paramètre numérique continu pour cette étude.".into());
    }
    Ok((c, spec))
}
fn in_range(value: f64, spec: &ParameterSpec) -> bool {
    value.is_finite() && value >= spec.min && value <= spec.max
}
fn validate(p: &ProjectSnapshot, r: &StudyRequest) -> DomainResult<String> {
    if r.expected_revision != p.revision {
        return Err("Le projet a changé. Actualisez l’étude.".into());
    }
    validate_settings(&r.settings)?;
    if r.settings.mode != "interactive" {
        return Err("Les études utilisent actuellement le moteur interactif.".into());
    }
    if !(2..=64).contains(&r.points)
        || !r.window_start.is_finite()
        || r.window_start < 0.
        || r.window_start > r.settings.duration
    {
        return Err(
            "Choisissez 2 à 64 variantes et une fenêtre dans la durée de simulation.".into(),
        );
    }
    if !["final", "minimum", "maximum", "mean", "rms"].contains(&r.metric.as_str()) {
        return Err("Indicateur de mesure inconnu".into());
    }
    if r.minimum.is_some_and(|n| !n.is_finite())
        || r.maximum.is_some_and(|n| !n.is_finite())
        || r.minimum.zip(r.maximum).is_some_and(|(a, b)| a > b)
    {
        return Err("Intervalle d’acceptation invalide".into());
    }
    match &r.plan {
        StudyPlan::Sweep {
            component_id,
            key,
            from,
            to,
            scale,
        } => {
            let (_, s) = parameter(p, component_id, key)?;
            if !in_range(*from, s)
                || !in_range(*to, s)
                || from >= to
                || !["linear", "log"].contains(&scale.as_str())
                || (scale == "log" && *from <= 0.)
            {
                return Err(format!(
                    "Balayage invalide : {key} doit rester entre {} et {} {}, avec début < fin ; l’échelle logarithmique exige des valeurs positives.",
                    s.min, s.max, s.unit
                ));
            }
        }
        StudyPlan::Tolerance { parameters, .. } => {
            if parameters.is_empty() || parameters.len() > 12 {
                return Err("Choisissez 1 à 12 paramètres de tolérance.".into());
            }
            let mut seen = BTreeSet::new();
            for parameter_range in parameters {
                let (c, s) = parameter(p, &parameter_range.component_id, &parameter_range.key)?;
                let nominal = value(c, &parameter_range.key, s.initial);
                let delta = nominal.abs() * parameter_range.percent / 100.;
                if !seen.insert((&parameter_range.component_id, &parameter_range.key))
                    || !parameter_range.percent.is_finite()
                    || !(0.0..=50.).contains(&parameter_range.percent)
                    || !in_range(nominal - delta, s)
                    || !in_range(nominal + delta, s)
                {
                    return Err(format!(
                        "Tolérance invalide pour {}.{} : valeur nominale ± dispersion doit rester dans [{}, {}] {}.",
                        c.reference, s.key, s.min, s.max, s.unit
                    ));
                }
            }
        }
    }
    Ok(probes::validate(p, &r.probe)?.into())
}
struct Random(u64);
impl Random {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^= z >> 31;
        (z >> 11) as f64 / 9_007_199_254_740_992.
    }
}
fn varied(p: &ProjectSnapshot, id: &str, key: &str, number: f64) -> DomainResult<StudyValue> {
    let (c, s) = parameter(p, id, key)?;
    Ok(StudyValue {
        component_id: id.into(),
        reference: c.reference.clone(),
        key: key.into(),
        unit: s.unit.clone(),
        value: number,
    })
}
fn quantile(sorted: &[f64], fraction: f64) -> f64 {
    let index = (sorted.len() - 1) as f64 * fraction;
    let lower = index.floor() as usize;
    let upper = (lower + 1).min(sorted.len() - 1);
    sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower as f64)
}
pub fn run(
    p: &ProjectSnapshot,
    request: StudyRequest,
    catalog: &[ComponentDefinition],
    cancel: &AtomicBool,
) -> DomainResult<StudyResult> {
    let unit = validate(p, &request)?;
    let mut budget = simulation::Budget::study();
    if let Some(dt) = request.settings.max_time_step {
        // Each accepted interval consists of two backward-Euler half steps.
        let minimum = ((request.settings.duration - 1e-12) / dt).ceil() as u64;
        budget.ensure_steps(
            minimum
                .saturating_mul(2)
                .saturating_mul(request.points as u64 + 1),
        )?;
    }
    let observation = simulation::observe(
        p,
        &request.settings,
        cancel,
        &request.probe,
        request.window_start,
        &mut budget,
    )
    .map_err(|e| format!("Étude impossible sur le circuit nominal : {e}"))?;
    let mut steps = observation.steps;
    let mut warnings = observation.warnings;
    let nominal = observation.statistics;
    let mut points = Vec::with_capacity(request.points as usize);
    let mut random = Random(match &request.plan {
        StudyPlan::Tolerance { seed, .. } => *seed as u64,
        _ => 0,
    });
    for index in 0..request.points {
        if cancel.load(Ordering::Relaxed) {
            return Err("Étude annulée.".into());
        }
        let values = match &request.plan {
            StudyPlan::Sweep {
                component_id,
                key,
                from,
                to,
                scale,
            } => {
                let fraction = index as f64 / (request.points - 1) as f64;
                let number = if index == 0 {
                    *from
                } else if index + 1 == request.points {
                    *to
                } else if scale == "log" {
                    (from.ln() + (to.ln() - from.ln()) * fraction).exp()
                } else {
                    from + (to - from) * fraction
                };
                vec![varied(p, component_id, key, number)?]
            }
            StudyPlan::Tolerance { parameters, .. } => parameters
                .iter()
                .map(|param| {
                    let (c, s) = parameter(p, &param.component_id, &param.key)?;
                    let base = value(c, &param.key, s.initial);
                    varied(
                        p,
                        &param.component_id,
                        &param.key,
                        base + base.abs() * param.percent / 100. * (2. * random.next() - 1.),
                    )
                })
                .collect::<DomainResult<Vec<_>>>()?,
        };
        let evaluation = (|| {
            let copy = apply_batch(
                p,
                &CommandBatch {
                    expected_revision: p.revision,
                    commands: values
                        .iter()
                        .map(|v| ProjectCommand::SetParameter {
                            id: v.component_id.clone(),
                            key: v.key.clone(),
                            value: v.value,
                        })
                        .collect(),
                },
                catalog,
            )?;
            simulation::observe(
                &copy,
                &request.settings,
                cancel,
                &request.probe,
                request.window_start,
                &mut budget,
            )
        })();
        match evaluation {
            Ok(observation) => {
                steps += observation.steps;
                let statistics = observation.statistics;
                let measured = probes::metric(&statistics, &request.metric)?;
                let accepted =
                    (request.minimum.is_some() || request.maximum.is_some()).then(|| {
                        request.minimum.is_none_or(|n| measured >= n)
                            && request.maximum.is_none_or(|n| measured <= n)
                    });
                points.push(StudyPoint {
                    index,
                    values,
                    statistics: Some(statistics),
                    measured: Some(measured),
                    accepted,
                    events: observation.events,
                    error: None,
                });
            }
            Err(e) => {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Étude annulée.".into());
                }
                if budget.exhausted() {
                    return Err(e);
                }
                points.push(StudyPoint {
                    index,
                    values,
                    statistics: None,
                    measured: None,
                    accepted: (request.minimum.is_some() || request.maximum.is_some())
                        .then_some(false),
                    events: 0,
                    error: Some(e),
                });
            }
        }
    }
    let mut measured: Vec<_> = points.iter().filter_map(|p| p.measured).collect();
    measured.sort_by(f64::total_cmp);
    let distribution = if measured.is_empty() {
        None
    } else {
        let mean = measured.iter().sum::<f64>() / measured.len() as f64;
        Some(StudyDistribution {
            minimum: measured[0],
            maximum: *measured.last().unwrap(),
            mean,
            standard_deviation: (measured.iter().map(|v| (v - mean).powi(2)).sum::<f64>()
                / measured.len() as f64)
                .sqrt(),
            p05: quantile(&measured, 0.05),
            median: quantile(&measured, 0.5),
            p95: quantile(&measured, 0.95),
            accepted: points.iter().filter(|p| p.accepted == Some(true)).count() as u32,
            failed: points.iter().filter(|p| p.error.is_some()).count() as u32,
        })
    };
    if matches!(request.plan, StudyPlan::Tolerance { .. }) {
        warnings.push("Échantillonnage uniforme indépendant, reproductible à document et graine identiques. Les percentiles et la proportion acceptée décrivent cet échantillon ; ils ne garantissent ni rendement industriel ni probabilité de sécurité.".into());
    }
    warnings.push("Mesure intégrée sur tous les pas du solveur ; la fenêtre choisie inclut les transitoires qu’elle recouvre. Les résultats dépendent du pas temporel et des modèles fonctionnels.".into());
    Ok(StudyResult {
        id: String::new(),
        project_id: p.id.clone(),
        project_name: p.name.clone(),
        revision: p.revision,
        request,
        unit,
        nominal,
        points,
        distribution,
        steps,
        warnings,
    })
}

pub fn proposal(
    p: &ProjectSnapshot,
    result: &StudyResult,
    index: u32,
) -> DomainResult<AssistantAnswer> {
    if p.revision != result.revision || p.id != result.project_id {
        return Err(
            "Le projet a changé depuis cette étude. Relancez-la avant de proposer ces valeurs."
                .into(),
        );
    }
    let point = result
        .points
        .iter()
        .find(|p| p.index == index)
        .ok_or("Variante absente")?;
    if point.error.is_some() || point.measured.is_none() {
        return Err("Une variante en échec ne peut pas être proposée.".into());
    }
    Ok(AssistantAnswer {
        summary: format!(
            "Valeurs de la variante {} de l’étude : mesure {} {}. Les paramètres sont proposés uniquement ; les réglages de l’expérience ne sont pas appliqués. Vérifiez le circuit dans ses conditions d’utilisation avant de choisir les composants physiques.",
            index + 1,
            point.measured.unwrap(),
            result.unit
        ),
        commands: point
            .values
            .iter()
            .map(|v| ProjectCommand::SetParameter {
                id: v.component_id.clone(),
                key: v.key.clone(),
                value: v.value,
            })
            .collect(),
    })
}
