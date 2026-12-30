//! Functional multi-terminal devices with analytic Jacobians and conserved terminal currents.
//! These are bounded engineering models, not manufacturer transistor-level models.
use crate::{ComponentInstance, catalog::value};
use std::ops::{Add, Div, Mul, Neg, Sub};
const PORTS: usize = 16;
mod battery;
pub mod controls;
mod digital;
mod mechatronics;
mod optical;
mod timer;

#[derive(Clone, Copy, Default)]
struct Scalar {
    value: f64,
    gradient: [f64; PORTS],
}
impl From<f64> for Scalar {
    fn from(value: f64) -> Self {
        Self {
            value,
            ..Default::default()
        }
    }
}
impl Scalar {
    fn exp(self) -> Self {
        let value = self.value.exp();
        Self {
            value,
            gradient: self.gradient.map(|d| d * value),
        }
    }
    fn variable(value: f64, index: usize) -> Self {
        let mut result = Self::from(value);
        result.gradient[index] = 1.;
        result
    }
    fn min(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        if self.value <= rhs.value { self } else { rhs }
    }
    fn max(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        if self.value >= rhs.value { self } else { rhs }
    }
    fn clamp(self, min: impl Into<Self>, max: impl Into<Self>) -> Self {
        self.max(min).min(max)
    }
}
impl<T: Into<Scalar>> Add<T> for Scalar {
    type Output = Self;
    fn add(self, rhs: T) -> Self {
        let rhs = rhs.into();
        Self {
            value: self.value + rhs.value,
            gradient: std::array::from_fn(|i| self.gradient[i] + rhs.gradient[i]),
        }
    }
}
impl<T: Into<Scalar>> Sub<T> for Scalar {
    type Output = Self;
    fn sub(self, rhs: T) -> Self {
        let rhs = rhs.into();
        Self {
            value: self.value - rhs.value,
            gradient: std::array::from_fn(|i| self.gradient[i] - rhs.gradient[i]),
        }
    }
}
impl<T: Into<Scalar>> Mul<T> for Scalar {
    type Output = Self;
    fn mul(self, rhs: T) -> Self {
        let rhs = rhs.into();
        Self {
            value: self.value * rhs.value,
            gradient: std::array::from_fn(|i| {
                self.gradient[i] * rhs.value + self.value * rhs.gradient[i]
            }),
        }
    }
}
impl<T: Into<Scalar>> Div<T> for Scalar {
    type Output = Self;
    fn div(self, rhs: T) -> Self {
        let rhs = rhs.into();
        Self {
            value: self.value / rhs.value,
            gradient: std::array::from_fn(|i| {
                (self.gradient[i] * rhs.value - self.value * rhs.gradient[i])
                    / (rhs.value * rhs.value)
            }),
        }
    }
}
impl Neg for Scalar {
    type Output = Self;
    fn neg(self) -> Self {
        self * -1.
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Memory {
    pub receiver_high: bool,
    pub shift: u8,
    pub latch: u8,
    pub shift_clock: bool,
    pub latch_clock: bool,
    pub polarization_voltage: f64,
    pub coil_current: f64,
    pub relay_closed: bool,
    pub relay_elapsed: f64,
    pub photo_current: f64,
    pub timer_high: bool,
    pub battery_soc: Option<f64>,
    pub battery_reversed: bool,
}
#[derive(Debug, Clone)]
pub struct OperatingPoint {
    pub currents: [f64; PORTS],
    pub jacobian: [[f64; PORTS]; PORTS],
    pub current: f64,
    pub voltage: f64,
    pub power: f64,
    pub memory: Memory,
}
impl OperatingPoint {
    fn new(memory: Memory) -> Self {
        Self {
            currents: [0.; PORTS],
            jacobian: [[0.; PORTS]; PORTS],
            current: 0.,
            voltage: 0.,
            power: 0.,
            memory,
        }
    }
    fn branch(&mut self, from: usize, to: usize, current: Scalar) {
        self.currents[from] += current.value;
        self.currents[to] -= current.value;
        for j in 0..PORTS {
            self.jacobian[from][j] += current.gradient[j];
            self.jacobian[to][j] -= current.gradient[j];
        }
    }
}
pub fn pins(kind: &str) -> Option<&'static [&'static str]> {
    match kind {
        "rs485" => Some(&["1", "2", "3", "4", "5", "6", "7", "8"]),
        "battery" => Some(&["1", "2"]),
        "potentiometer" | "switch_spdt" => Some(&["1", "2", "3"]),
        "switch_dpdt" => Some(&["1", "2", "3", "4", "5", "6"]),
        "switch_dpst" | "switch_tactile" | "switch_dip2" | "switch_rotary3" => {
            Some(&["1", "2", "3", "4"])
        }
        "switch_rotary6" => Some(&["1", "2", "3", "4", "5", "6", "7"]),
        "switch_dip4" => Some(&["1", "2", "3", "4", "5", "6", "7", "8"]),
        "switch_dip8" => Some(&[
            "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16",
        ]),
        "regulator" => Some(&["1", "2", "3"]), // IN, GND, OUT
        "buck" => Some(&["1", "2", "3", "4"]), // IN+, IN-, OUT+, OUT-
        "bjt" => Some(&["1", "2", "3"]),       // B, C, E (generic footprint)
        "bridge" => Some(&["1", "2", "3", "4"]), // AC1, AC2, DC+, DC-
        "relay" => Some(&["1", "2", "3", "4", "5"]), // coil1, coil2, COM, NO, NC
        "opamp" => Some(&["3", "2", "7", "4", "6"]), // IN+, IN-, V+, V-, OUT
        "opto" => Some(&["1", "2", "4", "3"]), // LED A/K, transistor C/E
        "timer" => Some(&["1", "2", "3", "4", "5", "6", "7", "8"]), // 555 GND/TRIG/OUT/RESET/CTRL/THRES/DISCH/VCC
        _ => crate::peripherals::pins(kind).or_else(|| mechatronics::pins(kind)),
    }
}

/// Unconnected switch contacts are internal terminals, never implicit ground connections.
pub fn optional_pins(kind: &str) -> &'static [&'static str] {
    match kind {
        "lcd_parallel" => &["3", "5", "7", "8", "9", "10", "15", "16"],
        "seven_segment" => &["10"],
        "relay" => &["4", "5"],
        "timer" => &["3", "5", "7"],
        "potentiometer" => &["1", "3"],
        "switch_spdt" => &["2", "3"],
        "switch_rotary3" => &["2", "3", "4"],
        "switch_rotary6" => &["2", "3", "4", "5", "6", "7"],
        "switch_dpdt" | "switch_tactile" | "switch_dip2" | "switch_dip4" | "switch_dip8" => {
            pins(kind).unwrap()
        }
        _ => crate::peripherals::pins(kind).map_or(&[], |p| &p[2..]),
    }
}

