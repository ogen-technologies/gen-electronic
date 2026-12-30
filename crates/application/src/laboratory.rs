//! Read-only simulation session, incremental traces and deterministic controls.
//! Wall-clock pacing is an application concern; virtual time belongs to the domain.
use gen_domain::{
    simulation::{engine::Circuit, validate_stimulus},
    *,
};
use std::{
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

const MAX_POINTS: usize = 2_000_000;
#[derive(Clone)]
struct Signal {
    probe: Probe,
    unit: String,
    points: Vec<TracePoint>,
    minimum: f64,
    maximum: f64,
    integral: f64,
    square: f64,
    previous: Option<TracePoint>,
}
impl Signal {
    fn push(&mut self, s: &SimulationSample) -> DomainResult<()> {
        let value = match &self.probe {
            Probe::Component {
                component_id,
                quantity,
            } => gen_domain::probes::reading_value(
                s.readings.get(component_id).ok_or("Mesure indisponible")?,
                quantity,
            )?,
            Probe::Voltage { positive, negative } => {
                s.nodes.get(positive).ok_or("Réseau absent")?
                    - s.nodes.get(negative).ok_or("Réseau absent")?
            }
        };
        if !value.is_finite() {
            return Err("Mesure non finie".into());
        }
        if let Some(previous) = &self.previous {
            let dt = (s.time - previous.time).max(0.);
            self.integral += dt * (previous.value + value) / 2.;
            self.square += dt
                * (previous.value * previous.value + previous.value * value + value * value)
                / 3.;
        }
        self.minimum = self.minimum.min(value);
        self.maximum = self.maximum.max(value);
        let point = TracePoint {
            time: s.time,
            value,
        };
        let n = self.points.len();
        if n >= 2 && self.points[n - 1].value == value && self.points[n - 2].value == value {
            self.points[n - 1] = point.clone();
        } else {
            self.points.push(point.clone());
        }
        self.previous = Some(point);
        Ok(())
    }
}
pub struct Laboratory {
    id: String,
    project: ProjectSnapshot,
    circuit: Circuit,
    signals: Vec<Signal>,
    status: String,
    sequence: u64,
    speed: f64,
    wall_anchor: Instant,
    virtual_anchor: f64,
    started: Instant,
    step_target: f64,
    reason: Option<String>,
    cancel: AtomicBool,
    firmware: Option<Box<dyn crate::firmware_runtime::FirmwareRuntime>>,
}
impl Laboratory {
    pub fn new(
        id: String,
        mut p: ProjectSnapshot,
        recipe: Option<SimulationRecipe>,
    ) -> DomainResult<Self> {
        if let Some(recipe) = recipe {
            gen_domain::simulation::validate_recipe(&p, &recipe)?;
            p.simulation_recipe = Some(recipe);
        }
        p.simulation_settings.mode = "interactive".into();
        let mut probes = p
            .simulation_recipe
            .as_ref()
            .map(|r| r.probes.clone())
            .unwrap_or_default();
        if probes.is_empty() {
            if let Some(c) = p.components.iter().find(|c| c.id == "load").or_else(|| {
                p.components.iter().find(|c| {
                    gen_domain::catalog::definition(&p, &c.definition_id)
                        .is_ok_and(|d| d.kind == "resistor")
                })
            }) {
                probes.push(Probe::Component {
                    component_id: c.id.clone(),
                    quantity: "current".into(),
                });
                if gen_domain::catalog::definition(&p, &c.definition_id)?
                    .thermal
                    .is_some()
                {
                    probes.push(Probe::Component {
                        component_id: c.id.clone(),
                        quantity: "temperature".into(),
                    });
                }
            }
        }
        let signals = probes
            .into_iter()
            .map(|probe| {
                Ok(Signal {
                    unit: gen_domain::probes::validate(&p, &probe)?.into(),
                    probe,
                    points: vec![],
                    minimum: f64::INFINITY,
                    maximum: f64::NEG_INFINITY,
                    integral: 0.,
                    square: 0.,
                    previous: None,
                })
            })
            .collect::<DomainResult<Vec<_>>>()?;
        let circuit = Circuit::new(&p, &p.simulation_settings)?;
        let speed = p.simulation_recipe.as_ref().map(|r| r.speed).unwrap_or(1.);
        let mut result = Self {
            id,
            project: p,
            circuit,
            signals,
            status: "running".into(),
            sequence: 1,
            speed,
            wall_anchor: Instant::now(),
            virtual_anchor: 0.,
            started: Instant::now(),
            step_target: 0.,
            reason: None,
            cancel: AtomicBool::new(false),
            firmware: None,
        };
        result.record()?;
        Ok(result)
    }
    pub fn set_sequence(&mut self, sequence: u64) {
        self.sequence = sequence;
    }
    pub fn attach_firmware(&mut self, firmware: Box<dyn crate::firmware_runtime::FirmwareRuntime>) {
        self.firmware = Some(firmware);
    }
    fn record(&mut self) -> DomainResult<()> {
        if let Some(left) = self.circuit.take_discontinuity() {
            for signal in &mut self.signals {
                signal.push(&left)?;
            }
        }
        let sample = self.circuit.snapshot();
        for signal in &mut self.signals {
            signal.push(&sample)?;
        }
        if self.signals.iter().map(|s| s.points.len()).sum::<usize>() > MAX_POINTS {
            return Err(
                "Budget des traces atteint ; exportez cet essai ou réduisez les sondes".into(),
            );
        }
        if self.circuit.events().len() > 2048 {
            return Err("Budget de 2048 événements atteint".into());
        }
        Ok(())
    }
    pub fn tick(&mut self) {
        if self.status != "running" && self.status != "stepping" {
            return;
        }
        if self
            .project
            .simulation_recipe
            .as_ref()
            .and_then(|r| r.firmware.as_ref())
            .is_some_and(|f| f.mode == "program")
            && self.firmware.is_none()
        {
            self.status = "failed".into();
            self.reason = Some(
                "Le runtime ESP32 programmé n’est pas attaché ; aucun PWM de banc ne le remplace"
                    .into(),
            );
            self.sequence += 1;
            return;
        }
        let target = if self.status == "stepping" {
            self.step_target
        } else {
            self.virtual_anchor + self.wall_anchor.elapsed().as_secs_f64() * self.speed
        };
        let target = target.min(self.circuit.duration());
        let until = Instant::now() + Duration::from_millis(5);
        while self.circuit.time() + 1e-12 < target && Instant::now() < until {
            let advance = if let Some(firmware) = &mut self.firmware {
                let next = (self.circuit.time() + 0.001).min(target);
                let signals = &mut self.signals;
                firmware.advance(&mut self.circuit, next, &self.cancel, &mut |sample| {
                    for signal in signals.iter_mut() {
                        signal.push(sample)?;
                    }
                    Ok(())
                })
            } else {
                self.circuit
                    .advance_step(target, &self.cancel)
                    .and_then(|_| self.record())
                    .map(|_| ())
            };
            let advance = advance.and_then(|_| {
                if self.signals.iter().map(|s| s.points.len()).sum::<usize>() > MAX_POINTS {
                    Err("Budget des traces atteint ; réduisez les sondes ou la durée".into())
                } else {
                    Ok(())
                }
            });
            match advance {
                Ok(()) => self.sequence += 1,
                Err(e) => {
                    self.status = "failed".into();
                    self.reason = Some(e);
                    self.sequence += 1;
                    return;
                }
            }
        }
        if self.circuit.time() + 1e-12 >= self.circuit.duration() {
            self.status = "completed".into();
            self.sequence += 1;
        } else if self.status == "stepping" && self.circuit.time() + 1e-12 >= self.step_target {
            self.status = "paused".into();
            self.sequence += 1;
        }
    }
    pub fn control(&mut self, control: SimulationControl) -> DomainResult<()> {
        if matches!(
            control,
            SimulationControl::Pause {}
                | SimulationControl::Resume {}
                | SimulationControl::Step { .. }
                | SimulationControl::Input { .. }
        ) && !matches!(self.status.as_str(), "running" | "paused" | "stepping")
        {
            return Err("Cet essai est terminé ; réinitialisez-le avant de reprendre".into());
        }
        if matches!(control, SimulationControl::Step { .. }) && self.status != "paused" {
            return Err("Mettez le laboratoire en pause avant un pas manuel".into());
        }
        match control {
            SimulationControl::Probes { probes } => {
                if probes.len() > 8 {
                    return Err("Au plus huit sondes".into());
                }
                let mut signals = vec![];
                for probe in &probes {
                    let unit = gen_domain::probes::validate(&self.project, probe)?.to_string();
                    signals.push(
                        self.signals
                            .iter()
                            .find(|s| s.probe == *probe)
                            .cloned()
                            .unwrap_or_else(|| Signal {
                                probe: probe.clone(),
                                unit,
                                points: vec![],
                                minimum: f64::INFINITY,
                                maximum: f64::NEG_INFINITY,
                                integral: 0.,
                                square: 0.,
                                previous: None,
                            }),
                    );
                }
                self.signals = signals;
                self.project
                    .simulation_recipe
                    .get_or_insert_with(SimulationRecipe::default)
                    .probes = probes;
                self.record()?;
            }
            SimulationControl::Stop {} => self.status = "stopped".into(),
            SimulationControl::Pause {} => self.status = "paused".into(),
            SimulationControl::Resume {} => {
                if self.circuit.time() >= self.circuit.duration() {
                    return Err("Réinitialisez l’essai terminé pour le reprendre".into());
                }
                self.status = "running".into();
                self.virtual_anchor = self.circuit.time();
                self.wall_anchor = Instant::now();
            }
            SimulationControl::Step { seconds } => {
                if !seconds.is_finite() || !(1e-9..=1.).contains(&seconds) {
                    return Err("Pas manuel attendu entre 1 ns et 1 s".into());
                }
                self.status = "stepping".into();
                self.step_target = (self.circuit.time() + seconds).min(self.circuit.duration());
            }
            SimulationControl::Reset {} => {
                if self.firmware.is_some() {
                    return Err("Relancez Simuler pour redémarrer le programme ESP32 avec un processeur réinitialisé".into());
                }
                let next = Self::new(self.id.clone(), self.project.clone(), None)?;
                let sequence = self.sequence + 1;
                *self = next;
                self.sequence = sequence;
                self.status = "paused".into();
            }
            SimulationControl::Speed { value } => {
                if !value.is_finite() || !(0.01..=100.).contains(&value) {
                    return Err("Vitesse attendue entre 0,01 et 100".into());
                }
                self.speed = value;
                self.virtual_anchor = self.circuit.time();
                self.wall_anchor = Instant::now();
            }
            SimulationControl::Input { stimulus } => {
                validate_stimulus(&self.project, &stimulus)?;
                self.circuit.schedule(stimulus)?;
                self.record()?;
            }
        }
        self.sequence += 1;
        Ok(())
    }
    pub fn frame(&self) -> SimulationFrame {
        SimulationFrame {
            session_id: self.id.clone(),
            sequence: self.sequence,
            revision: self.project.revision,
            status: self.status.clone(),
            sample: SimulationSample {
                board_field: self.circuit.board_field(),
                ..self.circuit.snapshot()
            },
            parameters: self.circuit.parameters(),
            settings: self.circuit.settings().clone(),
            events: self.circuit.events().to_vec(),
            warnings: self.circuit.warnings().to_vec(),
            steps: self.circuit.steps(),
            speed: self.speed,
            wall_time: self.started.elapsed().as_secs_f64(),
            firmware: self.firmware.as_ref().map(|f| f.telemetry()),
            reason: self.reason.clone(),
        }
    }
    pub fn trace(&self, start: f64, end: f64, pixels: usize) -> DomainResult<SimulationTrace> {
        if !start.is_finite()
            || !end.is_finite()
            || start < 0.
            || end < start
            || pixels == 0
            || pixels > 4096
        {
            return Err("Fenêtre de trace invalide".into());
        }
        let end = end.min(self.circuit.time());
        let start = start.min(end);
        let mut series = vec![];
        for signal in &self.signals {
            let raw = clip_points(&signal.points, start, end);
            let mut points = vec![];
            if raw.len() <= pixels * 2 {
                points = raw.clone();
            } else {
                let width = (end - start).max(1e-15) / pixels as f64;
                let mut at = 0;
                for bucket in 0..pixels {
                    let begin = at;
                    while at < raw.len()
                        && ((raw[at].time - start) / width < (bucket + 1) as f64
                            || bucket + 1 == pixels)
                    {
                        at += 1;
                    }
                    if begin == at {
                        continue;
                    }
                    let values = &raw[begin..at];
                    let min = values
                        .iter()
                        .min_by(|a, b| a.value.total_cmp(&b.value))
                        .unwrap();
                    let max = values
                        .iter()
                        .max_by(|a, b| a.value.total_cmp(&b.value))
                        .unwrap();
                    let mut extremes = [min.clone(), max.clone()];
                    extremes.sort_by(|a, b| a.time.total_cmp(&b.time));
                    points.extend(extremes);
                }
                if let Some(first) = raw.first() {
                    points.insert(0, first.clone());
                }
                if let Some(last) = raw.last() {
                    points.push(last.clone());
                }
            }
            let (minimum, maximum, mean, rms) = statistics(&raw);
            series.push(TraceSeries {
                probe: signal.probe.clone(),
                unit: signal.unit.clone(),
                points,
                minimum,
                maximum,
                mean,
                rms,
            });
        }
        Ok(SimulationTrace {
            session_id: self.id.clone(),
            revision: self.project.revision,
            start,
            end,
            series,
            events: self
                .circuit
                .events()
                .iter()
                .filter(|e| e.time >= start && e.time <= end)
                .cloned()
                .collect(),
            complete: self.status == "completed",
        })
    }
    pub fn export(&self, start: f64, end: f64, format: &str) -> DomainResult<String> {
        if !start.is_finite() || !end.is_finite() || start < 0. || end < start {
            return Err("Fenêtre d’export invalide".into());
        }
        let end = end.min(self.circuit.time());
        let start = start.min(end);
        let points: Vec<_> = self
            .signals
            .iter()
            .map(|s| clip_points(&s.points, start, end))
            .collect();
        if points.iter().map(Vec::len).sum::<usize>() > 100_000 {
            return Err(
                "Export limité à 100 000 points bruts ; réduisez la fenêtre ou les sondes".into(),
            );
        }
        match format {
            "csv" => {
                let mut out = String::from("channel,time_s,value,unit\n");
                for (i, (signal, points)) in self.signals.iter().zip(&points).enumerate() {
                    for p in points {
                        out.push_str(&format!(
                            "CH{},{:.17e},{:.17e},{}\n",
                            i + 1,
                            p.time,
                            p.value,
                            signal.unit
                        ));
                    }
                }
                Ok(out)
            }
            "vcd" => {
                let mut out = String::from("$timescale 1ns $end\n$scope module circuit $end\n");
                for i in 0..self.signals.len() {
                    out.push_str(&format!("$var real 64 s{i} CH{} $end\n", i + 1));
                }
                out.push_str("$upscope $end\n$enddefinitions $end\n");
                let mut events: Vec<_> = points
                    .iter()
                    .enumerate()
                    .flat_map(|(i, p)| p.iter().map(move |p| (i, p)))
                    .collect();
                events.sort_by(|a, b| a.1.time.total_cmp(&b.1.time));
                let mut time = None;
                for (i, p) in events {
                    let ns = (p.time * 1e9).round() as u64;
                    if time != Some(ns) {
                        out.push_str(&format!("#{ns}\n"));
                        time = Some(ns);
                    }
                    out.push_str(&format!("r{:.17e} s{i}\n", p.value));
                }
                Ok(out)
            }
            _ => Err("Format de trace inconnu".into()),
        }
    }
    pub fn is_active(&self) -> bool {
        self.status == "running" || self.status == "stepping"
    }
}

fn clip_points(points: &[TracePoint], start: f64, end: f64) -> Vec<TracePoint> {
    if points.is_empty() {
        return vec![];
    }
    let start = start.max(points[0].time);
    let end = end.min(points.last().unwrap().time);
    if end < start {
        return vec![];
    }
    let interpolate = |time: f64| {
        let i = points.partition_point(|p| p.time <= time);
        if i == 0 {
            return points[0].value;
        }
        if i >= points.len() {
            return points.last().unwrap().value;
        }
        let a = &points[i - 1];
        let b = &points[i];
        if b.time == a.time {
            b.value
        } else {
            a.value + (b.value - a.value) * (time - a.time) / (b.time - a.time)
        }
    };
    let mut out = vec![TracePoint {
        time: start,
        value: interpolate(start),
    }];
    out.extend(
        points
            .iter()
            .filter(|p| p.time > start && p.time < end)
            .cloned(),
    );
    if end > start {
        out.push(TracePoint {
            time: end,
            value: interpolate(end),
        });
    }
    out
}
fn statistics(points: &[TracePoint]) -> (f64, f64, f64, f64) {
    if points.is_empty() {
        return (0., 0., 0., 0.);
    }
    let minimum = points.iter().map(|p| p.value).fold(f64::INFINITY, f64::min);
    let maximum = points
        .iter()
        .map(|p| p.value)
        .fold(f64::NEG_INFINITY, f64::max);
    let mut integral = 0.;
    let mut square = 0.;
    for pair in points.windows(2) {
        let dt = pair[1].time - pair[0].time;
        let (a, b) = (pair[0].value, pair[1].value);
        integral += dt * (a + b) / 2.;
        square += dt * (a * a + a * b + b * b) / 3.;
    }
    let duration = points.last().unwrap().time - points[0].time;
    if duration <= 0. {
        (minimum, maximum, points[0].value, points[0].value.abs())
    } else {
        (
            minimum,
            maximum,
            integral / duration,
            (square / duration).max(0.).sqrt(),
        )
    }
}
