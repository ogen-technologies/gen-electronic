//! Deterministic physical scene coupled to the electrical solver, never to wall-clock time.
mod display;
use crate::{
    catalog::{definition, value},
    *,
};
use std::collections::{BTreeMap, BTreeSet};

const MAX_OUTDOOR_TEMPERATURE_C: f64 = 85.0;

pub fn validate_environment(e: &WorldEnvironment) -> DomainResult<()> {
    if ![
        (e.irradiance, 0., 1500.),
        (e.rain, 0., 500.),
        (e.temperature, -40., MAX_OUTDOOR_TEMPERATURE_C),
        (e.evaporation, 0., 20.),
    ]
    .iter()
    .all(|(v, a, b)| v.is_finite() && v >= a && v <= b)
    {
        return Err("Météo hors limites (W/m², mm/h, °C, mm/h).".into());
    }
    Ok(())
}
pub fn valid_position(p: Vector3) -> bool {
    [p.x, p.y, p.z]
        .iter()
        .all(|v| v.is_finite() && v.abs() <= 1000.)
}
pub fn validate(p: &ProjectSnapshot, w: &WorldScene) -> DomainResult<()> {
    validate_environment(&w.environment)?;
    if w.objects.len() > 128 || w.water_links.len() > 128 || w.placements.len() > 250 {
        return Err("Scène physique trop volumineuse.".into());
    }
    let mut ids = BTreeSet::new();
    for o in &w.objects {
        if o.id.is_empty()
            || o.id.len() > 80
            || !ids.insert(o.id.as_str())
            || o.name.len() > 120
            || ![
                "block", "person", "tank", "soil", "roof", "box", "cylinder", "sphere", "wedge",
                "tube",
            ]
            .contains(&o.kind.as_str())
            || o.group.as_ref().is_some_and(|name| {
                name.trim().is_empty()
                    || name.len() > 120
                    || !["box", "cylinder", "sphere", "wedge", "tube"].contains(&o.kind.as_str())
            })
            || !valid_position(o.position)
            || ![o.size.x, o.size.y, o.size.z]
                .iter()
                .all(|v| v.is_finite() && (0.001..=100.).contains(v))
            || ![o.rotation, o.tilt_x, o.tilt_z]
                .iter()
                .all(|a| a.is_finite() && a.abs() <= 360.)
            || ((o.tilt_x != 0. || o.tilt_z != 0.)
                && matches!(o.kind.as_str(), "tank" | "soil" | "person" | "roof"))
            || !o.capacity.is_finite()
            || !(0.001..=1e7).contains(&o.capacity)
            || !o.initial.is_finite()
            || !(0. ..=1.).contains(&o.initial)
        {
            return Err("Objet physique invalide ou dupliqué.".into());
        }
    }
    for (id, a) in &w.placements {
        if !p.components.iter().any(|c| c.id == *id)
            || !valid_position(a.position)
            || !a.yaw.is_finite()
            || a.yaw.abs() > 360.
            || !a.pitch.is_finite()
            || a.pitch.abs() > 90.
            || a.target.as_ref().is_some_and(|id| {
                !ids.contains(id.as_str())
                    && !p.components.iter().any(|c| c.id == *id)
                    && !w.water_links.iter().any(|l| l.id == *id)
            })
            || a.drives
                .as_ref()
                .is_some_and(|id| !ids.contains(id.as_str()))
        {
            return Err("Placement physique ou cible absent/invalide.".into());
        }
    }
    let mut links = BTreeSet::new();
    let mut actuators = BTreeSet::new();
    for l in &w.water_links {
        let water = |id: &str| {
            w.objects
                .iter()
                .any(|o| o.id == id && ["tank", "soil", "roof"].contains(&o.kind.as_str()))
        };
        let actuator = |id: &str| {
            p.components
                .iter()
                .find(|c| c.id == id)
                .and_then(|c| definition(p, &c.definition_id).ok())
                .map(|d| d.kind.as_str())
        };
        if l.id.is_empty()
            || l.id.len() > 80
            || !links.insert(&l.id)
            || !actuators.insert(&l.actuator)
            || l.from == l.to
            || !water(&l.from)
            || !water(&l.to)
            || !matches!(actuator(&l.actuator), Some("pump" | "valve"))
            || l.gate
                .as_ref()
                .is_some_and(|g| actuator(g) != Some("valve"))
        {
            return Err("Liaison d’eau invalide ; une sortie par pompe/vanne.".into());
        }
    }
    Ok(())
}
pub fn supported(kind: &str) -> bool {
    [
        "lcd_parallel",
        "lcd_i2c",
        "oled_i2c",
        "led_matrix",
        "seven_segment",
        "world_sensor",
        "ultrasonic",
        "laser",
        "pump",
        "valve",
        "linear_actuator",
        "servo",
        "stepper_driver",
        "solar_panel",
        "solar_charger",
        "hbridge",
        "logic_buffer",
    ]
    .contains(&kind)
}

