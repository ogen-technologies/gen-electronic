//! Bounded modified-nodal analysis for the interactive workbench.
//! Functional piecewise models, backward Euler storage, lumped RC thermal nodes.
//! This is deliberately separate from ngspice and from firmware emulation.
use crate::{
    catalog::*,
    commands::{validate_project, validate_settings},
    *,
};
pub mod engine;
mod linear;
mod stimulus;
pub use stimulus::{validate_recipe, validate_stimulus};

use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
};

#[derive(Clone)]
struct Element {
    c: std::sync::Arc<ComponentInstance>,
    d: std::sync::Arc<ComponentDefinition>,
    a: usize,
    b: usize,
    gate: Option<usize>,
    ports: Vec<usize>,
    device_memory: crate::devices::Memory,
    temperature: f64,
    stored: f64,
    motional_voltage: f64,
    motional_current: f64,
    thermal_board: Option<usize>,
    lands: std::sync::Arc<[(usize, f64)]>,
    board_energy: f64,
    gate_voltage: f64,
    omega: f64,
    mechanical_stop: bool,
    imposed_speed: Option<f64>,
    dose: f64,
    open: bool,
    warned: bool,
}

pub fn simulate(
    p: &ProjectSnapshot,
    s: &SimulationSettings,
    cancel: &AtomicBool,
) -> DomainResult<SimulationRun> {
    Ok(run(p, s, cancel, None, 0., &mut Budget::interactive())?.0)
}

