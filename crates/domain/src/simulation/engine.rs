//! Incremental electrical/thermal state. Trial steps never escape before acceptance.
use super::linear::LinearSolver;
use super::stimulus::{next_edge, pwm_on, validate_recipe, validate_stimulus, waveform};
use super::*;

pub struct Circuit {
    bus: BTreeMap<usize, crate::peripherals_bus::Target>,
    world: crate::world::Runtime,
    project: ProjectSnapshot,
    settings: SimulationSettings,
    elements: Vec<Element>,
    benches: Vec<(usize, usize, f64, bool, f64)>,
    fixed_benches: usize,
    pin_drives: BTreeMap<(PinRef, bool), (usize, usize, f64, bool, f64)>,
    nodes: BTreeMap<String, usize>,
    grids: Vec<crate::thermal::Grid>,
    thermal_links: Vec<(usize, usize, f64)>,
    x: Vec<f64>,
    latest: BTreeMap<String, ComponentReading>,
    events: Vec<SimulationEvent>,
    warnings: Vec<String>,
    time: f64,
    steps: u32,
    dt: f64,
    max_dt: f64,
    linear: LinearSolver,
    matrix: StampMatrix,
    rhs: Vec<f64>,
    branches: Vec<(f64, f64)>,
    scheduled: Vec<SimulationStimulus>,
    next_stimulus: usize,
    waves: BTreeMap<String, SourceWaveform>,
    faults: BTreeMap<String, String>,
    failure_dose: BTreeMap<String, f64>,
    discontinuity: Option<SimulationSample>,
}
impl Circuit {
    pub fn new(p: &ProjectSnapshot, s: &SimulationSettings) -> DomainResult<Self> {
        Self::with_programs(p, s, &[], false)
    }
    pub fn with_programs(
        p: &ProjectSnapshot,
        s: &SimulationSettings,
        programs: &[String],
        machine: bool,
    ) -> DomainResult<Self> {
        Self::build(
            p,
            s,
            programs,
            machine,
            &AtomicBool::new(false),
            &mut Budget::interactive(),
        )
    }
    pub(super) fn build(
        p: &ProjectSnapshot,
        s: &SimulationSettings,
        programs: &[String],
        machine: bool,
        cancel: &AtomicBool,
        budget: &mut Budget,
    ) -> DomainResult<Self> {
        validate_project(p)?;
        validate_settings(s)?;
        if cancel.load(Ordering::Relaxed) {
            return Err("Simulation annulée.".into());
        }
        if s.mode != "interactive" {
            return Err("Le mode détaillé nécessite le moteur ngspice.".into());
        }
        if p.nets.len() > 160 || p.components.len() > 250 {
            return Err("Le moteur interactif est limité à 160 réseaux et 250 composants. Utilisez une analyse native détaillée pour un circuit plus grand.".into());
        }
        let ground = p
            .nets
            .iter()
            .find(|n| n.name == "GND" || n.name == "0")
            .ok_or("Un réseau GND est nécessaire.")?;
        let mut nodes = BTreeMap::from([(ground.id.clone(), 0usize)]);
        for n in &p.nets {
            if n.id != ground.id {
                let i = nodes.len();
                nodes.insert(n.id.clone(), i);
            }
        }
        // Unused throws and switch poles retain internal nodes without inventing external connections.
        let mut open_terminals = BTreeMap::new();
        for c in &p.components {
            let kind = definition(p, &c.definition_id)?.kind.as_str();
            let optional = crate::devices::optional_pins(kind);
            for &pin in optional {
                if net_for(p, &c.id, pin).is_none() {
                    open_terminals.insert(
                        (c.id.clone(), pin.to_string()),
                        nodes.len() + open_terminals.len(),
                    );
                }
            }
        }
        let n = nodes.len() + open_terminals.len();
        if n > 160 {
            return Err(
                "Le moteur interactif est limité à 160 nœuds, bornes internes comprises.".into(),
            );
        }
        if n < 2 {
            return Err("Connectez une source et une charge avant de simuler.".into());
        }
        let node = |c: &str, pin: &str| {
            net_for(p, c, pin)
                .and_then(|n| nodes.get(&n.id))
                .copied()
                .or_else(|| {
                    open_terminals
                        .get(&(c.to_string(), pin.to_string()))
                        .copied()
                })
        };
        let grid = crate::thermal::Grid::new(p, s.ambient);
        let mut elements = vec![];
        let mut benches = vec![];
        let mut warnings=vec!["Modèles génériques : thermique RC estimée ; les parasites présents sont ceux du profil déclaré.".into()];
        for c in &p.components {
            let d = definition(p, &c.definition_id)?;
            if d.electrical_model == "geometry" {
                return Err(format!(
                    "{} ({}) n’a pas de modèle compatible avec le moteur interactif.",
                    c.reference, d.name
                ));
            }
            if d.kind == "connector" {
                continue;
            }
            if d.kind == "mcu" {
                let conductance = 1. / crate::physics::BENCH_OUTPUT_OHM;
                let voltage = value(c, "logicVoltage", 3.3);
                let named = |name: &str| {
                    d.pins
                        .iter()
                        .filter(|pin| pin.name == name)
                        .find_map(|pin| node(&c.id, &pin.id))
                };
                let g = named("GND").ok_or("La masse ESP32 doit être connectée.")?;
                let running_program = programs.contains(&c.id)
                    || p.simulation_recipe
                        .as_ref()
                        .and_then(|r| r.firmware.as_ref())
                        .is_some_and(|b| b.mode == "program" && b.component_id == c.id);
                if !machine && crate::catalog::bench_supplies_logic(p, c) {
                    if let Some(v) = named("3V3") {
                        benches.push((v, g, voltage, false, conductance));
                        warnings.push(format!(
                            "{} fournit le réseau 3V3 via l’alimentation USB virtuelle du banc.",
                            c.reference
                        ));
                    }
                }
                if machine {
                    warnings.push("ESP32 exécuté en temps virtuel dans le montage.".into());
                } else if running_program {
                    warnings.push("Le programme ESP32 s’exécute en temps virtuel avec les périphériques GPIO, ADC, LEDC et UART.".into());
                } else if let Some(v) = named("IO23") {
                    benches.push((v, g, voltage, true, conductance));
                    warnings.push(
                        "Le banc pilote la sortie PWM de l’ESP32 sans exécuter le firmware.".into(),
                    );
                } else {
                    warnings
                        .push("Le banc simule la carte ESP32 sans exécuter le firmware.".into());
                }
                continue;
            }
            if crate::devices::pins(&d.kind).is_none()
                && ![
                    "resistor",
                    "thermistor",
                    "photoresistor",
                    "capacitor",
                    "inductor",
                    "crystal",
                    "source",
                    "source_ac",
                    "current_source",
                    "diode",
                    "zener",
                    "led",
                    "mosfet",
                    "fuse",
                    "switch",
                    "tvs",
                    "ptc",
                    "motor",
                ]
                .contains(&d.kind.as_str())
            {
                return Err(format!(
                    "{} ({}) n’a pas de modèle compatible avec le moteur interactif.",
                    c.reference, d.name
                ));
            }
            let ports = if let Some(pins) = crate::devices::pins(&d.kind) {
                pins.iter()
                    .map(|pin| {
                        node(&c.id, pin)
                            .ok_or_else(|| format!("{}.{} n’est pas connecté.", c.reference, pin))
                    })
                    .collect::<DomainResult<Vec<_>>>()?
            } else {
                vec![]
            };
            let (ap, bp) = if d.kind == "mosfet" {
                ("2", "3")
            } else {
                ("1", "2")
            };
            let (a, b) = if ports.len() >= 2 {
                (ports[0], ports[1])
            } else {
                (
                    node(&c.id, ap)
                        .ok_or_else(|| format!("{}.{} n’est pas connecté.", c.reference, ap))?,
                    node(&c.id, bp)
                        .ok_or_else(|| format!("{}.{} n’est pas connecté.", c.reference, bp))?,
                )
            };
            let gate = if d.kind == "mosfet" {
                Some(node(&c.id, "1").ok_or("Grille MOSFET non connectée")?)
            } else {
                None
            };
            let mut instance = c.clone();
            if d.package.is_some() && matches!(d.kind.as_str(), "diode" | "led" | "mosfet") {
                instance.values.insert("__physical".into(), 1.);
            }
            elements.push(Element {
                c: std::sync::Arc::new(instance),
                d: std::sync::Arc::new(d.clone()),
                a,
                b,
                gate,
                ports,
                device_memory: crate::devices::Memory {
                    battery_reversed: s.fault == "reverse",
                    ..Default::default()
                },
                temperature: s.ambient,
                stored: 0.,
                motional_voltage: 0.,
                motional_current: 0.,
                board_energy: 0.,
                thermal_board: grid.as_ref().map(|_| 0),
                lands: grid
                    .as_ref()
                    .map(|g| std::sync::Arc::from(g.contacts(c, d)))
                    .unwrap_or_default(),
                gate_voltage: 0.,
                omega: 0.,
                mechanical_stop: false,
                imposed_speed: None,
                dose: 0.,
                open: false,
                warned: false,
            });
        }
        // A USB-powered module can be the circuit's only supply. A PWM
        // stimulus alone or a shorted rail is not a DC bench supply.
        let bench_power = benches.iter().any(|&(a, b, _, pwm, _)| !pwm && a != b);
        if !bench_power
            && !elements.iter().any(|e| {
                [
                    "source",
                    "source_ac",
                    "current_source",
                    "battery",
                    "solar_panel",
                ]
                .contains(&e.d.kind.as_str())
            })
        {
            return Err("Ajoutez une source électrique.".into());
        }
        let mut reachable = vec![false; n];
        reachable[0] = true;
        let connections: Vec<_> = elements
            .iter()
            .flat_map(|e| {
                if e.ports.is_empty() {
                    vec![(e.a, e.b)]
                } else {
                    crate::devices::connections(&e.d.kind)
                        .iter()
                        .map(|&(a, b)| (e.ports[a], e.ports[b]))
                        .collect()
                }
            })
            .chain(benches.iter().map(|b| (b.0, b.1)))
            .collect();
        loop {
            let mut changed = false;
            for &(a, b) in &connections {
                if reachable[a] && !reachable[b] {
                    reachable[b] = true;
                    changed = true;
                }
                if reachable[b] && !reachable[a] {
                    reachable[a] = true;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        // Entirely unused DIP poles can float internally. Every external net still needs a path.
        if reachable.iter().take(nodes.len()).any(|v| !*v) {
            return Err(
                "Circuit flottant : un réseau n’a aucun chemin électrique vers GND.".into(),
            );
        }
        let thermal_links: Vec<_> = p
            .thermal_links
            .iter()
            .map(|l| -> DomainResult<_> {
                let a = elements
                    .iter()
                    .position(|e| e.c.id == l.from)
                    .ok_or("Modèle thermique de liaison absent")?;
                let b = elements
                    .iter()
                    .position(|e| e.c.id == l.to)
                    .ok_or("Modèle thermique de liaison absent")?;
                Ok((a, b, l.resistance))
            })
            .collect::<DomainResult<_>>()?;
        let mut dt = (s.duration / 1000.).min(0.01);
        if let Some(maximum) = s.max_time_step {
            dt = dt.min(maximum);
        }
        if s.fault == "short" {
            dt = dt.min(0.0001);
        }
        if benches.iter().any(|b| b.3) && s.duty > 0. && s.duty < 1. {
            dt = dt.min(1. / s.frequency / 32.);
        }
        for e in &elements {
            if e.d.kind == "source_ac" {
                dt = dt.min(1. / value(&e.c, "frequency", 50.) / 64.);
            }
            if e.d.kind == "battery" {
                warnings.push(format!("{} : pile/batterie à OCV/SOC estimée et capacité en coulombs. Sans chargeur, BMS, vieillissement ou qualification d’autonomie ; l’analyse s’arrête hors du domaine de charge.", e.c.reference));
            }
        }
        if elements.iter().any(|e| e.d.kind == "timer") {
            warnings.push(format!("555 : bascule évaluée sur le dernier état convergé, avec une résolution de {dt:.9} s. Choisissez un pas nettement inférieur aux durées des impulsions ; les fronts restent quantifiés au pas."));
        }
        if elements
            .iter()
            .any(|e| e.d.kind == "opto" && dt > value(&e.c, "responseTime", 1e-5) / 8.)
        {
            warnings.push("Optocoupleur : le pas dépasse un huitième de la constante de réponse d’au moins une pièce. Réduisez le pas maximal pour observer ses fronts ; le régime établi reste distinct de cette résolution temporelle.".into());
        }

        let recipe = p.simulation_recipe.clone().unwrap_or_default();
        validate_recipe(p, &recipe)?;
        let mut scheduled = recipe.stimuli;
        scheduled.sort_by(|a, b| a.time().total_cmp(&b.time()));
        let mut max_dt = s.max_time_step.unwrap_or(0.05).min(0.1);
        if elements.iter().any(|e| e.d.kind == "timer") {
            max_dt = max_dt.min(dt);
        }
        for e in &elements {
            if e.d.kind == "crystal" {
                let limit = 1. / (24. * crate::physics::crystal_series_hz(&e.c, e.temperature));
                if s.duration / limit > 150000. {
                    return Err(format!(
                        "{} : réduisez la durée à {:.6} s pour résoudre la résonance du quartz ou utilisez ngspice.",
                        e.c.reference,
                        150000. * limit
                    ));
                }
                max_dt = max_dt.min(limit);
                dt = dt.min(limit);
            }
            if e.d.kind == "opto" {
                max_dt = max_dt.min(value(&e.c, "responseTime", 1e-5) / 8.);
            }
        }
        let count = elements.len();
        if p.world.as_ref().is_some_and(|w| !w.objects.is_empty()) {
            max_dt = max_dt.min(0.01);
        }
        // Start regulated rails near their nominal point. A saturated constant-current
        // buck feeding only CMOS inputs otherwise has an almost singular first tangent.
        // This is a Newton guess, never an imposed voltage source.
        let mut initial_x = vec![0.; n];
        for e in &elements {
            if e.d.kind == "source" {
                initial_x[e.a] = initial_x[e.b] + value(&e.c, "voltage", 0.);
            }
        }
        for &(a, b, v, pwm, _) in &benches {
            if !pwm {
                initial_x[a] = initial_x[b] + v;
            }
        }
        for e in &elements {
            if e.d.kind == "buck" {
                initial_x[e.ports[2]] = initial_x[e.ports[3]]
                    + (initial_x[e.ports[0]]
                        - initial_x[e.ports[1]]
                        - value(&e.c, "dropoutVoltage", 0.5))
                    .clamp(0., value(&e.c, "outputVoltage", 5.));
            }
        }
        let mut circuit = Self {
            bus: elements
                .iter()
                .enumerate()
                .filter(|(_, e)| {
                    crate::peripherals::pins(&e.d.kind).is_some() && e.d.kind != "hc595"
                })
                .map(|(i, e)| {
                    (
                        i,
                        crate::peripherals_bus::Target::new(crate::peripherals::family(&e.d.kind)),
                    )
                })
                .collect(),
            world: crate::world::Runtime::new(p),
            matrix: StampMatrix::new(n, &elements, &benches),
            rhs: vec![0.; n],
            branches: vec![(0., 0.); count],
            project: p.clone(),
            settings: s.clone(),
            elements,
            fixed_benches: benches.len(),
            pin_drives: BTreeMap::new(),
            benches,
            nodes,
            thermal_links,
            grids: grid.into_iter().collect(),
            x: initial_x,
            latest: BTreeMap::new(),
            events: vec![],
            warnings,
            time: 0.,
            steps: 0,
            dt: dt.max(1e-9),
            max_dt,
            linear: LinearSolver::new(n),
            scheduled,
            next_stimulus: 0,
            waves: BTreeMap::new(),
            faults: BTreeMap::new(),
            failure_dose: BTreeMap::new(),
            discontinuity: None,
        };
        circuit.apply_due()?;
        circuit.raw_step(0., 0, true, cancel, budget)?;
        Ok(circuit)
    }
    pub fn add_motor_load(
        &mut self,
        id: &str,
        inertia: f64,
        friction: f64,
        blocked: bool,
    ) -> DomainResult<()> {
        let e = self
            .elements
            .iter_mut()
            .find(|e| e.c.id == id && e.d.kind == "motor")
            .ok_or("La liaison doit être entraînée par un moteur CC")?;
        *std::sync::Arc::make_mut(&mut e.c)
            .values
            .entry("inertia".into())
            .or_default() += inertia;
        *std::sync::Arc::make_mut(&mut e.c)
            .values
            .entry("friction".into())
            .or_default() += friction;
        self.motor_stop(id, blocked);
        Ok(())
    }
    pub fn set_motor_speed(&mut self, id: &str, speed: f64) {
        if let Some(e) = self
            .elements
            .iter_mut()
            .find(|e| e.c.id == id && e.d.kind == "motor")
        {
            e.imposed_speed = Some(speed);
            e.omega = speed;
        }
    }
    pub fn motor_torque(&self, id: &str) -> Option<f64> {
        self.elements
            .iter()
            .find(|e| e.c.id == id && e.d.kind == "motor" && e.d.package.is_some())
            .map(|e| shaft_constant(e) * e.stored)
    }
    pub fn motor_stop(&mut self, id: &str, blocked: bool) {
        if let Some(e) = self.elements.iter_mut().find(|e| e.c.id == id) {
            e.mechanical_stop = blocked;
            if blocked {
                e.omega = 0.
            }
        }
    }
    pub fn take_discontinuity(&mut self) -> Option<SimulationSample> {
        self.discontinuity.take()
    }
    pub fn settings(&self) -> &SimulationSettings {
        &self.settings
    }
    pub fn parameters(&self) -> BTreeMap<String, BTreeMap<String, f64>> {
        self.elements
            .iter()
            .map(|e| {
                (
                    e.c.id.clone(),
                    e.c.values
                        .iter()
                        .filter(|(k, _)| !k.starts_with("__"))
                        .map(|(k, v)| (k.clone(), *v))
                        .collect(),
                )
            })
            .collect()
    }
    pub fn time(&self) -> f64 {
        self.time
    }
    pub fn steps(&self) -> u32 {
        self.steps
    }
    pub fn duration(&self) -> f64 {
        self.settings.duration
    }
    pub fn revision(&self) -> u32 {
        self.project.revision
    }
    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }
    pub fn events(&self) -> &[SimulationEvent] {
        &self.events
    }
    pub fn node_count(&self) -> usize {
        self.x.len()
    }
    pub(super) fn minimum_work(&self) -> u64 {
        let n = self.node_count();
        (5 * self.matrix.entries + 2 * n * n.div_ceil(64)) as u64
    }
    pub(super) fn minimum_steps(&self) -> u64 {
        let mut interval = self.max_dt;
        // A running bench waveform must stop at least once per cycle.
        // A scheduled PWM change can remove that lower bound.
        if self.benches.iter().any(|b| b.3)
            && self.settings.duty > 0.
            && self.settings.duty < 1.
            && !self.scheduled[self.next_stimulus..]
                .iter()
                .any(|s| matches!(s, SimulationStimulus::Bench { .. }))
        {
            interval = interval.min(1. / self.settings.frequency);
        }
        let intervals = ((self.settings.duration - 1e-12) / interval).ceil() as u64;
        intervals.saturating_mul(2)
    }
    pub(super) fn probe_limits(&self, probe: &Probe) -> DomainResult<(f64, f64)> {
        let before = self.discontinuity.as_ref();
        match probe {
            Probe::Component {
                component_id,
                quantity,
            } => {
                let reading = |readings: &BTreeMap<String, ComponentReading>| {
                    crate::probes::reading_value(
                        readings
                            .get(component_id)
                            .ok_or("Composant sans mesure dans ce moteur")?,
                        quantity,
                    )
                };
                let right = reading(&self.latest)?;
                let left = before
                    .map(|s| reading(&s.readings))
                    .transpose()?
                    .unwrap_or(right);
                Ok((left, right))
            }
            Probe::Voltage { positive, negative } => {
                let right = self.x[self.nodes[positive]] - self.x[self.nodes[negative]];
                let left = before
                    .map(|s| s.nodes[positive] - s.nodes[negative])
                    .unwrap_or(right);
                Ok((left, right))
            }
        }
    }
    pub fn board_field(&self) -> Option<BoardTemperature> {
        match self.grids.as_slice() {
            [board] => Some(board.field()),
            _ => None,
        }
    }
    /// An electrical assembly shares a nodal solve. Each actual PCB retains its own copper,
    /// geometry and temperatures, even when two placements use the same design and coordinates.
    pub fn attach_thermal_board(
        &mut self,
        pcb: &ProjectSnapshot,
        ids: &BTreeMap<String, String>,
    ) -> DomainResult<()> {
        let Some(grid) = crate::thermal::Grid::new(pcb, self.settings.ambient) else {
            return Ok(());
        };
        let index = self.grids.len();
        for c in &pcb.components {
            let flat_id = ids
                .get(&c.id)
                .ok_or("Composant de carte absent du montage")?;
            if let Some(e) = self.elements.iter_mut().find(|e| &e.c.id == flat_id) {
                e.thermal_board = Some(index);
                e.lands = grid.contacts(c, definition(pcb, &c.definition_id)?).into();
            }
        }
        self.grids.push(grid);
        Ok(())
    }
    pub fn snapshot(&self) -> SimulationSample {
        SimulationSample {
            board_field: None,
            ambient: Some(self.settings.ambient),
            world: self.world.frame(),
            time: self.time,
            readings: self.latest.clone(),
            nodes: self
                .nodes
                .iter()
                .map(|(id, i)| (id.clone(), self.x[*i]))
                .collect(),
        }
    }
    fn raw_step(
        &mut self,
        dt: f64,
        step: usize,
        initial: bool,
        cancel: &AtomicBool,
        budget: &mut Budget,
    ) -> DomainResult<()> {
        let time = self.time + dt;
        self.apply_drives(time, dt)?;
        let world_drives = self.world.prepare(dt, time);
        for e in &mut self.elements {
            if let Some(values) = world_drives.get(&e.c.id) {
                let c = std::sync::Arc::make_mut(&mut e.c);
                for (key, value) in values {
                    c.values.insert(key.clone(), *value);
                }
            }
        }
        let n = self.x.len();
        let elements = &mut self.elements;
        let benches = &self.benches;
        let x = &mut self.x;
        let s = &self.settings;
        let thermal_links = &self.thermal_links;
        let events = &mut self.events;
        let linear = &mut self.linear;
        let step = if initial { 0 } else { step.max(1) };
        if step > 0 && dt > 0. {
            for e in elements.iter_mut() {
                if e.d.kind == "timer" {
                    let previous: Vec<_> = e.ports.iter().map(|&i| x[i]).collect();
                    e.device_memory = crate::devices::advance_discrete(
                        &e.d.kind,
                        &e.c,
                        &previous,
                        e.device_memory,
                    );
                }
            }
        }
        let branches = &mut self.branches;
        let matrix = &mut self.matrix;
        let rhs = &mut self.rhs;
        // Clear and check only structural entries. All trial assemblies,
        // including rejected line-search candidates, consume work.
        let evaluation =
            (2 * matrix.entries + elements.len() + benches.len() + matrix.columns[0].len()) as u64;
        budget.consume(0, evaluation)?;
        assemble_into(
            elements, benches, x, s, dt, time, step, matrix, rhs, branches,
        );
        let mut residual = matrix.residual_norm(rhs, x);
        let mut converged = false;
        for iteration in 0..64 {
            if cancel.load(Ordering::Relaxed) {
                return Err("Simulation annulée.".into());
            }
            let raw = linear.solve_stamped(matrix, rhs, budget)?;
            let mut next = raw.clone();
            // The accepted trial's Jacobian and branch values are already
            // exactly those needed by the next Newton iteration.
            let mut fraction = 1.;
            for reduction in 0..=24 {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Simulation annulée.".into());
                }
                if next.iter().any(|v| !v.is_finite()) {
                    return Err("Le solveur a produit une tension non finie.".into());
                }
                budget.consume(0, evaluation)?;
                assemble_into(
                    elements, benches, &next, s, dt, time, step, matrix, rhs, branches,
                );
                let trial = matrix.residual_norm(rhs, &next);
                if iteration == 0 || residual <= 1e-9 || trial < residual || reduction == 24 {
                    residual = trial;
                    break;
                }
                fraction *= 0.5;
                for i in 0..n {
                    next[i] = x[i] + fraction * (raw[i] - x[i]);
                }
            }
            let delta = next
                .iter()
                .zip(x.iter())
                .map(|(a, b)| (a - b).abs())
                .fold(0., f64::max);
            *x = next;
            if delta < 1e-7 && residual < 1e-7 {
                converged = true;
                break;
            }
        }
        if !converged {
            return Err(format!(
                "Convergence impossible à {time:.6} s. Vérifiez sources, polarités et paramètres."
            ));
        }
        let record = true;
        let mut readings = BTreeMap::new();
        let mut powers = vec![0.; elements.len()];
        for (i, e) in elements.iter_mut().enumerate() {
            let (g, j) = branches[i];
            let v = x[e.a] - x[e.b];
            let device = if e.ports.is_empty()
                || e.open
                || value(&e.c, "__open", 0.) > 0.
                || value(&e.c, "__short", 0.) > 0.
            {
                None
            } else {
                let voltages: Vec<_> = e.ports.iter().map(|&i| x[i]).collect();
                Some(crate::devices::evaluate(
                    &e.d.kind,
                    &e.c,
                    &voltages,
                    dt,
                    step == 0,
                    e.device_memory,
                ))
            };
            let current = device.as_ref().map(|d| d.current).unwrap_or(g * v + j);
            let v = device.as_ref().map(|d| d.voltage).unwrap_or(v);
            if let Some(device) = &device {
                e.device_memory = device.memory;
            }
            if e.d.kind == "battery" {
                let soc = e.device_memory.battery_soc.unwrap_or(1.);
                let chemical_current = current * if s.fault == "reverse" { -1. } else { 1. };
                if chemical_current < -1e-8 && value(&e.c, "rechargeable", 0.) < 0.5 {
                    return Err(format!(
                        "{} : recharge forcée d’une pile primaire à {time:.6} s ; ce comportement n’est pas modélisé.",
                        e.c.reference
                    ));
                }
                if soc < -1e-9 || (soc <= 0. && chemical_current > 1e-8) {
                    return Err(format!(
                        "{} : capacité de pile/batterie épuisée à {time:.6} s. Réduisez la durée ou la charge ; aucune protection de coupure n’est implicite.",
                        e.c.reference
                    ));
                }
                if soc > 1. + 1e-9 || (soc >= 1. && chemical_current < -1e-8) {
                    return Err(format!(
                        "{} : surcharge de batterie à {time:.6} s ; ajoutez un chargeur adapté ou réduisez la durée.",
                        e.c.reference
                    ));
                }
            }
            if !current.is_finite() || current.abs() > 1e6 {
                return Err("Valeur électrique non finie ou hors limites numériques.".into());
            }
            let mut power = device
                .as_ref()
                .map(|d| d.power)
                .unwrap_or((v * current).max(0.));
            if e.d.kind == "source" || e.d.kind == "source_ac" {
                power = current.powi(2) * value(&e.c, "internalResistance", 0.05);
            }
            if e.d.kind == "capacitor" {
                power = current.powi(2) * value(&e.c, "esr", 0.1);
                if step > 0 && dt > 0. {
                    e.stored = v - current * value(&e.c, "esr", 0.1);
                }
            }
            if e.d.kind == "crystal" {
                if dt > 0. {
                    let (g, j, internal) = crystal_branch(e, dt, v);
                    e.motional_current = g * v + j;
                    e.motional_voltage = internal;
                    e.stored = v;
                }
                power = e.motional_current.powi(2) * value(&e.c, "motionalResistance", 35000.);
            }
            if e.d.kind == "inductor" {
                power = current.powi(2) * value(&e.c, "resistance", 0.2);
                if step > 0 && dt > 0. {
                    e.stored = current;
                }
            }
            if e.d.kind == "motor" {
                let kt = shaft_constant(e);
                power = current.powi(2) * value(&e.c, "resistance", 4.);
                if step > 0 && dt > 0. {
                    let inertia = value(&e.c, "inertia", 0.00002);
                    e.omega = if let Some(speed) = e.imposed_speed {
                        speed
                    } else if e.mechanical_stop
                        || s.fault == "stall"
                        || value(&e.c, "__stall", 0.) > 0.
                    {
                        0.
                    } else {
                        (inertia * e.omega + dt * (kt * current - value(&e.c, "loadTorque", 0.)))
                            / (inertia + dt * value(&e.c, "friction", 0.00001))
                    };
                    e.stored = current;
                }
                power += value(&e.c, "friction", 0.00001) * e.omega.powi(2)
                    + ((value(&e.c, "motorConstant", 0.02) - kt) * current * e.omega).max(0.);
            }
            let mut gate_current = 0.;
            if let Some(gate) = e.gate {
                let capacitance = value(&e.c, "gateCapacitance", 0.);
                if capacitance > 0. && value(&e.c, "__physical", 0.) > 0. {
                    gate_current = (x[gate] - x[e.b] - e.gate_voltage) / (dt / capacitance + 0.1);
                    power += gate_current * gate_current * 0.1;
                    if dt > 0. {
                        e.gate_voltage += gate_current * dt / capacitance;
                    }
                }
            }
            powers[i] = power;
            if e.d.kind == "fuse" && !e.open && step > 0 {
                let rated = value(&e.c, "ratedCurrent", 1.5);
                e.dose = (e.dose + (current * current - rated * rated) * dt).max(0.);
                if e.dose >= value(&e.c, "i2t", 1.) {
                    e.open = true;
                    events.push(SimulationEvent {
                        time,
                        component_id: e.c.id.clone(),
                        kind: "fuse-open".into(),
                        message: format!("{} ouvert : seuil I²t du modèle atteint.", e.c.reference),
                    });
                }
            }
            if record {
                readings.insert(
                    e.c.id.clone(),
                    ComponentReading {
                        thermal_available: e.d.thermal.is_some(),
                        terminal_currents: if let Some(point) = &device {
                            crate::devices::pins(&e.d.kind)
                                .unwrap()
                                .iter()
                                .zip(point.currents)
                                .map(|(p, i)| (p.to_string(), i))
                                .collect()
                        } else {
                            if e.d.kind == "mosfet" {
                                BTreeMap::from([
                                    ("1".into(), gate_current),
                                    ("2".into(), current),
                                    ("3".into(), -current - gate_current),
                                ])
                            } else {
                                BTreeMap::from([("1".into(), current), ("2".into(), -current)])
                            }
                        },
                        current: if e.d.kind.starts_with("source") {
                            -current
                        } else {
                            current
                        },
                        voltage: v,
                        power,
                        temperature: e.temperature,
                        angular_velocity: if e.d.kind == "motor" {
                            Some(e.omega)
                        } else {
                            None
                        },
                        state_of_charge: if e.d.kind == "battery" {
                            e.device_memory.battery_soc.map(|soc| soc.clamp(0., 1.))
                        } else {
                            None
                        },
                        state: if value(&e.c, "__damaged", 0.) > 0. {
                            "damaged"
                        } else if ["source", "source_ac"].contains(&e.d.kind.as_str())
                            && current.abs() >= value(&e.c, "currentLimit", f64::INFINITY) * 0.999
                        {
                            "current-limited"
                        } else if e.open {
                            "open"
                        } else if e
                            .d
                            .thermal
                            .as_ref()
                            .is_some_and(|t| e.temperature > t.max_temperature)
                        {
                            "overheat"
                        } else {
                            "normal"
                        }
                        .into(),
                    },
                );
            }
        }
        if step > 0 && dt > 0. {
            for &(a, b, resistance) in thermal_links {
                exchange_elements(elements, a, b, resistance, dt / 2.);
            }
            for (i, e) in elements.iter_mut().enumerate() {
                if let Some(t) = &e.d.thermal {
                    let r = value(&e.c, "thermalResistance", t.resistance);
                    let c = value(&e.c, "thermalCapacity", t.capacity);
                    let board = e
                        .thermal_board
                        .and_then(|idx| self.grids.get(idx))
                        .map(|g| e.lands.iter().map(|(i, w)| g.local(*i) * w).sum::<f64>());
                    let sink = board.map_or(s.ambient, |local| (s.ambient + local) / 2.);
                    let old = e.temperature;
                    e.temperature = thermal_step(old, sink, powers[i], r, c, dt);
                    if let Some(local) = board {
                        let excess = (powers[i] * dt - c * (e.temperature - old)) * 0.5;
                        e.board_energy += excess + (sink - local) * dt / (2. * r);
                    }
                }
            }
            for &(a, b, resistance) in thermal_links.iter().rev() {
                exchange_elements(elements, a, b, resistance, dt / 2.);
            }
        }
        for e in elements.iter_mut() {
            if let Some(t) = &e.d.thermal {
                if e.temperature < t.max_temperature - 1. {
                    e.warned = false;
                }
                if e.temperature > t.max_temperature && !e.warned {
                    e.warned = true;
                    events.push(SimulationEvent {
                        time,
                        component_id: e.c.id.clone(),
                        kind: "overheat".into(),
                        message: format!(
                            "{} dépasse {:.0} °C — limite du modèle thermique estimé.",
                            e.c.reference, t.max_temperature
                        ),
                    });
                }
            }
            if let Some(reading) = readings.get_mut(&e.c.id) {
                reading.temperature = e.temperature;
                reading.state = if e.open {
                    "open"
                } else if e
                    .d
                    .thermal
                    .as_ref()
                    .is_some_and(|t| e.temperature > t.max_temperature)
                {
                    "overheat"
                } else if e.d.kind == "relay" {
                    if e.device_memory.relay_closed {
                        "energized"
                    } else {
                        "released"
                    }
                } else if e.d.kind == "timer" {
                    if e.device_memory.timer_high {
                        "high"
                    } else {
                        "low"
                    }
                } else {
                    "normal"
                }
                .into();
            }
        }

        self.latest = readings;
        for e in &self.elements {
            if crate::world::supported(&e.d.kind) {
                let ports: Vec<_> = e.ports.iter().map(|&i| self.x[i]).collect();
                self.world
                    .observe(&e.c.id, &ports, self.latest[&e.c.id].current, time)?;
            }
        }
        self.time = time;
        Ok(())
    }
}

impl Circuit {
    pub fn schedule(&mut self, mut input: SimulationStimulus) -> DomainResult<()> {
        validate_stimulus(&self.project, &input)?;
        if self.scheduled.len() >= 2048 {
            return Err("Au plus 2048 changements par essai".into());
        }
        if input.time() < self.time - 1e-9 {
            return Err("Une entrée ne peut pas modifier le passé de la simulation".into());
        }
        let time = input.time().max(self.time);
        match &mut input {
            SimulationStimulus::MoveObject { time: t, .. }
            | SimulationStimulus::Environment { time: t, .. }
            | SimulationStimulus::Bench { time: t, .. }
            | SimulationStimulus::Parameter { time: t, .. }
            | SimulationStimulus::Ambient { time: t, .. }
            | SimulationStimulus::Fault { time: t, .. }
            | SimulationStimulus::Source { time: t, .. } => *t = time,
        };
        self.scheduled.push(input);
        self.scheduled[self.next_stimulus..].sort_by(|a, b| a.time().total_cmp(&b.time()));
        let before = self.snapshot();
        let cursor = self.next_stimulus;
        self.apply_due()?;
        if self.next_stimulus != cursor {
            self.discontinuity = Some(before);
        }
        self.raw_step(
            0.,
            self.steps as usize,
            false,
            &AtomicBool::new(false),
            &mut Budget::interactive(),
        )?;
        Ok(())
    }
    fn apply_due(&mut self) -> DomainResult<()> {
        while self.next_stimulus < self.scheduled.len()
            && self.scheduled[self.next_stimulus].time() <= self.time + 1e-12
        {
            let input = self.scheduled[self.next_stimulus].clone();
            self.next_stimulus += 1;
            let (id, message) = match input {
                SimulationStimulus::MoveObject {
                    object_id,
                    position,
                    ..
                } => {
                    self.world.move_object(&object_id, position)?;
                    (object_id, "Objet physique déplacé".into())
                }
                SimulationStimulus::Environment { environment, .. } => {
                    self.world.environment(environment);
                    (String::new(), "Météo modifiée".into())
                }
                SimulationStimulus::Bench {
                    duty, frequency, ..
                } => {
                    self.settings.duty = duty;
                    self.settings.frequency = frequency;
                    (
                        String::new(),
                        format!("PWM du banc : {} % à {frequency} Hz", duty * 100.),
                    )
                }
                SimulationStimulus::Parameter {
                    component_id,
                    key,
                    value,
                    ..
                } => {
                    let e = self
                        .elements
                        .iter_mut()
                        .find(|e| e.c.id == component_id)
                        .ok_or("Ce paramètre n’est pas accessible dans le banc MCU")?;
                    std::sync::Arc::make_mut(&mut e.c)
                        .values
                        .insert(key.clone(), value);
                    self.world.parameter(&component_id, &key, value);
                    (component_id, format!("{key} = {value}"))
                }
                SimulationStimulus::Ambient { value, .. } => {
                    self.settings.ambient = value;
                    (String::new(), format!("Ambiante : {value} °C"))
                }
                SimulationStimulus::Fault {
                    component_id,
                    kind,
                    enabled,
                    ..
                } => {
                    if enabled {
                        self.faults.insert(component_id.clone(), kind.clone());
                    } else {
                        self.faults.remove(&component_id);
                    }
                    (
                        component_id,
                        format!(
                            "Défaut {kind} : {}",
                            if enabled { "actif" } else { "retiré" }
                        ),
                    )
                }
                SimulationStimulus::Source {
                    component_id,
                    waveform,
                    ..
                } => {
                    self.waves.insert(component_id.clone(), waveform);
                    (component_id, "Forme d’onde modifiée".into())
                }
            };
            self.events.push(SimulationEvent {
                time: self.time,
                component_id: id,
                kind: "input".into(),
                message,
            });
        }
        Ok(())
    }
    fn apply_drives(&mut self, time: f64, dt: f64) -> DomainResult<()> {
        let profiles = self.project.simulation_recipe.as_ref().map(|r| &r.physics);
        for e in &mut self.elements {
            if let Some(w) = self.waves.get(&e.c.id) {
                let c = std::sync::Arc::make_mut(&mut e.c);
                c.values.insert(
                    if e.d.kind == "current_source" {
                        "current"
                    } else {
                        "voltage"
                    }
                    .into(),
                    waveform(w, time, dt),
                );
                c.values.insert("__waveform".into(), 1.);
            }
            let fault = self.faults.get(&e.c.id).map(String::as_str);
            for kind in ["short", "open", "reverse", "stall"] {
                let key = format!("__{kind}");
                let damaged = e.c.values.contains_key("__damaged")
                    && profiles
                        .and_then(|p| p.get(&e.c.id))
                        .and_then(|p| p.failure.as_ref())
                        .is_some_and(|f| f.mode == kind);
                let value = if fault == Some(kind) || damaged {
                    1.
                } else {
                    0.
                };
                if e.c.values.get(&key).copied().unwrap_or(0.) != value {
                    std::sync::Arc::make_mut(&mut e.c).values.insert(key, value);
                }
            }
            if let Some(profile) = profiles.and_then(|r| r.get(&e.c.id)) {
                let c = std::sync::Arc::make_mut(&mut e.c);
                for (key, value) in &profile.parameters {
                    c.values.insert(key.clone(), *value);
                }
                c.values.insert(
                    "__physical".into(),
                    if profile.model == "engineering-v2" {
                        1.
                    } else {
                        0.
                    },
                );
            }
        }
        Ok(())
    }
    pub fn set_pin_voltage(&mut self, pin: &PinRef, voltage: Option<f64>) -> DomainResult<()> {
        self.set_drive(pin, voltage, false)
    }
    pub fn set_contact_voltage(&mut self, pin: &PinRef, voltage: f64) -> DomainResult<()> {
        self.set_drive(pin, Some(voltage), true)
    }
    fn set_drive(&mut self, pin: &PinRef, voltage: Option<f64>, contact: bool) -> DomainResult<()> {
        if voltage.is_some_and(|v| !v.is_finite() || !(-1. ..=6.).contains(&v)) {
            return Err("Tension de broche invalide".into());
        }
        let net = net_for(&self.project, &pin.component_id, &pin.pin_id)
            .ok_or("Broche non reliée au circuit")?;
        let node = *self.nodes.get(&net.id).ok_or("Réseau de broche absent")?;
        let ground = component_ground(&self.project, &pin.component_id)
            .and_then(|n| self.nodes.get(&n.id))
            .copied()
            .unwrap_or(0);
        let key = (pin.clone(), contact);
        if let Some(v) = voltage {
            self.matrix.pair(node, ground);
            self.pin_drives.insert(key, (node, ground, v, false, 0.04));
        } else {
            self.pin_drives.remove(&key);
        }
        self.benches.truncate(self.fixed_benches);
        self.benches.extend(self.pin_drives.values().copied());
        self.raw_step(
            0.,
            self.steps as usize,
            false,
            &AtomicBool::new(false),
            &mut Budget::interactive(),
        )
    }
    /// Native bus transactions resolve real circuit nets, addresses and power before ACK.
    pub fn i2c_event(
        &mut self,
        mcu: &str,
        sda: &str,
        scl: &str,
        address: u8,
        event: u16,
    ) -> DomainResult<u8> {
        let Some(sda_net) = net_for(&self.project, mcu, sda) else {
            return Ok(1);
        };
        let Some(scl_net) = net_for(&self.project, mcu, scl) else {
            return Ok(1);
        };
        if sda_net.id == scl_net.id {
            return Ok(1);
        }
        let mut selected = None;
        for (i, e) in self.elements.iter().enumerate() {
            let kind = e.d.kind.as_str();
            let (data, clock, addr) = if self.bus.contains_key(&i) {
                let ports = crate::peripherals::pins(kind).unwrap();
                let v = |n: usize| self.x[e.ports[n]] - self.x[e.ports[1]];
                let (low, high) = crate::peripherals::supply_range(kind);
                if !(low..=high).contains(&v(0)) {
                    continue;
                }
                let strap = |index: usize| {
                    let Some(net) = ports
                        .get(index)
                        .and_then(|p| net_for(&self.project, &e.c.id, p))
                    else {
                        return 0u8;
                    };
                    if net.id == sda_net.id {
                        2
                    } else if net.id == scl_net.id {
                        3
                    } else {
                        u8::from(v(index) > v(0) / 2.)
                    }
                };
                let addr = match crate::peripherals::family(kind) {
                    "ads1115" => 0x48 + strap(8),
                    "ina219" => 0x40 + strap(6) + 4 * strap(7),
                    "ds3231" => 0x68,
                    "bme280" => {
                        if kind == "bme280" && (!(1.2..=3.6).contains(&v(6)) || v(4) < v(6) * 0.7) {
                            continue;
                        }
                        if kind == "bme280_module"
                            && net_for(&self.project, &e.c.id, ports[4]).is_some()
                            && v(4) < v(0) * 0.7
                        {
                            continue;
                        }
                        0x76 + strap(5).min(1)
                    }
                    _ => continue,
                };
                (ports[2], ports[3], addr)
            } else if ["lcd_i2c", "oled_i2c"].contains(&kind) {
                ("3", "4", value(&e.c, "address", 39.) as u8)
            } else {
                continue;
            };
            if addr == address
                && net_for(&self.project, &e.c.id, data).is_some_and(|n| n.id == sda_net.id)
                && net_for(&self.project, &e.c.id, clock).is_some_and(|n| n.id == scl_net.id)
            {
                if selected.replace(i).is_some() {
                    return Err(format!(
                        "Collision I²C à l’adresse 0x{address:02x} sur ce bus."
                    ));
                }
            }
        }
        let Some(i) = selected else { return Ok(1) };
        let e = &self.elements[i];
        if let Some(target) = self.bus.get_mut(&i) {
            target.event(&e.d.kind, event, self.time)
        } else {
            self.world.i2c(&e.c.id, event, self.time)
        }
    }
    fn boundary(&self, until: f64) -> f64 {
        let mut end = until.min(self.time + self.max_dt);
        end = end.min(self.world.next_edge(self.time));
        if let Some(input) = self.scheduled.get(self.next_stimulus) {
            end = end.min(input.time());
        }
        for wave in self.waves.values() {
            end = end.min(next_edge(wave, self.time));
        }
        if self.benches.iter().any(|b| b.3) && self.settings.duty > 0. && self.settings.duty < 1. {
            let period = 1. / self.settings.frequency;
            // Use the same edge tolerance as the comparison below. A time
            // one ulp below an integer period must not skip the next pulse.
            let cycle = ((self.time + 1e-12) / period).floor();
            for edge in [(cycle + self.settings.duty) * period, (cycle + 1.) * period] {
                if edge > self.time + 1e-12 {
                    end = end.min(edge);
                }
            }
        }
        for e in &self.elements {
            if e.d.kind == "source_ac" && !self.waves.contains_key(&e.c.id) {
                end = end.min(self.time + 1. / value(&e.c, "frequency", 50.) / 32.);
            }
        }
        for e in &self.elements {
            if e.d.kind == "relay" {
                let v = (self.x[e.a] - self.x[e.b]).abs();
                let request = if e.device_memory.relay_closed {
                    v < value(&e.c, "dropoutVoltage", 1.5)
                } else {
                    v >= value(&e.c, "pickupVoltage", 3.5)
                };
                if request {
                    let delay = value(
                        &e.c,
                        if e.device_memory.relay_closed {
                            "releaseTime"
                        } else {
                            "operateTime"
                        },
                        if e.device_memory.relay_closed {
                            0.003
                        } else {
                            0.005
                        },
                    );
                    let remain = delay - e.device_memory.relay_elapsed;
                    if remain > 1e-10 {
                        end = end.min(self.time + remain);
                    }
                }
            }
        }
        for e in &self.elements {
            if e.d.kind == "fuse" && !e.open {
                if let Some(r) = self.latest.get(&e.c.id) {
                    let rate = r.current * r.current - value(&e.c, "ratedCurrent", 1.5).powi(2);
                    if rate > 0. {
                        let remain = (value(&e.c, "i2t", 1.) - e.dose) / rate;
                        if remain > 1e-10 {
                            end = end.min(self.time + remain);
                        }
                    }
                }
            }
        }
        end
    }
    /// One accepted interval, using backward-Euler step doubling to estimate local error.
    pub fn advance_step(&mut self, until: f64, cancel: &AtomicBool) -> DomainResult<bool> {
        self.advance_with_budget(until, cancel, &mut Budget::interactive())
    }
    pub(super) fn advance_with_budget(
        &mut self,
        until: f64,
        cancel: &AtomicBool,
        budget: &mut Budget,
    ) -> DomainResult<bool> {
        if until <= self.time + 1e-12 {
            return Ok(false);
        }
        if !until.is_finite() || until > 3600. {
            return Err("Horizon de simulation invalide".into());
        }
        budget.check(2, 0)?;
        if u64::from(self.steps) + 2 > Budget::PER_RUN {
            budget.exhausted = true;
            return Err(Budget::OVERFLOW.into());
        }
        self.discontinuity = None;
        self.apply_due()?;
        let end = self.boundary(until);
        let mut dt = self.dt.min(end - self.time).max(1e-12);
        let original = self.elements.clone();
        let original_world = self.world.clone();
        let original_x = self.x.clone();
        let original_time = self.time;
        let original_events = self.events.len();
        let original_latest = self.latest.clone();
        for attempt in 0..24 {
            if cancel.load(Ordering::Relaxed) {
                return Err("Simulation annulée.".into());
            }
            self.elements.clone_from(&original);
            self.world.clone_from(&original_world);
            self.x.clone_from(&original_x);
            self.time = original_time;
            self.events.truncate(original_events);
            let full = self
                .raw_step(dt, self.steps as usize + 1, false, cancel, budget)
                .map(|_| (self.elements.clone(), self.x.clone(), self.world.clone()));
            self.elements.clone_from(&original);
            self.world.clone_from(&original_world);
            self.x.clone_from(&original_x);
            self.time = original_time;
            self.events.truncate(original_events);
            let half = self
                .raw_step(dt / 2., self.steps as usize + 1, false, cancel, budget)
                .and_then(|_| {
                    self.raw_step(dt / 2., self.steps as usize + 2, false, cancel, budget)
                });
            let error = if let (Ok((elements, voltages, world)), Ok(())) = (&full, &half) {
                let mut error = self.world.error(world);
                for (a, b) in self.x.iter().zip(voltages) {
                    error = error.max((a - b).abs() / (1e-5 + 1e-3 * a.abs().max(b.abs())));
                }
                for (a, b) in self.elements.iter().zip(elements) {
                    for (a, b, tolerance) in [
                        (a.stored, b.stored, 1e-6),
                        (a.gate_voltage, b.gate_voltage, 1e-6),
                        (a.temperature, b.temperature, 0.05),
                        (a.omega, b.omega, 1e-4),
                    ] {
                        error =
                            error.max((a - b).abs() / (tolerance + 1e-3 * a.abs().max(b.abs())));
                    }
                }
                error
            } else {
                f64::INFINITY
            };
            if error <= 1. || (dt <= 1e-9 && half.is_ok()) {
                budget.consume(2, 0)?;
                self.time = original_time + dt;
                if (until - self.time).abs() < 1e-12 {
                    self.time = until;
                } else if (end - self.time).abs() < 1e-12 {
                    self.time = end;
                }
                for (&i, target) in &mut self.bus {
                    let e = &self.elements[i];
                    let v: Vec<_> = e.ports.iter().map(|&n| self.x[n]).collect();
                    target.advance(&e.d.kind, &e.c, &v, self.settings.ambient, self.time, dt);
                }
                if !self.grids.is_empty() {
                    for e in &mut self.elements {
                        if let Some(idx) = e.thermal_board {
                            let q = std::mem::take(&mut e.board_energy);
                            for &(i, w) in e.lands.iter() {
                                self.grids[idx].deposit(i, q * w);
                            }
                        }
                    }
                    for grid in &mut self.grids {
                        grid.advance(dt, self.settings.ambient);
                    }
                }
                self.steps += 2;
                self.dt = (dt
                    * (if error < 0.1 {
                        2.
                    } else if error > 0.8 {
                        0.8
                    } else {
                        1.2
                    }))
                .clamp(1e-9, self.max_dt);
                let mut changed = end - self.time < 1e-12
                    && (self.waves.values().any(|w| {
                        matches!(w, SourceWaveform::Pulse { .. })
                            && waveform(w, self.time, dt) != waveform(w, self.time, 0.)
                    }) || self.benches.iter().any(|b| b.3)
                        && pwm_on(&self.settings, self.time, dt)
                            != pwm_on(&self.settings, self.time, 0.));
                if let Some(recipe) = &self.project.simulation_recipe {
                    for e in &mut self.elements {
                        if let Some(failure) =
                            recipe.physics.get(&e.c.id).and_then(|p| p.failure.as_ref())
                        {
                            let dose = self.failure_dose.entry(e.c.id.clone()).or_default();
                            if e.temperature >= failure.temperature {
                                *dose += dt;
                            } else {
                                *dose = 0.;
                            }
                            if *dose >= failure.exposure && !e.c.values.contains_key("__damaged") {
                                let c = std::sync::Arc::make_mut(&mut e.c);
                                c.values.insert("__damaged".into(), 1.);
                                c.values.insert(format!("__{}", failure.mode), 1.);
                                if failure.mode == "open" {
                                    e.open = true;
                                }
                                self.events.push(SimulationEvent {
                                    time: self.time,
                                    component_id: e.c.id.clone(),
                                    kind: "damage".into(),
                                    message: format!(
                                        "{} : dommage {} selon le profil {}{}",
                                        e.c.reference,
                                        failure.mode,
                                        failure.source,
                                        if recipe.physics[&e.c.id].estimated {
                                            " (estimé)"
                                        } else {
                                            ""
                                        }
                                    ),
                                });
                                changed = true;
                            }
                        }
                    }
                }
                changed |= self.events[original_events..]
                    .iter()
                    .any(|e| e.kind == "fuse-open");
                if changed {
                    self.discontinuity = Some(self.snapshot());
                    self.raw_step(0., self.steps as usize, false, cancel, budget)?;
                }
                for e in &self.elements {
                    if e.c.values.contains_key("__damaged") {
                        if let Some(r) = self.latest.get_mut(&e.c.id) {
                            r.state = "damaged".into();
                        }
                    }
                }
                if self
                    .scheduled
                    .get(self.next_stimulus)
                    .is_some_and(|input| input.time() <= self.time + 1e-12)
                {
                    if self.discontinuity.is_none() {
                        self.discontinuity = Some(self.snapshot());
                    }
                    self.apply_due()?;
                    self.raw_step(0., self.steps as usize, false, cancel, budget)?;
                }
                return Ok(true);
            }
            if budget.exhausted() || attempt == 23 || dt <= 1e-12 {
                self.elements = original;
                self.world = original_world;
                self.x = original_x;
                self.time = original_time;
                self.events.truncate(original_events);
                self.latest = original_latest;
                return Err(half
                    .err()
                    .or(full.err())
                    .unwrap_or_else(|| format!("Tolérance impossible à {:.9} s", self.time)));
            }
            dt *= 0.5;
        }
        unreachable!()
    }
}