pub fn photoresistance(c: &ComponentInstance) -> f64 {
    let light = value(c, "illuminance", 10.);
    let dark = value(c, "darkResistance", 1e6);
    if light <= 0. {
        dark
    } else {
        dark.min(value(c, "resistance", 10000.) * (10. / light).powf(value(c, "gamma", 0.7)))
    }
}

/// Conductive paths for floating-network checks; a control input does not bridge insulation.
pub fn connections(kind: &str) -> &'static [(usize, usize)] {
    match kind {
        "rs485" => &[(0, 4), (1, 4), (2, 4), (3, 4), (5, 4), (6, 4), (7, 4)],
        "battery" => &[(0, 1)],
        "potentiometer" | "switch_spdt" => &[(0, 1), (0, 2)],
        "switch_dpdt" => &[(0, 1), (0, 2), (3, 4), (3, 5)],
        "switch_dpst" => &[(0, 1), (2, 3)],
        "switch_tactile" => &[(0, 1), (2, 3), (0, 2)],
        "switch_rotary3" => &[(0, 1), (0, 2), (0, 3)],
        "switch_rotary6" => &[(0, 1), (0, 2), (0, 3), (0, 4), (0, 5), (0, 6)],
        "switch_dip2" => &[(0, 3), (1, 2)],
        "switch_dip4" => &[(0, 7), (1, 6), (2, 5), (3, 4)],
        "switch_dip8" => &[
            (0, 15),
            (1, 14),
            (2, 13),
            (3, 12),
            (4, 11),
            (5, 10),
            (6, 9),
            (7, 8),
        ],
        "regulator" => &[(0, 1), (0, 2)],
        "buck" => &[(0, 1), (2, 3)],
        "bjt" => &[(0, 2), (1, 2)],
        "bridge" => &[(0, 2), (1, 2), (3, 0), (3, 1)],
        "relay" => &[(0, 1), (2, 3), (2, 4)],
        "opamp" => &[(0, 1), (2, 3), (4, 3)],
        "opto" => &[(0, 1), (2, 3)],
        "timer" => &[(0, 1), (0, 2), (0, 3), (0, 4), (0, 5), (0, 6), (0, 7)],
        _ if crate::peripherals::pins(kind).is_some() => {
            const PATHS: [(usize, usize); 15] = [
                (0, 1),
                (2, 1),
                (3, 1),
                (4, 1),
                (5, 1),
                (6, 1),
                (7, 1),
                (8, 1),
                (9, 1),
                (10, 1),
                (11, 1),
                (12, 1),
                (13, 1),
                (14, 1),
                (15, 1),
            ];
            &PATHS[..crate::peripherals::pins(kind).unwrap().len() - 1]
        }
        _ => mechatronics::connections(kind),
    }
}