/// Shared across variants, so a study cannot multiply an individual run's budget unboundedly.
pub struct Budget {
    work: u64,
    steps: u64,
    exhausted: bool,
}
impl Budget {
    const PER_RUN: u64 = 300_000;
    const OVERFLOW: &'static str = "Budget numérique total dépassé. Réduisez le nombre de variantes, la durée ou la fréquence.";
    pub fn interactive() -> Self {
        Self {
            work: 1_000_000_000,
            steps: Self::PER_RUN,
            exhausted: false,
        }
    }
    pub fn study() -> Self {
        Self {
            work: 1_000_000_000,
            steps: 3_000_000,
            exhausted: false,
        }
    }
    pub fn exhausted(&self) -> bool {
        self.exhausted
    }
    pub fn ensure_steps(&self, minimum: u64) -> DomainResult<()> {
        if self.exhausted || minimum > self.steps {
            return Err(Self::OVERFLOW.into());
        }
        Ok(())
    }
    fn check(&mut self, steps: u64, work: u64) -> DomainResult<()> {
        if self.exhausted || steps > Self::PER_RUN || steps > self.steps || work > self.work {
            self.exhausted = true;
            return Err(Self::OVERFLOW.into());
        }
        Ok(())
    }
    /// Numerical work includes failed trials. Only the two half steps of an
    /// accepted interval count towards the independent integration limit.
    fn consume(&mut self, steps: u64, work: u64) -> DomainResult<()> {
        self.check(steps, work)?;
        self.steps -= steps;
        self.work -= work;
        Ok(())
    }
}
pub fn observe(
    p: &ProjectSnapshot,
    s: &SimulationSettings,
    cancel: &AtomicBool,
    probe: &Probe,
    window_start: f64,
    budget: &mut Budget,
) -> DomainResult<Observation> {
    let (run, observation) = run(p, s, cancel, Some(probe), window_start, budget)?;
    Ok(Observation {
        statistics: observation.ok_or("Sonde non évaluée")?,
        steps: run.steps,
        events: run.events.len() as u32,
        warnings: run.warnings,
    })
}
/// Streaming experiment output: no display curves are allocated for variants.
pub struct Observation {
    pub statistics: ProbeStatistics,
    pub steps: u32,
    pub events: u32,
    pub warnings: Vec<String>,
}
fn run(
    p: &ProjectSnapshot,
    s: &SimulationSettings,
    cancel: &AtomicBool,
    probe: Option<&Probe>,
    window_start: f64,
    budget: &mut Budget,
) -> DomainResult<(SimulationRun, Option<ProbeStatistics>)> {
    if p.simulation_recipe
        .as_ref()
        .and_then(|r| r.firmware.as_ref())
        .is_some_and(|f| f.mode == "program")
    {
        return Err("Le programme ESP32 nécessite le laboratoire couplé. Choisissez explicitement le PWM du banc dans la recette pour une analyse ou une étude indépendante.".into());
    }
    if !window_start.is_finite() || window_start < 0. || window_start > s.duration {
        return Err("Fenêtre de mesure hors de la durée de simulation".into());
    }
    if let Some(probe) = probe {
        crate::probes::validate(p, probe)?;
    }
    if cancel.load(Ordering::Relaxed) {
        return Err("Simulation annulée.".into());
    }
    let mut observation = crate::probes::Accumulator::new(window_start)?;
    let mut circuit = engine::Circuit::build(p, s, &[], false, cancel, budget)?;
    // At least two assemblies with residuals and one linear solve per
    // accepted half step, even for an exactly diagonal linear circuit.
    let minimum = circuit.minimum_steps();
    budget.check(minimum, minimum.saturating_mul(circuit.minimum_work()))?;
    let mut samples = Vec::with_capacity(if probe.is_none() { 602 } else { 0 });
    let mut next_display = 0.;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("Simulation annulée.".into());
        }
        if let Some(probe) = probe {
            let (left, right) = circuit.probe_limits(probe)?;
            observation.push_limits(circuit.time(), left, right)?;
        } else if circuit.time() + 1e-12 >= next_display || circuit.time() >= s.duration {
            let sample = circuit.snapshot();
            next_display = sample.time + s.duration / 600.;
            samples.push(SimulationSample {
                board_field: circuit.board_field(),
                ..sample
            });
        }
        if circuit.time() + 1e-12 >= s.duration {
            break;
        }
        circuit.advance_with_budget(
            if probe.is_none() {
                next_display.min(s.duration)
            } else {
                s.duration
            },
            cancel,
            budget,
        )?;
    }
    let run = SimulationRun {
        qualification: crate::qualification::for_project(p),
        revision: p.revision,
        engine: "gen-mna".into(),
        fidelity:
            "Pas adaptatif · thermique RC et dommages selon profils déclarés · banc MCU explicite"
                .into(),
        duration: s.duration,
        samples,
        events: circuit.events().to_vec(),
        warnings: circuit.warnings().to_vec(),
        steps: circuit.steps(),
    };
    Ok((run, probe.map(|_| observation.finish()).transpose()?))
}

pub fn thermal_step(t: f64, ambient: f64, power: f64, r: f64, c: f64, dt: f64) -> f64 {
    let equilibrium = ambient + power * r;
    equilibrium + (t - equilibrium) * (-dt / (r * c)).exp()
}
fn stamp(a: &mut [Vec<f64>], b: &mut [f64], p: usize, n: usize, g: f64, j: f64) {
    a[p][p] += g;
    a[n][n] += g;
    a[p][n] -= g;
    a[n][p] -= g;
    b[p] -= j;
    b[n] += j;
}
/// Exact energy-conserving exchange between two lumped thermal capacities.
pub fn thermal_exchange(a: f64, b: f64, ca: f64, cb: f64, resistance: f64, dt: f64) -> (f64, f64) {
    let mean = (ca * a + cb * b) / (ca + cb);
    let difference = (a - b) * (-dt / resistance * (1. / ca + 1. / cb)).exp();
    (
        mean + cb / (ca + cb) * difference,
        mean - ca / (ca + cb) * difference,
    )
}
fn exchange_elements(elements: &mut [Element], a: usize, b: usize, resistance: f64, dt: f64) {
    let ca = value(
        &elements[a].c,
        "thermalCapacity",
        elements[a].d.thermal.as_ref().unwrap().capacity,
    );
    let cb = value(
        &elements[b].c,
        "thermalCapacity",
        elements[b].d.thermal.as_ref().unwrap().capacity,
    );
    let (ta, tb) = thermal_exchange(
        elements[a].temperature,
        elements[b].temperature,
        ca,
        cb,
        resistance,
        dt,
    );
    elements[a].temperature = ta;
    elements[b].temperature = tb;
}

