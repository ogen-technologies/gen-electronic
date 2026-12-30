//! Averaged peripheral circuits. All ports participate in KCL, including output power.
use super::*;

pub fn pins(kind: &str) -> Option<&'static [&'static str]> {
    Some(match kind {
        "solar_panel" | "laser" | "pump" | "valve" | "linear_actuator" => &["1", "2"],
        "world_sensor" | "servo" => &["1", "2", "3"],
        "solar_charger" | "lcd_i2c" | "oled_i2c" | "ultrasonic" => &["1", "2", "3", "4"],
        "led_matrix" => &["1", "2", "3", "4", "5"],
        "stepper_driver" => &["1", "2", "3", "4", "5", "6", "7"],
        "hbridge" | "logic_buffer" => &["1", "2", "3", "4", "5", "6", "7", "8"],
        "seven_segment" => &["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
        "lcd_parallel" => &[
            "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16",
        ],
        _ => return None,
    })
}
pub fn connections(kind: &str) -> &'static [(usize, usize)] {
    match kind {
        "solar_panel" | "laser" | "pump" | "valve" | "linear_actuator" => &[(0, 1)],
        "world_sensor" | "servo" => &[(0, 1), (2, 1)],
        "solar_charger" => &[(0, 1), (2, 3)],
        "lcd_i2c" | "oled_i2c" | "ultrasonic" => &[(0, 1), (2, 1), (3, 1)],
        "led_matrix" => &[(0, 1), (2, 1), (3, 1), (4, 1)],
        "stepper_driver" => &[(0, 1), (2, 1), (3, 1), (4, 1), (5, 1), (6, 1)],
        "hbridge" | "logic_buffer" => &[(0, 1), (2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (7, 1)],
        "seven_segment" => &[
            (0, 8),
            (1, 8),
            (2, 8),
            (3, 8),
            (4, 8),
            (5, 8),
            (6, 8),
            (7, 8),
            (8, 9),
        ],
        "lcd_parallel" => &[
            (0, 1),
            (0, 2),
            (0, 3),
            (0, 4),
            (0, 5),
            (0, 6),
            (0, 7),
            (0, 8),
            (0, 9),
            (0, 10),
            (0, 11),
            (0, 12),
            (0, 13),
            (14, 15),
        ],
        _ => &[],
    }
}
pub fn evaluate(kind: &str, p: &mut OperatingPoint, c: &ComponentInstance, v: &[Scalar; PORTS]) {
    let get = |key, default| value(c, key, default);
    let supply = v[0] - v[1];
    match kind {
        "solar_panel" => {
            // Single diode without series resistance: Isc/Voc at STC and thermal voltage.
            let light = get("__irradiance", get("irradiance", 1000.)) / 1000.;
            let temp = get("__panelTemperature", 25.);
            let isc = get("shortCircuitCurrent", 1.1) * light * (1. + 0.0005 * (temp - 25.));
            let voc = get("openCircuitVoltage", 7.2) + get("voltageTempco", -0.025) * (temp - 25.);
            let nv = get("diodeVoltage", 0.45) * (temp + 273.15) / 298.15;
            let dark = get("shortCircuitCurrent", 1.1) / ((voc / nv).exp() - 1.);
            let diode = ((supply / nv).clamp(-40., 40.).exp() - 1.) * dark;
            let current = diode + supply / get("shuntResistance", 10000.) - isc;
            p.branch(0, 1, current);
            p.current = -current.value;
            p.voltage = supply.value;
        }
        "solar_charger" => {
            let output = v[2] - v[3];
            let target = get("chargeVoltage", 4.2);
            let vin_min = get("inputRegulation", 5.);
            let available =
                ((supply - vin_min) / get("inputDroop", 1.)).clamp(0., get("chargeCurrent", 1.));
            let charge =
                if supply.value > output.value + get("dropoutVoltage", 0.3) && supply.value > 0.5 {
                    ((-output + target) / get("outputResistance", 0.1)).clamp(0., available)
                } else {
                    0.0.into()
                };
            // No battery-to-panel path. Input and output power balance at the declared efficiency.
            let input = if supply.value > 0.5 {
                charge * output.max(0.) / (supply * get("efficiency", 0.9))
                    + get("quiescentCurrent", 0.0001)
            } else {
                0.0.into()
            };
            p.branch(0, 1, input);
            p.branch(3, 2, charge);
            p.current = charge.value;
            p.voltage = output.value;
        }
        "logic_buffer" => {
            p.branch(0, 1, (supply / 100000.).max(0.));
            for pin in 2..5 {
                p.branch(pin, 1, (v[pin] - v[1]) * 1e-8);
                let high = v[pin].value - v[1].value > get("inputHigh", 2.) && supply.value > 3.;
                let rail = if high { 0 } else { 1 };
                p.branch(
                    pin + 3,
                    rail,
                    (v[pin + 3] - v[rail]) / get("outputResistance", 40.),
                );
            }
            p.current = p.currents[0];
            p.voltage = supply.value;
        }
        "hbridge" => {
            let logic = v[2] - v[1];
            let enabled = v[5].value - v[1].value > 1.5 && logic.value > 2.;
            let high_a = enabled && v[3].value - v[1].value > 1.5;
            let high_b = enabled && v[4].value - v[1].value > 1.5;
            for (pin, high) in [(6, high_a), (7, high_b)] {
                let rail = if high { 0 } else { 1 };
                let resistance = if enabled {
                    get("onResistance", 0.2)
                } else {
                    1e8
                };
                p.branch(pin, rail, (v[pin] - v[rail]) / resistance);
            }
            p.branch(2, 1, (logic / 10000.).max(0.));
            for pin in 3..6 {
                p.branch(pin, 1, (v[pin] - v[1]) * 1e-7);
            }
            p.current = p.currents[0];
            p.voltage = v[6].value - v[7].value;
        }
        "seven_segment" => {
            let common = (v[8] + v[9]) * 0.5;
            let polarity = get("commonAnode", 0.) * 2. - 1.;
            for i in 0..8 {
                let drop = (common - v[i]) * polarity;
                let current = ((drop - get("forwardVoltage", 1.9)) / get("resistance", 150.))
                    .max(0.)
                    * polarity;
                p.branch(8, i, current * 0.5);
                p.branch(9, i, current * 0.5);
            }
            p.branch(8, 9, (v[8] - v[9]) / 0.01);
            p.current = p.currents.iter().map(|i| i.abs()).sum::<f64>() * 0.5;
            p.voltage = 0.;
        }
        "lcd_parallel" => {
            p.branch(1, 0, ((v[1] - v[0]) / get("resistance", 10000.)).max(0.));
            for pin in 2..14 {
                p.branch(pin, 0, (v[pin] - v[0]) * 1e-8);
            }
            p.branch(
                14,
                15,
                ((v[14] - v[15] - 3.) / get("backlightResistance", 100.)).max(0.),
            );
            p.current = p.currents[1];
            p.voltage = v[1].value - v[0].value;
        }
        "pump" | "valve" | "linear_actuator" | "laser" => {
            let emf = get("__backemf", 0.);
            let current = if kind == "laser" {
                ((supply - get("forwardVoltage", 2.2)) / get("resistance", 120.)).max(0.)
            } else {
                (supply - emf) / get("resistance", 8.)
            };
            p.branch(0, 1, current);
            p.current = current.value;
            p.voltage = supply.value;
        }
        _ => {
            let idle = get("supplyCurrent", 0.005);
            let dynamic = get("__loadCurrent", 0.);
            let current = (supply / get("nominalVoltage", 5.) * (idle + dynamic)).max(0.);
            p.branch(0, 1, current);
            let count = pins(kind).map_or(2, |p| p.len());
            for pin in 2..count {
                p.branch(pin, 1, (v[pin] - v[1]) * 1e-8);
            }
            if kind == "world_sensor" || kind == "ultrasonic" {
                let pin = if kind == "ultrasonic" { 3 } else { 2 };
                let target = supply.clamp(0., get("outputHigh", 3.3)) * get("__signal", 0.);
                let output = (v[pin] - v[1] - target) / get("outputResistance", 100.);
                p.branch(pin, 1, output);
                // Sourcing an output draws power from VCC; sinking returns it to ground.
                p.branch(0, 1, (-output).max(0.));
            }
            p.current = p.currents[0];
            p.voltage = supply.value;
        }
    }
}