/// Hybrid state is advanced from the previous converged voltages once per step.
pub fn advance_discrete(
    kind: &str,
    c: &ComponentInstance,
    voltages: &[f64],
    memory: Memory,
) -> Memory {
    if kind == "hc595" {
        digital::shift(voltages, memory)
    } else if kind == "timer" {
        timer::advance(c, voltages, memory)
    } else {
        memory
    }
}

pub fn evaluate(
    kind: &str,
    c: &ComponentInstance,
    voltages: &[f64],
    dt: f64,
    initial: bool,
    memory: Memory,
) -> OperatingPoint {
    let v: [Scalar; PORTS] =
        std::array::from_fn(|i| Scalar::variable(voltages.get(i).copied().unwrap_or(0.), i));
    let get = |key, default| value(c, key, default);
    let mut point = OperatingPoint::new(memory);
    match kind {
        k if crate::peripherals::pins(k).is_some() => {
            digital::evaluate(k, &mut point, c, &v, memory)
        }
        "rs485" => {
            let supply = v[7] - v[4];
            for pin in [0, 1, 2, 3, 5, 6] {
                point.branch(pin, 4, (v[pin] - v[4]) * 1e-6);
            }
            point.branch(7, 4, supply * 0.00025);
            if supply.value > 2.7 {
                if (v[2] - v[4]).value > 1.65 {
                    let high = (v[3] - v[4]).value > 1.65;
                    let (up, down) = if high { (5, 6) } else { (6, 5) };
                    point.branch(7, up, (v[7] - v[up]) * (1. / 25.));
                    point.branch(down, 4, (v[down] - v[4]) * (1. / 25.));
                }
                if (v[1] - v[4]).value < 1.65 {
                    let threshold = if memory.receiver_high {
                        get("receiverFalling", -0.08)
                    } else {
                        get("receiverRising", -0.08)
                    };
                    point.memory.receiver_high = (v[5] - v[6]).value > threshold;
                    let reference = if point.memory.receiver_high { 7 } else { 4 };
                    point.branch(0, reference, (v[0] - v[reference]) * (1. / 100.));
                }
            }
            point.voltage = supply.value;
            point.current = point.currents[7];
        }
        kind if mechatronics::pins(kind).is_some() => {
            mechatronics::evaluate(kind, &mut point, c, &v)
        }
        "battery" => battery::evaluate(&mut point, c, &v, dt, initial, memory),
        "opto" => optical::evaluate(&mut point, c, &v, dt, initial, memory),
        "timer" => timer::evaluate(&mut point, c, &v, memory),
        "regulator" => {
            let input = v[0] - v[1];
            let output = v[2] - v[1];
            let target = (input - get("dropoutVoltage", 2.)).clamp(0., get("outputVoltage", 5.));
            let pass = ((target - output) / get("outputResistance", 0.05))
                .clamp(0., get("currentLimit", 1.));
            let quiescent = if input.value > 0. {
                get("quiescentCurrent", 0.005)
            } else {
                0.
            };
            point.branch(0, 2, pass);
            point.branch(0, 1, quiescent.into());
            point.current = pass.value;
            point.voltage = output.value;
        }
        "buck" => {
            let input = v[0] - v[1];
            let output = v[2] - v[3];
            let target = (input - get("dropoutVoltage", 0.5)).clamp(0., get("outputVoltage", 5.));
            let pass = if input.value > get("undervoltage", 1.) {
                ((target - output) / get("outputResistance", 0.1))
                    .clamp(0., get("currentLimit", 2.))
            } else {
                0.0.into()
            };
            let supply = if input.value > get("undervoltage", 1.) {
                pass * output.max(0.) / (input * get("efficiency", 0.9))
                    + get("quiescentCurrent", 0.005)
            } else {
                0.0.into()
            };
            point.branch(3, 2, pass);
            point.branch(0, 1, supply);
            point.current = pass.value;
            point.voltage = output.value;
        }
        "bjt" => {
            let polarity = get("polarity", 1.).signum();
            let base = (v[0] - v[2]) * polarity;
            let collector = (v[1] - v[2]) * polarity;
            let ib = ((base - get("baseVoltage", 0.65)) / get("baseResistance", 10.)).max(0.);
            let ic = (ib * get("gain", 100.)).min(
                ((collector - get("saturationVoltage", 0.1)) / get("onResistance", 0.2)).max(0.),
            );
            point.branch(0, 2, ib * polarity);
            point.branch(1, 2, ic * polarity);
            point.branch(1, 2, (v[1] - v[2]) * 1e-10);
            point.current = ic.value * polarity;
            point.voltage = voltages[1] - voltages[2];
        }
        "bridge" => {
            let vf = get("forwardVoltage", 0.7);
            let resistance = get("dynamicResistance", 0.1);
            let mut delivered = 0.;
            for (a, b) in [(0, 2), (1, 2), (3, 0), (3, 1)] {
                let current = ((v[a] - v[b] - vf) / resistance).max(0.) + (v[a] - v[b]) * 1e-9;
                point.branch(a, b, current);
                if b == 2 {
                    delivered += current.value;
                }
            }
            point.current = delivered;
            point.voltage = voltages[2] - voltages[3];
        }
        "relay" => {
            let coil = if initial {
                0.0.into()
            } else {
                ((v[0] - v[1]) * dt + get("inductance", 0.05) * memory.coil_current)
                    / (get("inductance", 0.05) + get("resistance", 70.) * dt)
            };
            point.branch(0, 1, coil);
            let coil_voltage = (voltages[0] - voltages[1]).abs();
            let request_change = if memory.relay_closed {
                coil_voltage < get("dropoutVoltage", 1.5)
            } else {
                coil_voltage >= get("pickupVoltage", 3.5)
            };
            point.memory.relay_elapsed = if request_change && !initial {
                memory.relay_elapsed + dt
            } else {
                0.
            };
            let delay = if memory.relay_closed {
                get("releaseTime", 0.003)
            } else {
                get("operateTime", 0.005)
            };
            if request_change && point.memory.relay_elapsed >= delay {
                point.memory.relay_closed = !memory.relay_closed;
                point.memory.relay_elapsed = 0.;
            }
            point.memory.coil_current = coil.value;
            let contact = if point.memory.relay_closed { 3 } else { 4 };
            let inactive = if contact == 3 { 4 } else { 3 };
            point.branch(
                2,
                contact,
                (v[2] - v[contact]) / get("contactResistance", 0.05),
            );
            point.branch(2, inactive, (v[2] - v[inactive]) * 1e-10);
            point.current = coil.value;
            point.voltage = voltages[0] - voltages[1];
        }
        "opamp" => {
            let low = (v[3] + get("lowHeadroom", 0.01)).min(v[2]);
            let high = (v[2] - get("highHeadroom", 1.5)).max(low);
            let target = ((v[2] + v[3]) * 0.5 + (v[0] - v[1]) * get("openLoopGain", 100000.))
                .clamp(low, high);
            let current = if voltages[2] > voltages[3] {
                ((v[4] - target) / get("outputResistance", 25.))
                    .clamp(-get("currentLimit", 0.02), get("currentLimit", 0.02))
            } else {
                (v[4] - v[3]) * 1e-9
            };
            point.branch(4, 3, current);
            point.branch(
                2,
                3,
                (-current).max(0.)
                    + if voltages[2] > voltages[3] {
                        get("quiescentCurrent", 0.001)
                    } else {
                        0.
                    },
            );
            point.branch(0, 1, (v[0] - v[1]) / get("inputResistance", 1e8));
            point.current = -current.value;
            point.voltage = voltages[4] - voltages[3];
        }
        _ => {
            if let Some(branches) = controls::branches(kind, c) {
                for (a, b, resistance) in branches {
                    let current = (v[a] - v[b]) / resistance;
                    point.branch(a, b, current);
                }
                let (a, b) = match kind {
                    "potentiometer" => (1, 2),
                    "switch_tactile" => (0, 2),
                    "switch_dip2" | "switch_dip4" | "switch_dip8" => (0, voltages.len() - 1),
                    "switch_spdt" | "switch_dpdt" => {
                        (0, if get("position", 0.) == 0. { 2 } else { 1 })
                    }
                    "switch_rotary3" | "switch_rotary6" => (0, get("position", 1.) as usize),
                    _ => (0, 1),
                };
                point.voltage = voltages[a] - voltages[b];
                point.current = match kind {
                    "potentiometer" => -point.currents[1],
                    "switch_tactile" => {
                        point.voltage
                            / if get("closed", 0.) > 0.5 {
                                get("contactResistance", 0.05)
                            } else {
                                get("offResistance", 1e12)
                            }
                    }
                    _ => point.currents[0],
                };
            }
        }
    }
    point.power = point
        .currents
        .iter()
        .zip(voltages)
        .map(|(i, v)| i * v)
        .sum::<f64>()
        .max(0.);
    // Coil magnetic energy is stored, not dissipated as heat.
    if kind == "relay" {
        let contact = if point.memory.relay_closed { 3 } else { 4 };
        let drop = voltages[2] - voltages[contact];
        point.power = point.current.powi(2) * get("resistance", 70.)
            + drop.powi(2) / get("contactResistance", 0.05);
    }
    if kind == "battery" {
        let rp = get("polarizationResistance", 0.);
        point.power = point.current.powi(2) * get("internalResistance", 0.2)
            + if rp > 0. {
                point.memory.polarization_voltage.powi(2) / rp
            } else {
                0.
            };
    }
    if kind == "solar_panel" {
        point.power = 0.;
    }
    if ["pump", "linear_actuator"].contains(&kind) {
        point.power = point.current.powi(2) * get("resistance", 8.);
    }
    point
}

pub fn stamp(
    point: &OperatingPoint,
    nodes: &[usize],
    voltages: &[f64],
    matrix: &mut [Vec<f64>],
    rhs: &mut [f64],
) {
    for (i, &row) in nodes.iter().enumerate() {
        let mut constant = point.currents[i];
        for (j, &col) in nodes.iter().enumerate() {
            let derivative = point.jacobian[i][j];
            matrix[row][col] += derivative;
            constant -= derivative * voltages[j];
        }
        rhs[row] -= constant;
    }
}