// Charge is continuous and odd. Its derivative stays positive beyond the
// rated voltage, so a monotonic solve for the dielectric voltage also covers reversal.
fn capacitor_tangent(e: &Element, voltage: f64, dt: f64) -> (f64, f64) {
    let c = value(&e.c, "capacitance", 1e-6);
    let r = value(&e.c, "esr", 0.1);
    let loss = value(&e.c, "biasLoss", 0.) / 100.;
    let rating = value(&e.c, "voltageRating", 50.);
    if loss == 0. || dt == 0. {
        let g = 1. / (r + dt / c);
        return (g, -g * e.stored);
    }
    let charge = |v: f64| {
        let a = v.abs();
        let u = a.min(rating);
        v.signum() * c * (a - loss * (u * u / (2. * rating) + (a - u)))
    };
    let mut internal = e.stored;
    let q0 = charge(internal);
    for _ in 0..12 {
        let slope = c * (1. - loss * (internal.abs() / rating).min(1.));
        let dv = (dt * (internal - voltage) + r * (charge(internal) - q0)) / (dt + r * slope);
        internal -= dv;
        if dv.abs() < 1e-12 {
            break;
        }
    }
    let differential = c * (1. - loss * (internal.abs() / rating).min(1.));
    let g = differential / (dt + r * differential);
    (g, (charge(internal) - q0) / dt - g * voltage)
}
fn shaft_constant(e: &Element) -> f64 {
    let ke = value(&e.c, "motorConstant", 0.02);
    let kt = value(&e.c, "shaftTorqueConstant", ke).min(ke);
    if e.omega * e.stored < 0. {
        ke * ke / kt
    } else {
        kt
    }
}
// Exact state transition of the series RLC for a linearly interpolated
// terminal voltage. Backward Euler would dissipate the stored crystal energy
// numerically at every cycle, masking a high-Q resonance.
fn crystal_branch(e: &Element, dt: f64, voltage: f64) -> (f64, f64, f64) {
    let c = value(&e.c, "motionalCapacitance", 3e-15);
    let w = std::f64::consts::TAU * crate::physics::crystal_series_hz(&e.c, e.temperature);
    let l = 1. / (w * w * c);
    let r = value(&e.c, "motionalResistance", 35000.);
    let alpha = r / (2. * l);
    let sq = w * w - alpha * alpha;
    let (co, si) = if sq.abs() < w * w * 1e-12 {
        let d = (-alpha * dt).exp();
        (d, d * dt)
    } else if sq > 0. {
        let b = sq.sqrt();
        let d = (-alpha * dt).exp();
        (d * (b * dt).cos(), d * (b * dt).sin() / b)
    } else {
        let b = (-sq).sqrt();
        let u = (-w * w / (alpha + b) * dt).exp();
        let v = (-(alpha + b) * dt).exp();
        ((u + v) / 2., (u - v) / (2. * b))
    };
    let a = co + alpha * si;
    let b = si / c;
    let d = -si / l;
    let f = co - alpha * si;
    let g = (c * (1. - f) + d * r * c) / dt;
    let j = d * (e.motional_voltage - e.stored) + f * e.motional_current - g * e.stored;
    let slope = (voltage - e.stored) / dt;
    let internal = voltage
        + a * (e.motional_voltage - e.stored)
        + b * e.motional_current
        + slope * (r * c * (a - 1.) - b * c);
    (g, j, internal)
}
fn passive_branch(
    e: &Element,
    s: &SimulationSettings,
    dt: f64,
    time: f64,
    step: usize,
    x: &[f64],
) -> (f64, f64) {
    let mut g = 0.;
    let mut j = 0.;
    let v = x[e.a] - x[e.b];
    let get = |k, def| value(&e.c, k, def);
    if e.open || get("__open", 0.) > 0. {
        return (1e-12, 0.);
    }
    if get("__short", 0.) > 0. {
        return (20., 0.);
    }
    match e.d.kind.as_str() {
        "resistor" => {
            let r = if s.fault == "short" && e.c.id == "load" {
                0.05
            } else {
                crate::physics::resistor_ohms(
                    get("resistance", 1000.),
                    get("tempco", 0.),
                    e.temperature,
                )
            };
            g = 1. / r;
        }
        "thermistor" => {
            g = 1.
                / (get("resistance", 10000.)
                    * (get("beta", 3950.) * (1. / (e.temperature + 273.15) - 1. / 298.15)).exp())
        }
        "photoresistor" => g = 1. / crate::devices::photoresistance(&e.c),
        "zener" if e.c.values.contains_key("breakdownTestCurrent") => {
            let vf = get("forwardVoltage", 0.7);
            let (current, slope) = if v < 0. {
                let curve =
                    crate::physics::ZenerCurve::from_component(&e.c, e.temperature).unwrap();
                let (i, derivative) = curve.reverse(-v);
                (-i, derivative)
            } else if v > vf {
                let rf = get("forwardResistance", 5.);
                ((v - vf) / rf, 1. / rf)
            } else {
                (0., 0.)
            };
            g = slope + 1e-12;
            j = current - slope * v;
        }
        "zener" => {
            let vf = get("forwardVoltage", 0.7);
            let vz = get("breakdownVoltage", 5.1);
            if v > vf {
                g = 1. / get("dynamicResistance", 5.);
                j = -g * vf;
            } else if v < -vz {
                g = 1. / get("dynamicResistance", 5.);
                j = g * vz;
            } else {
                g = 1e-9;
            }
        }
        "ptc" => {
            let factor = ((e.temperature - get("tripTemperature", 90.))
                / get("transitionWidth", 5.))
            .clamp(-40., 40.)
            .exp();
            let resistance = get("resistance", 0.2)
                * (1. + get("tripMultiplier", 1000.) * factor / (1. + factor));
            g = 1. / resistance;
        }
        "tvs" => {
            let threshold = get("breakdownVoltage", 15.);
            let rd = get("dynamicResistance", 0.5);
            if v.abs() > threshold {
                g = 1. / rd;
                j = -g * threshold * v.signum();
            } else {
                g = 1e-9;
            }
        }
        "capacitor" => return capacitor_tangent(e, v, if step == 0 { 0. } else { dt }),
        "crystal" if dt > 0. => {
            let (gm, jm, _) = crystal_branch(e, dt, v);
            let gc = get("parallelCapacitance", 1e-12) / dt;
            g = gm + gc;
            j = jm - gc * e.stored;
        }
        "crystal" => {
            g = 1e-12;
            j = e.motional_current;
        }
        "inductor" => {
            let l = get("inductance", 1e-3);
            let r = get("resistance", 0.2);
            g = if step == 0 { 0. } else { dt / (l + r * dt) };
            j = if step == 0 {
                e.stored
            } else {
                e.stored * l / (l + r * dt)
            };
        }
        "motor" => {
            if step > 0 && dt == 0. {
                return (0., e.stored);
            }
            if step > 0 {
                if let Some(speed) = e.imposed_speed {
                    let l = get("inductance", 0.002);
                    let g = 1. / (get("resistance", 4.) + l / dt);
                    return (
                        g,
                        g * (l * e.stored / dt - get("motorConstant", 0.02) * speed),
                    );
                }
                let inertia = get("inertia", 0.00002);
                let friction = get("friction", 0.00001);
                let k = get("motorConstant", 0.02);
                let mechanical = inertia + dt * friction;
                let free = if e.mechanical_stop || s.fault == "stall" || get("__stall", 0.) > 0. {
                    0.
                } else {
                    1.
                };
                g = 1.
                    / (get("resistance", 4.)
                        + get("inductance", 0.002) / dt
                        + free * k * shaft_constant(e) * dt / mechanical);
                j = g
                    * (get("inductance", 0.002) * e.stored / dt
                        + free
                            * (-k * inertia * e.omega / mechanical
                                + k * dt * get("loadTorque", 0.) / mechanical));
            }
        }
        "source" | "source_ac" => {
            g = 1. / get("internalResistance", 0.05);
            let mut vs = get("voltage", 12.);
            if e.d.kind == "source_ac" && get("__waveform", 0.) == 0. {
                vs *= (std::f64::consts::TAU * get("frequency", 50.) * time).sin();
            }
            if s.fault == "reverse" || get("__reverse", 0.) > 0. {
                vs = -vs;
            }
            let limit = get("currentLimit", f64::INFINITY);
            let supplied = (vs - v) * g;
            if supplied.abs() > limit {
                g = 1e-9;
                j = -limit * supplied.signum();
            } else {
                j = -g * vs;
            }
        }
        "current_source" => j = get("current", 0.01),
        "diode" | "led" => {
            let vf = get("forwardVoltage", 0.7)
                + get(
                    "forwardVoltageTempco",
                    if get("__physical", 0.) > 0. {
                        -0.002
                    } else {
                        0.
                    },
                ) * (e.temperature - 25.);
            let rd = get("dynamicResistance", 0.1);
            if get("__physical", 0.) > 0. {
                let nv = get("ideality", 2.) * 8.617333262e-5 * (e.temperature + 273.15).max(1.);
                let saturation = get(
                    "saturationCurrent",
                    0.02 / ((vf / nv).clamp(1., 80.).exp() - 1.),
                );
                let (mut low, mut high, mut junction) = (0f64, v.max(0.), v.min(vf).max(0.));
                if v > 0. {
                    for _ in 0..40 {
                        let exponential = (junction / nv).clamp(-80., 80.).exp();
                        let f = junction + rd * saturation * (exponential - 1.) - v;
                        if f.abs() < 1e-11 {
                            break;
                        }
                        if f > 0. {
                            high = junction;
                        } else {
                            low = junction;
                        }
                        let candidate = junction - f / (1. + rd * saturation * exponential / nv);
                        junction = if candidate > low && candidate < high {
                            candidate
                        } else {
                            (low + high) / 2.
                        };
                    }
                }
                let exponential = (junction / nv).clamp(-80., 80.).exp();
                let current = if v > 0. {
                    saturation * (exponential - 1.)
                } else {
                    -saturation * (1. - (v / nv).max(-80.).exp())
                };
                let derivative = saturation
                    * if v < 0. {
                        (v / nv).max(-80.).exp()
                    } else {
                        exponential
                    }
                    / nv;
                g = derivative / (1. + rd * derivative);
                j = current - g * v;
            } else if v > vf {
                g = 1. / rd;
                j = -g * vf;
            } else {
                g = 1e-9;
            }
        }
        "mosfet" => {
            let vgs = x[e.gate.unwrap()] - x[e.b];
            let factor = (1.
                + get(
                    "onResistanceTempco",
                    if get("__physical", 0.) > 0. {
                        0.004
                    } else {
                        0.
                    },
                ) * (e.temperature - 25.))
                .max(0.1);
            let resistance = get("onResistance", 0.04) * factor;
            g = if vgs > get("threshold", 2.) {
                1. / resistance
            } else {
                get("leakage", 1e-9)
            };
            if get("__physical", 0.) > 0. {
                let overdrive = (vgs - get("threshold", 2.)).max(0.);
                let reference = if e.d.package.is_some() {
                    (get("ratedGateVoltage", 3.3) - get("threshold", 2.)).max(0.1)
                } else {
                    2.5
                };
                let strength = (overdrive / reference).clamp(0., 1.).powi(2);
                g = get("leakage", 1e-9) + strength / resistance;
                let vf = get("bodyDiodeVoltage", 0.7);
                if v < -vf {
                    g += 10.;
                    j += 10. * vf;
                }
            }
        }
        "fuse" => {
            g = if e.open {
                1e-12
            } else {
                1. / get("resistance", 0.04)
            }
        }
        "switch" => {
            g = if get("closed", 1.) > 0.5 {
                1. / get("contactResistance", 0.001)
            } else {
                1. / get("offResistance", 1e12)
            }
        }
        _ => {}
    }
    (g, j)
}
/// Fixed structural pattern of all possible Jacobians, including switched
/// devices and inactive branches. Numerical values are rebuilt every trial.
struct StampMatrix {
    values: Vec<Vec<f64>>,
    columns: Vec<Vec<usize>>,
    entries: usize,
}
impl StampMatrix {
    fn new(n: usize, elements: &[Element], benches: &[(usize, usize, f64, bool, f64)]) -> Self {
        let mut matrix = Self {
            values: vec![vec![0.; n]; n],
            columns: (0..n).map(|i| vec![i]).collect(),
            entries: n,
        };
        for e in elements {
            matrix.pair(e.a, e.b);
            if let Some(gate) = e.gate {
                matrix.pair(gate, e.b);
                matrix.insert(e.a, gate);
            }
            for &row in &e.ports {
                for &col in &e.ports {
                    matrix.insert(row, col);
                }
            }
        }
        for &(a, b, ..) in benches {
            matrix.pair(a, b);
        }
        matrix
    }
    fn insert(&mut self, row: usize, col: usize) {
        if let Err(index) = self.columns[row].binary_search(&col) {
            self.columns[row].insert(index, col);
            self.entries += 1;
        }
    }
    fn pair(&mut self, a: usize, b: usize) {
        self.insert(a, b);
        self.insert(b, a);
    }
    fn reset(&mut self) {
        for (i, (row, cols)) in self.values.iter_mut().zip(&self.columns).enumerate() {
            for &j in cols {
                row[j] = 0.;
            }
            row[i] = 1e-12;
        }
    }
    fn residual_norm(&self, rhs: &[f64], x: &[f64]) -> f64 {
        self.values
            .iter()
            .zip(&self.columns)
            .zip(rhs)
            .map(|((row, cols), rhs)| {
                (cols.iter().map(|&j| row[j] * x[j]).sum::<f64>() - rhs).abs()
            })
            .fold(0., f64::max)
    }
}
fn assemble_into(
    elements: &[Element],
    benches: &[(usize, usize, f64, bool, f64)],
    x: &[f64],
    s: &SimulationSettings,
    dt: f64,
    time: f64,
    step: usize,
    matrix: &mut StampMatrix,
    rhs: &mut [f64],
    branches: &mut [(f64, f64)],
) {
    branches.fill((0., 0.));
    let on = stimulus::pwm_on(s, time, dt);
    matrix.reset();
    let mat = &mut matrix.values;
    rhs.fill(0.);
    for (i, e) in elements.iter().enumerate() {
        if e.open || value(&e.c, "__open", 0.) > 0. || value(&e.c, "__short", 0.) > 0. {
            let (g, j) = passive_branch(e, s, dt, time, step, x);
            branches[i] = (g, j);
            stamp(mat, rhs, e.a, e.b, g, j);
            continue;
        }
        if !e.ports.is_empty() {
            let voltages: Vec<_> = e.ports.iter().map(|&i| x[i]).collect();
            let point = crate::devices::evaluate(
                &e.d.kind,
                &e.c,
                &voltages,
                dt,
                step == 0,
                e.device_memory,
            );
            crate::devices::stamp(&point, &e.ports, &voltages, mat, rhs);
            continue;
        }
        if let Some(gate) = e.gate {
            let capacitance = value(&e.c, "gateCapacitance", 0.);
            if capacitance > 0. && value(&e.c, "__physical", 0.) > 0. {
                let conductance = 1. / (if step == 0 { 0. } else { dt / capacitance } + 0.1);
                stamp(
                    mat,
                    rhs,
                    gate,
                    e.b,
                    conductance,
                    -conductance * e.gate_voltage,
                );
            }
        }
        let (g, j) = passive_branch(e, s, dt, time, step, &x);
        branches[i] = (g, j);
        stamp(mat, rhs, e.a, e.b, g, j);
        if e.d.kind == "mosfet" && value(&e.c, "__physical", 0.) > 0. && !e.open {
            let gate = e.gate.unwrap();
            let vgs = x[gate] - x[e.b];
            let overdrive = vgs - value(&e.c, "threshold", 2.);
            let span = if e.d.package.is_some() {
                (value(&e.c, "ratedGateVoltage", 3.3) - value(&e.c, "threshold", 2.)).max(0.1)
            } else {
                2.5
            };
            if overdrive > 0. && overdrive < span {
                let factor = (1.
                    + value(&e.c, "onResistanceTempco", 0.004) * (e.temperature - 25.))
                    .max(0.1);
                let gm = 2. * overdrive / span.powi(2) / value(&e.c, "onResistance", 0.04) / factor
                    * (x[e.a] - x[e.b]);
                mat[e.a][gate] += gm;
                mat[e.a][e.b] -= gm;
                mat[e.b][gate] -= gm;
                mat[e.b][e.b] += gm;
                rhs[e.a] += gm * vgs;
                rhs[e.b] -= gm * vgs;
            }
        }
    }
    for &(a, b, v, pwm, conductance) in benches {
        stamp(
            mat,
            rhs,
            a,
            b,
            conductance,
            -conductance * if !pwm || on { v } else { 0. },
        );
    }
    for &j in &matrix.columns[0] {
        mat[0][j] = 0.;
    }
    mat[0][0] = 1.;
    rhs[0] = 0.;
}