pub fn direction(yaw: f64, pitch: f64) -> Vector3 {
    let (sy, cy) = yaw.to_radians().sin_cos();
    let (sp, cp) = pitch.to_radians().sin_cos();
    Vector3 {
        x: cy * cp,
        y: sp,
        z: sy * cp,
    }
}
fn sub(a: Vector3, b: Vector3) -> Vector3 {
    Vector3 {
        x: a.x - b.x,
        y: a.y - b.y,
        z: a.z - b.z,
    }
}
fn dot(a: Vector3, b: Vector3) -> f64 {
    a.x * b.x + a.y * b.y + a.z * b.z
}
/// Slab intersection in an object's local frame, including rays originating inside it.
pub fn ray_box(origin: Vector3, ray: Vector3, object: &WorldObject) -> Option<f64> {
    let local = sub(origin, object.position);
    let (s, c) = (-object.rotation).to_radians().sin_cos();
    // Inverse of the renderer/STL orientation Ry(-bearing) Rx(tilt_x) Rz(tilt_z).
    let (sx, cx) = (-object.tilt_x).to_radians().sin_cos();
    let (sz, cz) = (-object.tilt_z).to_radians().sin_cos();
    let rotate = |v: Vector3| {
        let (x, z) = (v.x * c - v.z * s, v.x * s + v.z * c);
        let (y, z) = (v.y * cx - z * sx, v.y * sx + z * cx);
        [x * cz - y * sz, x * sz + y * cz, z]
    };
    let a = rotate(local);
    let d = rotate(ray);
    let half = [
        object.size.x * 0.5,
        object.size.y * 0.5,
        object.size.z * 0.5,
    ];
    let mut near = 0f64;
    let mut far = f64::INFINITY;
    for i in 0..3 {
        if d[i].abs() < 1e-12 {
            if a[i].abs() > half[i] {
                return None;
            }
        } else {
            let t1 = (-half[i] - a[i]) / d[i];
            let t2 = (half[i] - a[i]) / d[i];
            near = near.max(t1.min(t2));
            far = far.min(t1.max(t2));
            if far < near {
                return None;
            }
        }
    }
    // Refine the slab interval for the printable primitives in normalized
    // object coordinates. A hollow tube must let a beam pass through its bore.
    let a = [a[0] / half[0], a[1] / half[1], a[2] / half[2]];
    let d = [d[0] / half[0], d[1] / half[1], d[2] / half[2]];
    match object.kind.as_str() {
        "wedge" => {
            // Triangle with vertices (-1,-1), (1,-1), (-1,1) in local XY.
            let slope = d[0] + d[1];
            let offset = a[0] + a[1];
            if slope.abs() < 1e-12 {
                return (offset <= 0.).then_some(near);
            }
            let cross = -offset / slope;
            if slope > 0. {
                far = far.min(cross);
            } else {
                near = near.max(cross);
            }
            (near <= far).then_some(near)
        }
        "cylinder" | "sphere" | "tube" => {
            let y = if object.kind == "sphere" { 1. } else { 0. };
            let qa = d[0] * d[0] + y * d[1] * d[1] + d[2] * d[2];
            let qb = a[0] * d[0] + y * a[1] * d[1] + a[2] * d[2];
            let qc = a[0] * a[0] + y * a[1] * a[1] + a[2] * a[2];
            let inside = |t: f64| {
                let r = (qa * t + 2. * qb) * t + qc;
                r <= 1. + 1e-10 && (object.kind != "tube" || r >= 0.49 - 1e-10)
            };
            if inside(near) {
                return Some(near);
            }
            if qa < 1e-18 {
                return None;
            }
            let mut first = None;
            let radii: &[f64] = if object.kind == "tube" {
                &[1., 0.49]
            } else {
                &[1.]
            };
            for &radius2 in radii {
                let disc = qb * qb - qa * (qc - radius2);
                if disc < 0. {
                    continue;
                }
                for t in [(-qb - disc.sqrt()) / qa, (-qb + disc.sqrt()) / qa] {
                    if t >= near && t <= far && first.is_none_or(|best| t < best) {
                        first = Some(t);
                    }
                }
            }
            first
        }
        _ => Some(near),
    }
}

