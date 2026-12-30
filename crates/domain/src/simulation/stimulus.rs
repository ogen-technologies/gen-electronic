use crate::{catalog::definition, *};
impl Default for SimulationRecipe {
    fn default() -> Self {
        Self {
            stimuli: vec![],
            physics: Default::default(),
            firmware: None,
            probes: vec![],
            speed: 1.,
        }
    }
}
impl SimulationStimulus {
    pub fn time(&self) -> f64 {
        match self {
            Self::MoveObject { time, .. }
            | Self::Environment { time, .. }
            | Self::Bench { time, .. }
            | Self::Parameter { time, .. }
            | Self::Ambient { time, .. }
            | Self::Fault { time, .. }
            | Self::Source { time, .. } => *time,
        }
    }
}
pub fn validate_recipe(p: &ProjectSnapshot, r: &SimulationRecipe) -> DomainResult<()> {
    if r.stimuli.len() > 2048
        || r.probes.len() > 8
        || r.physics.len() > 250
        || !r.speed.is_finite()
        || !(0.01..=100.).contains(&r.speed)
    {
        return Err("Recette de simulation hors limites".into());
    }
    for input in &r.stimuli {
        validate_stimulus(p, input)?;
    }
    for probe in &r.probes {
        crate::probes::validate(p, probe)?;
    }
    if let Some(binding) = &r.firmware {
        let c = p
            .components
            .iter()
            .find(|c| c.id == binding.component_id)
            .ok_or("ESP32 de la recette absent")?;
        if definition(p, &c.definition_id)?.kind != "mcu"
            || !["bench", "program"].contains(&binding.mode.as_str())
            || binding.target != "esp32"
        {
            return Err("Liaison firmware ESP32 invalide".into());
        }
    }
    for (id, profile) in &r.physics {
        if !p.components.iter().any(|c| c.id == *id)
            || profile.source.len() > 2000
            || !["functional-v1", "engineering-v2"].contains(&profile.model.as_str())
            || profile.parameters.len() > 24
        {
            return Err("Profil physique invalide".into());
        }
        for (key, value) in &profile.parameters {
            if ![
                "thermalResistance",
                "thermalCapacity",
                "currentLimit",
                "onResistanceTempco",
                "forwardVoltageTempco",
                "saturationCurrent",
                "ideality",
                "leakage",
                "gateCapacitance",
                "bodyDiodeVoltage",
            ]
            .contains(&key.as_str())
                || !value.is_finite()
                || value.abs() > 1e12
                || (!key.ends_with("Tempco") && *value <= 0.)
            {
                return Err(format!("Paramètre physique hors limites : {key}"));
            }
        }
        for (key, value) in &profile.parameters {
            let (min, max) = match key.as_str() {
                "thermalResistance" => (1e-4, 1e6),
                "thermalCapacity" => (1e-9, 1e6),
                "currentLimit" => (1e-9, 10000.),
                "onResistanceTempco" | "forwardVoltageTempco" => (-0.05, 0.05),
                "saturationCurrent" => (1e-30, 1.),
                "ideality" => (1., 4.),
                "leakage" => (1e-15, 1.),
                "gateCapacitance" => (1e-15, 1e-3),
                "bodyDiodeVoltage" => (0.1, 10.),
                _ => (0., 0.),
            };
            if *value < min || *value > max {
                return Err(format!("Paramètre physique hors domaine : {key}"));
            }
        }
        if let Some(f) = &profile.failure {
            if !["open", "short"].contains(&f.mode.as_str())
                || !f.temperature.is_finite()
                || !(-40. ..=2000.).contains(&f.temperature)
                || !f.exposure.is_finite()
                || !(1e-6..=3600.).contains(&f.exposure)
                || f.source.trim().is_empty()
                || f.source.len() > 2000
            {
                return Err("Profil de dommage invalide".into());
            }
        }
    }
    Ok(())
}
pub fn validate_stimulus(p: &ProjectSnapshot, input: &SimulationStimulus) -> DomainResult<()> {
    if !input.time().is_finite() || !(0. ..=3600.).contains(&input.time()) {
        return Err("Instant de stimulation invalide".into());
    }
    let component = |id: &str| {
        p.components
            .iter()
            .find(|c| c.id == id)
            .ok_or_else(|| "Composant de stimulation absent".to_string())
    };
    match input {
        SimulationStimulus::MoveObject {
            object_id,
            position,
            ..
        } => {
            if !crate::world::valid_position(*position)
                || !p
                    .world
                    .as_ref()
                    .is_some_and(|w| w.objects.iter().any(|o| o.id == *object_id))
            {
                return Err("Déplacement d’objet physique invalide.".into());
            }
        }
        SimulationStimulus::Environment { environment, .. } => {
            crate::world::validate_environment(environment)?
        }
        SimulationStimulus::Bench {
            duty, frequency, ..
        } => {
            if !duty.is_finite()
                || !(0. ..=1.).contains(duty)
                || !frequency.is_finite()
                || !(0.1..=10000.).contains(frequency)
            {
                return Err("PWM du banc hors limites".into());
            }
            if p.simulation_recipe
                .as_ref()
                .and_then(|r| r.firmware.as_ref())
                .is_some_and(|f| f.mode == "program")
            {
                return Err(
                    "Le programme ESP32 pilote ses sorties ; le stimulus PWM du banc est désactivé"
                        .into(),
                );
            }
        }
        SimulationStimulus::Parameter {
            component_id,
            key,
            value,
            ..
        } => {
            let c = component(component_id)?;
            let d = definition(p, &c.definition_id)?;
            let spec = d
                .parameters
                .iter()
                .find(|spec| spec.key == *key)
                .ok_or("Paramètre de stimulation inconnu")?;
            if !value.is_finite()
                || *value < spec.min
                || *value > spec.max
                || (key == "position" || key.starts_with("closed")) && value.fract() != 0.
            {
                return Err("Valeur de stimulation hors limites".into());
            }
        }
        SimulationStimulus::Ambient { value, .. } => {
            if !value.is_finite() || !(-40. ..=125.).contains(value) {
                return Err("Température ambiante hors limites".into());
            }
        }
        SimulationStimulus::Fault {
            component_id, kind, ..
        } => {
            let c = component(component_id)?;
            let d = definition(p, &c.definition_id)?;
            if ["connector", "mcu"].contains(&d.kind.as_str()) || d.electrical_model == "geometry" {
                return Err("Ce composant ne possède pas de modèle de défaut de branche".into());
            }
            if !["short", "open", "reverse", "stall"].contains(&kind.as_str())
                || kind == "reverse"
                    && !["source", "source_ac", "battery"].contains(&d.kind.as_str())
                || kind == "stall" && d.kind != "motor"
            {
                return Err("Défaut incompatible avec le composant".into());
            }
        }
        SimulationStimulus::Source {
            component_id,
            waveform: w,
            ..
        } => {
            let c = component(component_id)?;
            let d = definition(p, &c.definition_id)?;
            if !["source", "source_ac", "current_source"].contains(&d.kind.as_str()) {
                return Err("La forme d’onde nécessite une source".into());
            }
            validate_wave(w)?;
        }
    }
    Ok(())
}
fn validate_wave(w: &SourceWaveform) -> DomainResult<()> {
    let finite = |v: f64| v.is_finite() && v.abs() <= 10000.;
    let valid = match w {
        SourceWaveform::Constant { value } => finite(*value),
        SourceWaveform::Sine {
            offset,
            amplitude,
            frequency,
            phase,
        } => {
            finite(*offset)
                && finite(*amplitude)
                && *amplitude >= 0.
                && frequency.is_finite()
                && (0.001..=100000.).contains(frequency)
                && phase.is_finite()
                && phase.abs() <= 360.
        }
        SourceWaveform::Pulse {
            low,
            high,
            frequency,
            duty,
            rise,
            fall,
            delay,
        } => {
            finite(*low)
                && finite(*high)
                && frequency.is_finite()
                && (0.001..=100000.).contains(frequency)
                && duty.is_finite()
                && (0. ..=1.).contains(duty)
                && rise.is_finite()
                && fall.is_finite()
                && *rise >= 0.
                && *fall >= 0.
                && *rise <= duty / frequency
                && *fall <= (1. - duty) / frequency
                && delay.is_finite()
                && (0. ..=3600.).contains(delay)
        }
        SourceWaveform::Piecewise { points } => {
            !points.is_empty()
                && points.len() <= 1024
                && points.iter().all(|p| {
                    p.time.is_finite() && (0. ..=3600.).contains(&p.time) && finite(p.value)
                })
                && points.windows(2).all(|p| p[0].time < p[1].time)
        }
    };
    if valid {
        Ok(())
    } else {
        Err("Forme d’onde invalide".into())
    }
}
// Steps stop on waveform edges. Choose the active segment from the interior
// of the step, then evaluate its ramp at the endpoint. A zero-duration solve
// uses the right limit with the same tolerance as the edge scheduler.
fn pulse_phase(t: f64, dt: f64, frequency: f64, duty: f64) -> Option<(bool, f64)> {
    let interior = if dt > 0. { t - dt * 0.5 } else { t + 1e-12 };
    if interior < 0. {
        return None;
    }
    let period = 1. / frequency;
    let start = (interior / period).floor() * period;
    let high = interior < start + duty * period;
    Some((high, (t - start).clamp(0., period)))
}
pub(super) fn pwm_on(s: &SimulationSettings, time: f64, dt: f64) -> bool {
    s.duty >= 1.
        || s.duty > 0. && pulse_phase(time, dt, s.frequency, s.duty).is_some_and(|(high, _)| high)
}
pub(super) fn waveform(w: &SourceWaveform, t: f64, dt: f64) -> f64 {
    match w {
        SourceWaveform::Constant { value } => *value,
        SourceWaveform::Sine {
            offset,
            amplitude,
            frequency,
            phase,
        } => {
            offset + amplitude * (std::f64::consts::TAU * frequency * t + phase.to_radians()).sin()
        }
        SourceWaveform::Pulse {
            low,
            high,
            frequency,
            duty,
            rise,
            fall,
            delay,
        } => {
            let Some((active, phase)) = pulse_phase(t - delay, dt, *frequency, *duty) else {
                return *low;
            };
            if *duty == 0. {
                return *low;
            }
            if *duty == 1. {
                return *high;
            }
            let on = duty / frequency;
            if active {
                if *rise > 0. && phase < *rise {
                    low + (high - low) * phase / rise
                } else {
                    *high
                }
            } else if *fall > 0. && phase < on + fall {
                high + (low - high) * (phase - on).max(0.) / fall
            } else {
                *low
            }
        }
        SourceWaveform::Piecewise { points } => {
            if t <= points[0].time {
                return points[0].value;
            }
            for pair in points.windows(2) {
                if t <= pair[1].time {
                    return pair[0].value
                        + (pair[1].value - pair[0].value) * (t - pair[0].time)
                            / (pair[1].time - pair[0].time);
                }
            }
            points.last().unwrap().value
        }
    }
}
pub fn next_edge(w: &SourceWaveform, t: f64) -> f64 {
    match w {
        SourceWaveform::Pulse {
            frequency,
            duty,
            rise,
            fall,
            delay,
            ..
        } => {
            if *duty == 0. {
                return f64::INFINITY;
            }
            if t + 1e-12 < *delay {
                return *delay;
            }
            if *duty == 1. {
                return f64::INFINITY;
            }
            let period = 1. / frequency;
            let cycle = ((t + 1e-12 - delay) / period).floor().max(0.);
            [0., *rise, duty / frequency, duty / frequency + fall, period]
                .into_iter()
                .map(|offset| delay + cycle * period + offset)
                .filter(|edge| *edge > t + 1e-12)
                .fold(delay + (cycle + 1.) * period, f64::min)
        }
        SourceWaveform::Piecewise { points } => points
            .iter()
            .find(|p| p.time > t + 1e-12)
            .map(|p| p.time)
            .unwrap_or(f64::INFINITY),
        SourceWaveform::Sine { frequency, .. } => t + 1. / frequency / 32.,
        _ => f64::INFINITY,
    }
}