#[cfg(test)]
mod component_physics_tests {
    use super::*;
    #[test]
    fn study_variants_share_actual_numerical_work_and_accepted_half_steps() {
        let p = crate::generator::generate(
            &DesignIntent {
                name: "Budget commun".into(),
                template: "resistorLab".into(),
                input_voltage: 5.,
                load_current: 0.1,
                board_width: 120.,
                board_height: 90.,
            },
            &builtin_catalog(),
        )
        .unwrap();
        let probe = Probe::Voltage {
            positive: "vin".into(),
            negative: "ground".into(),
        };
        let settings = SimulationSettings {
            duration: 0.001,
            ..Default::default()
        };
        let run = |budget: &mut Budget| {
            observe(&p, &settings, &AtomicBool::new(false), &probe, 0., budget)
        };
        let mut budget = Budget::study();
        let steps = budget.steps;
        let work = budget.work;
        let result = run(&mut budget).unwrap();
        assert_eq!(steps - budget.steps, u64::from(result.steps));
        assert!(budget.work < work);
        // One operation short of a second identical run. An exhausted
        // variant must halt the whole study instead of retrying at lower dt.
        budget.work = work - budget.work - 1;
        assert!(run(&mut budget).is_err());
        assert!(budget.exhausted());
        assert!(run(&mut budget).is_err());
        let mut budget = Budget::study();
        budget.steps = 1;
        assert!(run(&mut budget).is_err());
        assert!(budget.exhausted());
    }
    fn test_element(kind: &str, values: &[(&str, f64)]) -> Element {
        let lib = crate::catalog::builtin_catalog();
        let p = crate::generator::generate(
            &DesignIntent {
                name: "Essai unitaire".into(),
                template: "resistorLab".into(),
                input_voltage: 5.,
                load_current: 0.1,
                board_width: 120.,
                board_height: 90.,
            },
            &lib,
        )
        .unwrap();
        let def = lib.iter().find(|d| d.kind == kind).unwrap();
        let mut c = p.components[0].clone();
        c.values = values.iter().map(|(k, v)| (k.to_string(), *v)).collect();
        Element {
            c: std::sync::Arc::new(c),
            d: std::sync::Arc::new(def.clone()),
            a: 1,
            b: 0,
            gate: None,
            ports: vec![],
            device_memory: Default::default(),
            temperature: 25.,
            stored: 1.,
            motional_voltage: 0.,
            motional_current: 0.,
            lands: Default::default(),
            thermal_board: None,
            board_energy: 0.,
            gate_voltage: 0.,
            omega: 0.,
            mechanical_stop: false,
            imposed_speed: None,
            dose: 0.,
            open: false,
            warned: false,
        }
    }
    #[test]
    fn hc595_shifts_on_edges_latches_and_disconnects_parallel_outputs() {
        use crate::devices::{Memory, advance_discrete, evaluate};
        let chip = test_element("hc595", &[]);
        let mut v = [0.; 16];
        v[0] = 5.;
        v[5] = 5.;
        let step = |v: &[f64], m| advance_discrete("hc595", &chip.c, v, m);
        let mut state = Memory::default();
        for bit in (0..8).rev() {
            v[2] = if 0xa5 & (1 << bit) != 0 { 5. } else { 0. };
            v[3] = 0.;
            state = step(&v, state);
            v[3] = 5.;
            state = step(&v, state);
            state = step(&v, state);
        }
        assert_eq!((state.shift, state.latch), (0xa5, 0));
        v[4] = 5.;
        state = step(&v, state);
        assert_eq!(state.latch, 0xa5);
        let run = |v: &[f64]| evaluate("hc595", &chip.c, v, 1e-6, false, state);
        assert!(run(&v).currents[7] < -0.1);
        v[6] = 5.;
        assert!(run(&v).currents[7].abs() < 1e-10);
        assert!(run(&v).currents[15] < -0.1);
        v[5] = 0.;
        state = step(&v, state);
        assert_eq!((state.shift, state.latch), (0, 0xa5));
    }
    #[test]
    fn quartz_ring_down_matches_physical_damping_over_one_hundred_cycles() {
        let f = 32768.;
        let cm = 3e-15;
        let rm = 35000.;
        let w = std::f64::consts::TAU * f;
        let alpha = rm * w * w * cm / 2.;
        let damped = (w * w - alpha * alpha).sqrt();
        let period = std::f64::consts::TAU / damped;
        let mut e = test_element(
            "crystal",
            &[
                ("frequency", f),
                ("motionalCapacitance", cm),
                ("motionalResistance", rm),
            ],
        );
        e.stored = 0.;
        e.motional_voltage = 1.;
        let dt = period / 13.;
        for _ in 0..1300 {
            let (_, current, voltage) = crystal_branch(&e, dt, 0.);
            e.motional_voltage = voltage;
            e.motional_current = current;
        }
        let expected = (-alpha * 100. * period).exp();
        assert!((e.motional_voltage - expected).abs() < 1e-10);
        assert!(e.motional_current.abs() < 1e-17);
    }
    #[test]
    fn biased_mlcc_tangent_conserves_charge_through_series_resistance() {
        let e = test_element(
            "capacitor",
            &[
                ("capacitance", 1e-6),
                ("esr", 2.),
                ("biasLoss", 50.),
                ("voltageRating", 10.),
            ],
        );
        for voltage in [-15., -2., 0., 5., 11.] {
            let dt = 1e-5;
            let (g, j) = capacitor_tangent(&e, voltage, dt);
            let current = g * voltage + j;
            let vc = voltage - 2. * current;
            let charge = |v: f64| {
                let a = v.abs();
                let u = a.min(10.);
                v.signum() * 1e-6 * (a - 0.5 * (u * u / 20. + a - u))
            };
            assert!((current * dt - (charge(vc) - charge(1.))).abs() < 1e-13);
            let i = |v| {
                let (a, b) = capacitor_tangent(&e, v, dt);
                a * v + b
            };
            assert!((g - (i(voltage + 1e-5) - i(voltage - 1e-5)) / 2e-5).abs() < 1e-8);
        }
    }
}