#[derive(Clone)]
struct Peripheral {
    c: ComponentInstance,
    kind: String,
    voltage: f64,
    current: f64,
    last: Vec<bool>,
    high_since: f64,
    pulse: f64,
    position: f64,
    speed: f64,
    signal: f64,
    distance: f64,
    hold_until: f64,
    echo: [f64; 2],
    flow: f64,
    phase: f64,
    lcd: display::Lcd,
    oled: display::Oled,
    shift: u16,
    registers: [u8; 16],
    segments: Vec<u32>,
}
impl Peripheral {
    fn new(c: &ComponentInstance, kind: &str) -> Self {
        Self {
            c: c.clone(),
            kind: kind.into(),
            voltage: 0.,
            current: 0.,
            last: vec![false; 16],
            high_since: 0.,
            pulse: 0.,
            position: value(c, "initialPosition", 0.),
            speed: 0.,
            signal: 0.,
            distance: 0.,
            hold_until: 0.,
            echo: [f64::INFINITY; 2],
            flow: 0.,
            phase: 0.,
            lcd: Default::default(),
            oled: Default::default(),
            shift: 0,
            registers: [0; 16],
            segments: vec![],
        }
    }
    fn powered(&self) -> bool {
        self.voltage >= value(&self.c, "minVoltage", 2.) && self.current.abs() > 1e-8
    }
}
#[derive(Clone)]
pub struct Runtime {
    scene: WorldScene,
    devices: BTreeMap<String, Peripheral>,
    amounts: BTreeMap<String, f64>,
    overflow: BTreeMap<String, f64>,
    previous: BTreeMap<String, Vector3>,
    active: bool,
    scene_enabled: bool,
}
impl Runtime {
    pub fn error(&self, other: &Self) -> f64 {
        let mut error = 0f64;
        for (id, d) in &self.devices {
            if let Some(previous) = other.devices.get(id) {
                let tolerance = if d.kind == "linear_actuator" {
                    1e-6
                } else {
                    1e-3
                };
                error = error.max(
                    (d.position - previous.position).abs()
                        / (tolerance + 1e-3 * d.position.abs().max(previous.position.abs())),
                );
            }
        }
        for (id, v) in &self.amounts {
            if let Some(previous) = other.amounts.get(id) {
                error =
                    error.max((v - previous).abs() / (1e-6 + 1e-3 * v.abs().max(previous.abs())));
            }
        }
        error
    }
    pub fn new(p: &ProjectSnapshot) -> Self {
        let scene = p.world.clone().unwrap_or_else(|| WorldScene {
            environment: WorldEnvironment {
                temperature: p.simulation_settings.ambient.min(MAX_OUTDOOR_TEMPERATURE_C),
                ..Default::default()
            },
            ..Default::default()
        });
        Self {
            amounts: scene
                .objects
                .iter()
                .map(|o| (o.id.clone(), o.capacity * o.initial))
                .collect(),
            overflow: BTreeMap::new(),
            previous: scene
                .objects
                .iter()
                .map(|o| (o.id.clone(), o.position))
                .collect(),
            devices: p
                .components
                .iter()
                .filter_map(|c| {
                    let d = definition(p, &c.definition_id).ok()?;
                    supported(&d.kind).then(|| (c.id.clone(), Peripheral::new(c, &d.kind)))
                })
                .collect(),
            active: p.world.is_some()
                || p.components
                    .iter()
                    .any(|c| definition(p, &c.definition_id).is_ok_and(|d| supported(&d.kind))),
            scene_enabled: p.world.is_some(),
            scene,
        }
    }
    pub fn move_object(&mut self, id: &str, position: Vector3) -> DomainResult<()> {
        self.scene
            .objects
            .iter_mut()
            .find(|o| o.id == id)
            .ok_or("Objet physique absent")?
            .position = position;
        Ok(())
    }
    pub fn environment(&mut self, e: WorldEnvironment) {
        self.scene.environment = e;
        self.scene_enabled = true;
    }
    pub fn parameter(&mut self, id: &str, key: &str, value: f64) {
        if let Some(d) = self.devices.get_mut(id) {
            d.c.values.insert(key.into(), value);
        }
    }
    pub fn prepare(&mut self, dt: f64, time: f64) -> BTreeMap<String, Vec<(String, f64)>> {
        let env = &self.scene.environment;
        if dt > 0. {
            // Rain and evaporation: 1 mm over 1 m² is exactly 1 litre.
            for o in &self.scene.objects {
                if ["tank", "soil", "roof"].contains(&o.kind.as_str()) {
                    let amount = self.amounts.entry(o.id.clone()).or_default();
                    *amount += o.size.x * o.size.z * (env.rain - env.evaporation) * dt / 3600.;
                    let spill = (*amount - o.capacity).max(0.);
                    *self.overflow.entry(o.id.clone()).or_default() += spill;
                    *amount = amount.clamp(0., o.capacity);
                }
            }
            for d in self.devices.values_mut() {
                let get = |k, v| value(&d.c, k, v);
                match d.kind.as_str() {
                    "linear_actuator" => {
                        let stroke = get("stroke", 0.1);
                        let force = get("loadForce", 0.);
                        let stall = get("stallForce", 100.);
                        let target_speed = if d.current.abs() > 1e-8 {
                            d.voltage / get("nominalVoltage", 12.)
                                * get("speed", 0.01)
                                * (1. - force / stall).clamp(0., 1.)
                        } else {
                            0.
                        };
                        let tau = get("mechanicalTimeConstant", 0.05);
                        let decay = (-dt / tau).exp();
                        let travel =
                            target_speed * dt + (d.speed - target_speed) * tau * (1. - decay);
                        d.speed = target_speed + (d.speed - target_speed) * decay;
                        let next = (d.position + travel).clamp(0., stroke);
                        if next == d.position {
                            d.speed = 0.;
                        }
                        d.position = next;
                    }
                    "servo" => {
                        let target = if d.pulse <= 0. {
                            d.position
                        } else {
                            ((d.pulse - get("minPulse", 0.0005))
                                / (get("maxPulse", 0.0025) - get("minPulse", 0.0005)))
                            .clamp(0., 1.)
                                * get("travel", 180.)
                        };
                        d.speed = if d.powered() {
                            ((target - d.position) / dt)
                                .clamp(-get("speed", 300.), get("speed", 300.))
                        } else {
                            0.
                        };
                        d.position += d.speed * dt;
                    }
                    _ => {}
                }
                d.phase = (d.phase + d.flow * get("pulsesPerLitre", 450.) * dt).fract();
            }
            // Hydraulic links are evaluated deterministically in document order, volume conserved.
            for l in &self.scene.water_links {
                let Some(d) = self.devices.get(&l.actuator) else {
                    continue;
                };
                let voltage = d.voltage.max(0.);
                let nominal = value(&d.c, "nominalVoltage", 12.);
                let on = if d.current.abs() <= 1e-8 {
                    0.
                } else if d.kind == "valve" {
                    if voltage >= value(&d.c, "minVoltage", 8.) {
                        1.
                    } else {
                        0.
                    }
                } else {
                    (voltage / nominal).clamp(0., 1.)
                };
                let gate = l
                    .gate
                    .as_ref()
                    .and_then(|g| self.devices.get(g))
                    .is_none_or(|g| g.powered());
                let destination = self.scene.objects.iter().find(|o| o.id == l.to).unwrap();
                let volume =
                    (value(&d.c, "flowRate", 3.) / 60. * on * if gate { 1. } else { 0. } * dt)
                        .min(self.amounts[&l.from])
                        .min((destination.capacity - self.amounts[&l.to]).max(0.));
                *self.amounts.get_mut(&l.from).unwrap() -= volume;
                *self.amounts.get_mut(&l.to).unwrap() += volume;
                if let Some(d) = self.devices.get_mut(&l.actuator) {
                    d.flow = volume / dt;
                }
                for (id, placement) in &self.scene.placements {
                    if placement.target.as_ref() == Some(&l.id) {
                        if let Some(sensor) = self.devices.get_mut(id) {
                            sensor.flow = volume / dt;
                        }
                    }
                }
            }
        }
        // Actuator/object coupling uses metres for translation and degrees for rotation.
        for (id, a) in &self.scene.placements {
            if let Some(object) = a
                .drives
                .as_ref()
                .and_then(|id| self.scene.objects.iter_mut().find(|o| o.id == *id))
            {
                if let Some(d) = self.devices.get(id) {
                    if d.kind == "linear_actuator" {
                        let axis = direction(a.yaw, a.pitch);
                        object.position = Vector3 {
                            x: a.position.x + axis.x * d.position,
                            y: a.position.y + axis.y * d.position,
                            z: a.position.z + axis.z * d.position,
                        };
                    } else if ["servo", "stepper_driver"].contains(&d.kind.as_str()) {
                        object.rotation = d.position.rem_euclid(360.);
                    }
                }
            }
        }
        let mut signals = BTreeMap::new();
        for (id, d) in &self.devices {
            if !["world_sensor", "ultrasonic"].contains(&d.kind.as_str()) {
                continue;
            }
            let a = self.scene.placements.get(id);
            let get = |k, v| value(&d.c, k, v);
            let sensor = get("sensorType", 0.) as u32;
            let mut distance = get("distance", 1.);
            let mut detected = false;
            let mut signal = get("manual", 0.);
            if let Some(a) = a {
                if sensor == 1 {
                    // Modulated beam receiver, alignment and opaque obstacles.
                    for (laser, lp) in &self.scene.placements {
                        let Some(emitter) = self
                            .devices
                            .get(laser)
                            .filter(|e| e.kind == "laser" && e.current > 0.001)
                        else {
                            continue;
                        };
                        if a.target.as_ref().is_some_and(|target| target != laser) {
                            continue;
                        }
                        let diff = sub(a.position, lp.position);
                        let length = dot(diff, diff).sqrt();
                        let ray = direction(lp.yaw, lp.pitch);
                        let along = dot(diff, ray);
                        if along <= 0.
                            || length > value(&emitter.c, "range", 5.)
                            || (length * length - along * along).max(0.).sqrt()
                                > value(&emitter.c, "beamRadius", 0.02)
                        {
                            continue;
                        }
                        let blocked = self
                            .scene
                            .objects
                            .iter()
                            .any(|o| ray_box(lp.position, ray, o).is_some_and(|t| t < along));
                        detected |= !blocked;
                    }
                    signal = if detected { 0. } else { 1. };
                } else if sensor == 2 {
                    let ray = direction(a.yaw, a.pitch);
                    detected = self.scene.objects.iter().any(|o| {
                        o.kind == "person"
                            && self.previous.get(&o.id).is_some_and(|p| {
                                dot(sub(*p, o.position), sub(*p, o.position)) > 1e-10
                            })
                            && {
                                let diff = sub(o.position, a.position);
                                let dist = dot(diff, diff).sqrt();
                                dist <= get("range", 7.)
                                    && dot(diff, ray)
                                        > dist * (get("fieldOfView", 110.) * 0.5).to_radians().cos()
                                    && !self.scene.objects.iter().any(|block| {
                                        block.id != o.id
                                            && ray_box(
                                                a.position,
                                                Vector3 {
                                                    x: diff.x / dist,
                                                    y: diff.y / dist,
                                                    z: diff.z / dist,
                                                },
                                                block,
                                            )
                                            .is_some_and(|t| t < dist)
                                    })
                            }
                    });
                } else if sensor == 3 || d.kind == "ultrasonic" {
                    let ray = direction(a.yaw, a.pitch);
                    distance = self
                        .scene
                        .objects
                        .iter()
                        .filter_map(|o| ray_box(a.position, ray, o))
                        .filter(|v| *v >= get("minimumRange", 0.02) && *v <= get("range", 4.))
                        .min_by(f64::total_cmp)
                        .unwrap_or(get("range", 4.) + 1.);
                    signal = (distance / get("range", 4.)).clamp(0., 1.);
                } else if let Some(o) = a
                    .target
                    .as_ref()
                    .and_then(|target| self.scene.objects.iter().find(|o| o.id == *target))
                {
                    let fill = self.amounts.get(&o.id).copied().unwrap_or(0.) / o.capacity;
                    if sensor == 4 {
                        signal = (get("dryVoltage", 2.8)
                            + (get("wetVoltage", 1.2) - get("dryVoltage", 2.8)) * fill)
                            / get("outputHigh", 3.3);
                    }
                    if sensor == 5 {
                        signal = if fill >= get("threshold", 0.5) {
                            1.
                        } else {
                            0.
                        };
                    }
                    if sensor == 10 {
                        signal = if ray_box(a.position, direction(a.yaw, a.pitch), o)
                            .is_some_and(|dist| dist < get("range", 0.01))
                        {
                            1.
                        } else {
                            0.
                        };
                    }
                }
            }
            if sensor == 6 {
                signal = if d.phase < 0.5 && d.flow > 1e-12 {
                    1.
                } else {
                    0.
                };
            }
            if sensor == 7 {
                signal = (env.rain / get("rainScale", 10.)).clamp(0., 1.);
            }
            if sensor == 8 {
                signal = (env.irradiance / 1000.).clamp(0., 1.);
            }
            if sensor == 9 {
                signal = (0.5 + env.temperature * 0.01) / get("outputHigh", 3.3);
            }
            signals.insert(id.clone(), (signal, distance, detected));
        }
        for (id, (signal, distance, detected)) in signals {
            let d = self.devices.get_mut(&id).unwrap();
            d.distance = distance;
            if value(&d.c, "sensorType", 0.) == 2. {
                if detected {
                    d.hold_until = time + value(&d.c, "holdTime", 5.);
                }
                d.signal = if time < d.hold_until { 1. } else { 0. };
            } else {
                d.signal = signal;
            }
            if d.kind == "ultrasonic" {
                d.signal = if time >= d.echo[0] && time < d.echo[1] {
                    1.
                } else {
                    0.
                };
            }
        }
        self.previous = self
            .scene
            .objects
            .iter()
            .map(|o| (o.id.clone(), o.position))
            .collect();
        self.devices
            .iter()
            .map(|(id, d)| {
                let mut v = vec![("__signal".into(), d.signal.clamp(0., 1.))];
                if self.scene_enabled {
                    v.extend([
                        ("__irradiance".into(), env.irradiance),
                        (
                            "__panelTemperature".into(),
                            env.temperature + env.irradiance * 0.025,
                        ),
                    ]);
                }
                if d.kind == "linear_actuator" {
                    v.push((
                        "__backemf".into(),
                        d.speed / value(&d.c, "speed", 0.01)
                            * value(&d.c, "nominalVoltage", 12.)
                            * 0.8,
                    ));
                }
                if d.kind == "servo" {
                    v.push((
                        "__loadCurrent".into(),
                        if d.speed.abs() > 0.01 {
                            value(&d.c, "movingCurrent", 0.2)
                        } else {
                            0.
                        },
                    ));
                }
                if d.kind == "stepper_driver" {
                    v.push((
                        "__loadCurrent".into(),
                        if d.powered() && !d.last[6] {
                            value(&d.c, "coilCurrent", 0.4)
                        } else {
                            0.
                        },
                    ));
                }
                if d.kind == "led_matrix" {
                    let rows = (d.registers[11].min(7) + 1) as usize;
                    let lit = if d.registers[12] & 1 != 0 {
                        (1..=rows).map(|i| d.registers[i].count_ones()).sum::<u32>() as f64
                    } else {
                        0.
                    };
                    let load = lit / rows as f64
                        * value(&d.c, "ledCurrent", 0.005)
                        * (d.registers[10].min(15) + 1) as f64
                        / 16.;
                    v.push(("__loadCurrent".into(), load));
                }
                if d.kind == "oled_i2c" {
                    v.push((
                        "__loadCurrent".into(),
                        d.oled.ram.iter().map(|v| v.count_ones()).sum::<u32>() as f64 / 8192.
                            * 0.02,
                    ));
                }
                (id.clone(), v)
            })
            .collect()
    }
    pub fn observe(
        &mut self,
        id: &str,
        ports: &[f64],
        current: f64,
        time: f64,
    ) -> DomainResult<()> {
        let Some(d) = self.devices.get_mut(id) else {
            return Ok(());
        };
        let v = |i: usize| ports.get(i).copied().unwrap_or(0.);
        let old_power = d.powered();
        d.voltage = if d.kind == "lcd_parallel" {
            v(1) - v(0)
        } else {
            v(0) - v(1)
        };
        d.current = current;
        if old_power && !d.powered() {
            d.lcd = Default::default();
            d.oled = Default::default();
            d.registers.fill(0);
            d.last.fill(false);
        }
        let ground = if d.kind == "lcd_parallel" { v(0) } else { v(1) };
        let logic: Vec<bool> = (0..16)
            .map(|i| v(i) - ground > value(&d.c, "inputHigh", 1.5))
            .collect();
        if d.powered() {
            match d.kind.as_str() {
                "lcd_parallel" => {
                    if d.last[5] && !logic[5] {
                        if logic[4] {
                            return Err(
                                "LCD parallèle : RW doit être relié à GND (écriture seule).".into(),
                            );
                        }
                        let data =
                            (0..8).fold(0u8, |b, i| b | if logic[i + 6] { 1 << i } else { 0 });
                        d.lcd.edge(data, logic[3], time);
                    }
                }
                "servo" => {
                    if logic[2] && !d.last[2] {
                        d.high_since = time;
                    }
                    if !logic[2] && d.last[2] {
                        let pulse = time - d.high_since;
                        if (0.0003..=0.003).contains(&pulse) {
                            d.pulse = pulse;
                        }
                    }
                }
                "stepper_driver" => {
                    if logic[3] && !d.last[3] && !logic[6] && logic[2] && logic[5] {
                        d.position += 360.
                            / value(&d.c, "stepsPerRevolution", 200.)
                            / value(&d.c, "microsteps", 1.)
                            * if logic[4] { 1. } else { -1. };
                    }
                }
                "ultrasonic" => {
                    if logic[2] && !d.last[2] {
                        d.high_since = time;
                    }
                    if !logic[2]
                        && d.last[2]
                        && time - d.high_since >= 10e-6
                        && d.distance <= value(&d.c, "range", 4.)
                    {
                        let speed = 331.3 + 0.606 * self.scene.environment.temperature;
                        d.echo = [time + 0.0002, time + 0.0002 + 2. * d.distance / speed];
                    }
                }
                "led_matrix" => {
                    if logic[3] && !d.last[3] && !logic[4] {
                        d.shift = (d.shift << 1) | u16::from(logic[2]);
                    }
                    if logic[4] && !d.last[4] {
                        let register = ((d.shift >> 8) & 15) as usize;
                        d.registers[register] = d.shift as u8;
                    }
                }
                _ => {}
            }
        }
        if d.kind == "seven_segment" {
            let common = (v(8) + v(9)) * 0.5;
            let polarity = value(&d.c, "commonAnode", 0.) * 2. - 1.;
            d.segments = (0..8)
                .filter(|i| (common - v(*i)) * polarity > value(&d.c, "forwardVoltage", 1.9) + 0.02)
                .map(|i| i as u32)
                .collect();
        }
        d.last = logic;
        Ok(())
    }
    pub fn next_edge(&self, time: f64) -> f64 {
        self.devices
            .values()
            .flat_map(|d| {
                let mut edges = d.echo.to_vec();
                if d.flow > 1e-12 {
                    let fraction = if d.phase < 0.5 {
                        0.5 - d.phase
                    } else {
                        1. - d.phase
                    };
                    edges.push(time + fraction / (d.flow * value(&d.c, "pulsesPerLitre", 450.)));
                }
                edges.push(d.hold_until);
                edges
            })
            .filter(|t| *t > time + 1e-10)
            .min_by(f64::total_cmp)
            .unwrap_or(f64::INFINITY)
    }
    pub fn i2c(&mut self, id: &str, event: u16, time: f64) -> DomainResult<u8> {
        let d = self.devices.get_mut(id).ok_or("Périphérique I²C absent")?;
        if !d.powered() {
            return Ok(1);
        }
        match event & 255 {
            0 => {
                return Err(
                    "Lecture I²C non prise en charge par cet écran en écriture seule.".into(),
                );
            }
            1 | 2 => {
                if d.kind == "oled_i2c" {
                    d.oled.start();
                }
            }
            5 => {
                let data = (event >> 8) as u8;
                if d.kind == "lcd_i2c" {
                    d.lcd.pcf(data, time)?;
                } else {
                    d.oled.write(data)?;
                }
            }
            _ => {}
        }
        Ok(0)
    }
    pub fn frame(&self) -> Option<WorldFrame> {
        if !self.active {
            return None;
        }
        let devices = self
            .devices
            .iter()
            .map(|(id, d)| {
                let cols = value(&d.c, "columns", 16.).clamp(1., 40.) as usize;
                let rows = value(&d.c, "rows", 2.).clamp(1., 4.) as usize;
                let height = if value(&d.c, "pixelHeight", 64.) <= 32. {
                    32
                } else {
                    64
                };
                let mut r = PeripheralReading {
                    kind: d.kind.clone(),
                    text: vec![],
                    pixels: vec![],
                    width: 0,
                    height: 0,
                    metrics: BTreeMap::from([
                        ("powered".into(), if d.powered() { 1. } else { 0. }),
                        ("signal".into(), d.signal),
                        ("position".into(), d.position),
                        ("speed".into(), d.speed),
                        ("distance".into(), d.distance),
                        ("flow".into(), d.flow * 60.),
                    ]),
                };
                if d.kind.starts_with("lcd_") {
                    r.text = d.lcd.text(cols, rows, d.powered());
                    r.width = cols as u32;
                    r.height = rows as u32;
                    r.metrics.insert(
                        "backlight".into(),
                        if d.kind == "lcd_i2c" && d.lcd.latch & 8 != 0 {
                            1.
                        } else {
                            0.
                        },
                    );
                    r.pixels = d.lcd.cgram.iter().map(|v| *v as u32).collect();
                }
                if d.kind == "oled_i2c" {
                    r.pixels = d.oled.pixels(height, d.powered());
                    r.width = 128;
                    r.height = height as u32;
                }
                if d.kind == "seven_segment" {
                    r.pixels = d.segments.clone();
                    r.width = 8;
                    r.height = 1;
                }
                if d.kind == "led_matrix" {
                    r.width = 8;
                    r.height = 8;
                    if d.powered() && d.registers[12] & 1 != 0 {
                        for y in 0..=d.registers[11].min(7) as usize {
                            for x in 0..8 {
                                if d.registers[15] & 1 != 0 || d.registers[y + 1] & (1 << x) != 0 {
                                    r.pixels.push((y * 8 + x) as u32);
                                }
                            }
                        }
                    }
                }
                (id.clone(), r)
            })
            .collect();
        Some(WorldFrame {
            objects: self
                .scene
                .objects
                .iter()
                .map(|o| WorldObjectReading {
                    id: o.id.clone(),
                    position: o.position,
                    rotation: o.rotation,
                    amount: self.amounts.get(&o.id).copied().unwrap_or(0.),
                    overflow: self.overflow.get(&o.id).copied().unwrap_or(0.),
                })
                .collect(),
            devices,
            environment: self.scene.environment.clone(),
        })
    }
}
