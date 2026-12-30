//! Two-segment OCV, optional diffusion polarization and state-dependent series losses.
use super::{Memory, OperatingPoint, PORTS, Scalar};
use crate::{ComponentInstance, catalog::value};

pub(super) fn evaluate(
    point: &mut OperatingPoint,
    c: &ComponentInstance,
    v: &[Scalar; PORTS],
    dt: f64,
    initial: bool,
    memory: Memory,
) {
    let get = |key, default| value(c, key, default);
    let soc = memory.battery_soc.unwrap_or(get("stateOfCharge", 1.));
    let mut r = get("internalResistance", 0.2);
    if let Some(&low) = c.values.get("depletionResistanceLow") {
        let middle = get("depletionResistanceMid", 0.);
        let fraction = soc.clamp(0., 1.);
        let rise = if fraction < 7. / 15. {
            let t = ((fraction - 2. / 15.) / (5. / 15.)).clamp(0., 1.);
            low + t * (middle - low)
        } else {
            middle * (1. - fraction) / (8. / 15.)
        };
        r += rise;
    }
    let elapsed = if initial {
        0.
    } else {
        dt / get("capacity", 9000.)
    };
    let polarity = if memory.battery_reversed { -1. } else { 1. };
    let rp = get("polarizationResistance", 0.);
    let tau = get("polarizationTime", 10.);
    let weight = if initial { 0. } else { dt / (tau + dt) };
    let retained = (1. - weight) * memory.polarization_voltage;
    let terminal = (v[0] - v[1]) * polarity - retained;
    let effective = r + weight * rp;
    // I enters the positive chemical terminal. Backward Euler simultaneously solves
    // SOC_new = SOC_old + I*dt/Q and V = OCV(SOC_new) + R*I.
    // Test each linear segment against its resulting SOC so a single step may cross 50%.
    let low = get("emptyVoltage", 0.9);
    let middle = get("midpointVoltage", get("nominalVoltage", 1.5));
    let high = get("fullVoltage", 1.6);
    let lower_slope = 2. * (middle - low);
    let upper_slope = 2. * (high - middle);
    let lower = (terminal - low - lower_slope * soc) / (effective + lower_slope * elapsed);
    let current = if soc + lower.value * elapsed <= 0.5 {
        lower
    } else {
        (terminal - (middle - upper_slope * 0.5) - upper_slope * soc)
            / (effective + upper_slope * elapsed)
    };
    point.branch(0, 1, current * polarity);
    point.current = -current.value * polarity;
    point.voltage = v[0].value - v[1].value;
    point.memory.battery_soc = Some(soc + current.value * elapsed);
    point.memory.polarization_voltage = retained + weight * rp * current.value;
    point.power = current.value.powi(2) * r
        + if rp > 0. {
            point.memory.polarization_voltage.powi(2) / rp
        } else {
            0.
        };
}

#[cfg(test)]
mod tests {
    use crate::{catalog::*, devices::*, *};
    fn e91() -> ComponentInstance {
        let d = builtin_catalog()
            .into_iter()
            .find(|d| d.id == "energizer-e91-aa")
            .unwrap();
        ComponentInstance {
            placement_locked: None,
            id: "b".into(),
            definition_id: d.id,
            reference: "BT1".into(),
            position: Point { x: 0., y: 0. },
            rotation: 0.,
            values: d
                .parameters
                .into_iter()
                .map(|p| (p.key, p.initial))
                .collect(),
        }
    }
    #[test]
    fn e91_discharge_to_point_eight_volt_matches_the_published_capacity_chart() {
        let c = e91();
        // The 250 mA bar is reserved for validation; only 25, 100 and 500 mA were fitted.
        for (amps, chart_ah) in [(0.025, 2.9), (0.1, 2.6), (0.25, 2.1), (0.5, 1.6)] {
            let dt = 60.;
            let mut state = Memory::default();
            let mut voltage = 1.59;
            let mut ah = 0.;
            while voltage > 0.8 && ah < 3.05 {
                for _ in 0..4 {
                    let p = evaluate("battery", &c, &[voltage, 0.], dt, false, state);
                    voltage -= (p.currents[0] + amps) / p.jacobian[0][0];
                }
                let p = evaluate("battery", &c, &[voltage, 0.], dt, false, state);
                assert!((p.current - amps).abs() < 1e-9);
                assert!(p.power >= 0.);
                state = p.memory;
                ah += amps * dt / 3600.;
            }
            assert!(
                (ah - chart_ah).abs() < 0.065,
                "{amps} A: {ah} Ah vs {chart_ah} Ah"
            );
        }
    }
    #[test]
    fn polarization_relaxes_at_open_circuit_and_dissipates_stored_energy() {
        let c = e91();
        let mut m = Memory {
            battery_soc: Some(0.5),
            polarization_voltage: -0.075,
            ..Default::default()
        };
        let ocv = value(&c, "midpointVoltage", 1.5);
        let dt = 0.01;
        let tau = value(&c, "polarizationTime", 10.);
        let rp = value(&c, "polarizationResistance", 0.075);
        for _ in 0..1000 {
            let voltage = ocv + m.polarization_voltage / (1. + dt / tau);
            let point = evaluate("battery", &c, &[voltage, 0.], dt, false, m);
            assert!(point.current.abs() < 1e-12);
            assert!((point.power - point.memory.polarization_voltage.powi(2) / rp).abs() < 1e-12);
            m = point.memory;
        }
        assert!((m.polarization_voltage + 0.075 * (-1f64).exp()).abs() < 2e-5);
    }
}
