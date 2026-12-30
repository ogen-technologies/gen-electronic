//! Small, explicit engineering tools compile into the same reviewed domain commands.
use gen_domain::DomainResult;
use serde::Deserialize;
use serde_json::{Value, json};

pub(crate) fn operating_parameters(kind: &str) -> &'static [&'static str] {
    match kind {
        "source" => &["voltage"],
        "source_ac" => &["voltage", "frequency"],
        "resistor" => &["resistance"],
        "capacitor" => &["capacitance"],
        "led" => &["forwardVoltage"],
        _ => &[],
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ResistanceForCurrent {
    pub voltage_across_volts: f64,
    pub current_amps: f64,
}
impl ResistanceForCurrent {
    pub fn schema() -> Value {
        json!({"type":"object","additionalProperties":false,"properties":{"voltageAcrossVolts":{"type":"number","exclusiveMinimum":0,"maximum":1000},"currentAmps":{"type":"number","exclusiveMinimum":0,"maximum":1000}},"required":["voltageAcrossVolts","currentAmps"]})
    }
    pub fn resistance(&self) -> DomainResult<f64> {
        if !self.voltage_across_volts.is_finite()
            || !self.current_amps.is_finite()
            || self.voltage_across_volts <= 0.
            || self.voltage_across_volts > 1000.
            || self.current_amps <= 0.
            || self.current_amps > 1000.
        {
            return Err("Le calcul R=U/I attend une tension et un courant strictement positifs, en volts et ampères, chacun ≤1000".into());
        }
        let r = self.voltage_across_volts / self.current_amps;
        if !r.is_finite() {
            return Err("Résistance calculée hors capacité".into());
        }
        Ok(r)
    }
}
