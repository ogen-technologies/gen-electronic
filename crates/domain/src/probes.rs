//! Measurements use every solver step, independently of display decimation.
use crate::{catalog::definition, *};

pub fn validate(p: &ProjectSnapshot, probe: &Probe) -> DomainResult<&'static str> {
    match probe {
        Probe::Voltage { positive, negative } => {
            if positive == negative
                || [positive, negative]
                    .iter()
                    .any(|id| !p.nets.iter().any(|n| &n.id == *id))
            {
                return Err(
                    "Choisissez deux réseaux distincts existants pour la sonde différentielle."
                        .into(),
                );
            }
            Ok("V")
        }
        Probe::Component {
            component_id,
            quantity,
        } => {
            let c = p
                .components
                .iter()
                .find(|c| &c.id == component_id)
                .ok_or("Composant de sonde absent")?;
            let d = definition(p, &c.definition_id)?;
            if ["connector", "mcu"].contains(&d.kind.as_str()) {
                return Err("Ce composant ne fournit pas de mesure de branche.".into());
            }
            match quantity.as_str() {
                "current" => Ok("A"),
                "voltage" => Ok("V"),
                "power" => Ok("W"),
                "temperature" if d.thermal.is_some() => Ok("°C"),
                "angularVelocity" if d.kind == "motor" => Ok("rad/s"),
                "stateOfCharge" if d.kind == "battery" => Ok("%"),
                _ => Err("Grandeur absente du modèle de ce composant.".into()),
            }
        }
    }
}
pub fn reading_value(reading: &ComponentReading, quantity: &str) -> DomainResult<f64> {
    match quantity {
        "current" => Ok(reading.current),
        "voltage" => Ok(reading.voltage),
        "power" => Ok(reading.power),
        "stateOfCharge" => reading
            .state_of_charge
            .map(|v| v * 100.)
            .ok_or("État de charge absent".into()),
        "temperature" if reading.state != "electrical-only" => Ok(reading.temperature),
        "angularVelocity" => reading
            .angular_velocity
            .ok_or("Vitesse de rotation absente".into()),
        _ => Err("Mesure indisponible".into()),
    }
}
pub fn metric(statistics: &ProbeStatistics, metric: &str) -> DomainResult<f64> {
    match metric {
        "final" => Ok(statistics.final_value),
        "minimum" => Ok(statistics.minimum),
        "maximum" => Ok(statistics.maximum),
        "mean" => Ok(statistics.mean),
        "rms" => Ok(statistics.rms),
        _ => Err("Indicateur de mesure inconnu".into()),
    }
}

pub struct Accumulator {
    start: f64,
    previous: Option<(f64, f64)>,
    result: Option<ProbeStatistics>,
    integral: f64,
    square_integral: f64,
}
impl Accumulator {
    pub fn new(start: f64) -> DomainResult<Self> {
        if !start.is_finite() || start < 0. {
            return Err("Début de fenêtre de mesure invalide".into());
        }
        Ok(Self {
            start,
            previous: None,
            result: None,
            integral: 0.,
            square_integral: 0.,
        })
    }
    pub fn push(&mut self, time: f64, value: f64) -> DomainResult<()> {
        self.push_limits(time, value, value)
    }
    /// Integrate to the left limit at a discontinuity. The right limit starts
    /// the following interval without introducing a fictitious voltage ramp.
    pub(crate) fn push_limits(&mut self, time: f64, left: f64, value: f64) -> DomainResult<()> {
        if !time.is_finite()
            || !left.is_finite()
            || !value.is_finite()
            || time < 0.
            || self.previous.is_some_and(|(t, _)| time <= t)
        {
            return Err("Mesure non finie ou temps non croissant".into());
        }
        if time >= self.start {
            let left = if time == self.start { value } else { left };
            let (t0, v0) = match self.previous {
                _ if time == self.start => (time, value),
                Some((t, v)) if t < self.start => {
                    (self.start, v + (left - v) * (self.start - t) / (time - t))
                }
                Some(point) => point,
                None => (time, value),
            };
            let result = self.result.get_or_insert(ProbeStatistics {
                minimum: v0,
                maximum: v0,
                final_value: v0,
                mean: v0,
                rms: v0.abs(),
                peak_time: t0,
                start_time: t0,
                end_time: t0,
                samples: 0,
            });
            let dt = time - t0;
            self.integral += dt * (v0 + left) * 0.5;
            self.square_integral += dt * (v0 * v0 + v0 * left + left * left) / 3.;
            result.minimum = result.minimum.min(left).min(value);
            if left.max(value) > result.maximum {
                result.maximum = left.max(value);
                result.peak_time = time;
            }
            result.final_value = value;
            result.end_time = time;
            result.samples += 1;
        }
        self.previous = Some((time, value));
        Ok(())
    }
    pub fn finish(mut self) -> DomainResult<ProbeStatistics> {
        let mut result = self
            .result
            .take()
            .ok_or("Aucun échantillon dans la fenêtre de mesure")?;
        let duration = result.end_time - result.start_time;
        if duration > 0. {
            result.mean = self.integral / duration;
            result.rms = (self.square_integral / duration).max(0.).sqrt();
        }
        if [
            result.mean,
            result.rms,
            result.minimum,
            result.maximum,
            result.final_value,
        ]
        .iter()
        .any(|v| !v.is_finite())
        {
            return Err("Les statistiques de la sonde dépassent les limites numériques.".into());
        }
        Ok(result)
    }
}
