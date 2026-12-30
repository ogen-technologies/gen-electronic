//! Explicit generic engineering profiles. These are hypotheses, not manufacturer qualification.
use crate::*;
use std::collections::BTreeMap;
// Effective source impedance of the existing virtual 3V3 and PWM bench.
// This is a solver model parameter, not a rating for a physical GPIO.
pub(crate) const BENCH_OUTPUT_OHM: f64 = 0.01;

pub(crate) fn resistor_ohms(nominal: f64, ppm_per_kelvin: f64, celsius: f64) -> f64 {
    nominal * (1. + ppm_per_kelvin * 1e-6 * (celsius - 25.)).max(0.01)
}

pub fn recipe(p: &ProjectSnapshot) -> SimulationRecipe {
    let mut recipe = SimulationRecipe::default();
    for c in &p.components {
        let Ok(d) = crate::catalog::definition(p, &c.definition_id) else {
            continue;
        };
        let mut profile = PhysicsProfile {
            model: "engineering-v2".into(),
            source: "Modèle générique Gen Electronic, paramètres de la définition embarquée".into(),
            estimated: true,
            parameters: BTreeMap::new(),
            failure: None,
        };
        if let Some(thermal) = &d.thermal {
            if d.package.is_none()
                && ["resistor", "capacitor", "led", "mosfet"].contains(&d.kind.as_str())
            {
                profile.failure=Some(FailureProfile{mode:if["capacitor","mosfet"].contains(&d.kind.as_str()){"short"}else{"open"}.into(),temperature:thermal.max_temperature+75.,exposure:2.,source:"Hypothèse pédagogique : limite déclarée + 75 °C pendant 2 s ; à remplacer par un profil documenté".into()});
            }
        }
        if [
            "resistor",
            "capacitor",
            "led",
            "mosfet",
            "diode",
            "zener",
            "source",
            "source_ac",
            "fuse",
            "thermistor",
            "ptc",
            "motor",
        ]
        .contains(&d.kind.as_str())
        {
            recipe.physics.insert(c.id.clone(), profile);
        }
    }
    if let Some(mcu) = p.components.iter().find(|c| {
        crate::catalog::definition(p, &c.definition_id)
            .is_ok_and(|d| d.kind == "mcu" && d.id.starts_with("esp32-devkit"))
    }) {
        recipe.firmware = Some(FirmwareBinding {
            component_id: mcu.id.clone(),
            mode: "bench".into(),
            target: "esp32".into(),
        });
    }
    if let Some(load) = p.components.iter().find(|c| c.id == "load").or_else(|| {
        p.components.iter().find(|c| {
            crate::catalog::definition(p, &c.definition_id).is_ok_and(|d| d.kind == "resistor")
        })
    }) {
        recipe.probes.push(Probe::Component {
            component_id: load.id.clone(),
            quantity: "current".into(),
        });
        if crate::catalog::definition(p, &load.definition_id).is_ok_and(|d| d.thermal.is_some()) {
            recipe.probes.push(Probe::Component {
                component_id: load.id.clone(),
                quantity: "temperature".into(),
            });
        }
    }
    recipe
}
/// BVD resonance for a crystal specified either in series or across a stated load.
pub(crate) fn crystal_series_hz(c: &crate::ComponentInstance, temperature: f64) -> f64 {
    use crate::catalog::value;
    let rated = value(c, "frequency", 32768.)
        * (1. + value(c, "frequencyCurvature", 0.) * 1e-6 * (temperature - 25.).powi(2));
    let Some(&load) = c.values.get("specifiedLoadCapacitance") else {
        return rated;
    };
    let motion = value(c, "motionalCapacitance", 3e-15);
    let shunt = value(c, "parallelCapacitance", 1e-12);
    rated / (1. + motion / (shunt + load)).sqrt()
}

pub(crate) struct ZenerCurve {
    pub voltage: f64,
    pub current: f64,
    pub resistance: f64,
    pub exponent: f64,
}
impl ZenerCurve {
    pub fn from_component(c: &crate::ComponentInstance, temperature: f64) -> Option<Self> {
        use crate::catalog::value;
        let &current = c.values.get("breakdownTestCurrent")?;
        let voltage = value(c, "breakdownVoltage", 5.1)
            * (1. + value(c, "breakdownTempco", 0.) * 0.01 * (temperature - 25.)).max(0.01);
        let resistance = value(c, "dynamicResistance", 5.);
        let exponent = (voltage / (current * resistance)).max(1.);
        Some(Self {
            voltage,
            current,
            resistance,
            exponent,
        })
    }
    /// Reverse current magnitude and its positive differential conductance.
    pub fn reverse(&self, reverse_voltage: f64) -> (f64, f64) {
        if reverse_voltage >= self.voltage {
            return (
                self.current + (reverse_voltage - self.voltage) / self.resistance,
                1. / self.resistance,
            );
        }
        let ratio = reverse_voltage / self.voltage;
        let slope = self.current * self.exponent / self.voltage * ratio.powf(self.exponent - 1.);
        (self.current * ratio.powf(self.exponent), slope)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn instance(d: &ComponentDefinition) -> ComponentInstance {
        ComponentInstance {
            placement_locked: None,
            id: d.id.clone(),
            definition_id: d.id.clone(),
            reference: "X1".into(),
            position: Point::default(),
            rotation: 0.,
            values: d
                .parameters
                .iter()
                .map(|p| (p.key.clone(), p.initial))
                .collect(),
        }
    }
    #[test]
    fn quartz_load_and_temperature_follow_the_datasheet_without_changing_old_series_models() {
        let catalog = crate::catalog::builtin_catalog();
        let basic = instance(catalog.iter().find(|d| d.id == "crystal").unwrap());
        assert_eq!(crystal_series_hz(&basic, 25.), 16e6);
        let mut watch = instance(catalog.iter().find(|d| d.id == "crystal-32768hz").unwrap());
        let loading = (1. + 3.5e-15_f64 / (1.6e-12 + 12.5e-12)).sqrt();
        assert!((crystal_series_hz(&watch, 25.) * loading - 32768.).abs() < 1e-7);
        assert!(
            (crystal_series_hz(&watch, 5.) / crystal_series_hz(&watch, 25.) - (1. - 14e-6)).abs()
                < 1e-10
        );
        watch.values.remove("frequencyCurvature");
        watch.values.remove("specifiedLoadCapacitance");
        assert_eq!(crystal_series_hz(&watch, 55.), 32768.);
    }
    #[test]
    fn zener_branches_join_at_the_specified_current_and_slope_for_every_voltage() {
        let catalog = crate::catalog::builtin_catalog();
        let mut count = 0;
        for d in catalog.iter().filter(|d| d.kind == "zener") {
            let c = instance(d);
            let model = ZenerCurve::from_component(&c, 25.).unwrap();
            let vz = c.values["breakdownVoltage"];
            let (amps, slope) = model.reverse(vz);
            assert!((amps - 0.005).abs() < 1e-12);
            assert!((slope * c.values["dynamicResistance"] - 1.).abs() < 1e-9);
            let mut previous = 0.;
            for i in 0..=120 {
                let (current, conductance) = model.reverse(vz * f64::from(i) / 100.);
                assert!(current >= previous && conductance.is_finite() && conductance >= 0.);
                previous = current;
            }
            assert!((model.reverse(vz * (1. - 1e-9)).1 / slope - 1.).abs() < 1e-5);
            count += 1;
        }
        assert_eq!(count, 21);
    }
}
