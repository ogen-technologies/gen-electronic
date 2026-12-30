//! Conservative virtual-time coupling of the circuit, guided joints and native MCU workers.
use crate::{esp32::Esp32Session, firmware::ManagedArduinoToolchain};
use gen_application::{
    assembly_circuit::AssemblyCircuit, firmware_runtime::FirmwareRuntime, ports::FirmwareToolchain,
};
use gen_domain::{catalog, simulation::engine::Circuit, *};
use std::{
    collections::{BTreeMap, VecDeque},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

struct Cpu {
    session: Esp32Session,
    parked: Option<(u64, Vec<String>)>,
    last: u64,
    frames: Vec<BusFrame>,
}
fn crc16(bytes: &[u8]) -> u16 {
    let mut crc = 0xffffu16;
    for b in bytes {
        crc ^= *b as u16;
        for _ in 0..8 {
            crc = (crc >> 1) ^ if crc & 1 != 0 { 0xa001 } else { 0 };
        }
    }
    crc
}
fn voltage(p: &ProjectSnapshot, s: &SimulationSample, id: &str, pin: &str) -> f64 {
    catalog::net_for(p, id, pin)
        .and_then(|n| s.nodes.get(&n.id))
        .copied()
        .unwrap_or(0.)
}
fn enabled(p: &ProjectSnapshot, s: &SimulationSample, id: &str, tx: bool) -> bool {
    let v = |pin| voltage(p, s, id, pin) - voltage(p, s, id, "5");
    v("8") >= 3. && if tx { v("3") > 1.65 } else { v("2") < 1.65 }
}
struct Joint {
    id: String,
    settings: GuidedJoint,
    motor: Option<String>,
    limit: Option<PinRef>,
    position: f64,
    force_per_amp: f64,
    effort: f64,
    triggered: bool,
}
pub fn run(
    p: &ProjectSnapshot,
    root: &Path,
    duration: f64,
    blocked: bool,
    unplug: Option<&str>,
    cancel: &AtomicBool,
    mut observe: impl FnMut(&MachineSample),
) -> DomainResult<MachineReport> {
    if !(0.02..=3600.).contains(&duration) {
        return Err("Durée d’essai comprise entre 0,02 et 3 600 s".into());
    }
    let flat = AssemblyCircuit::build(p, unplug)?;
    if flat.processors.len() > 4 {
        return Err("Un essai prend en charge jusqu’à quatre processeurs ESP32.".into());
    }
    let mut settings = p.simulation_settings.clone();
    settings.mode = "interactive".into();
    settings.duration = duration;
    let ids = flat
        .processors
        .iter()
        .map(|c| c.component.clone())
        .collect::<Vec<_>>();
    let mut circuit = Circuit::with_programs(&flat.project, &settings, &ids, true)?;
    for (pcb, ids) in &flat.thermal_boards {
        circuit.attach_thermal_board(pcb, ids)?;
    }
    let assembly = p.assembly.as_ref().ok_or("Montage absent")?;
    let mut plant = assembly
        .plant
        .as_ref()
        .map(|cfg| crate::plant::Plant::new(assembly, cfg, &root.join("jobs"), cancel))
        .transpose()?;
    let cfg = assembly.plant.as_ref();
    let mut demands = vec![0.; cfg.map_or(0, |c| c.axes.len())];
    let enabled_pins = cfg
        .into_iter()
        .flat_map(|cfg| &cfg.axes)
        .map(|a| a.enable_pin.as_ref().map(|p| flat.pin(p)).transpose())
        .collect::<DomainResult<Vec<_>>>()?;
    let mut plant_steps = 0usize;
    let mut plant_clock = 0u64;
    let mut joints = vec![];
    let mut feedback = Vec::new();
    let mut driven_axes = vec![None; cfg.map_or(0, |c| c.axes.len())];
    for part in &assembly.parts {
        if let Some(j) = &part.joint {
            let motor = j
                .drive
                .as_ref()
                .map(|t| flat.pin(t))
                .transpose()?
                .map(|t| t.component_id);
            if let Some(id) = &motor {
                let radius = if j.kind == "slider" {
                    j.pinion_radius_mm.unwrap_or(5.) * 0.001
                } else {
                    1.
                };
                circuit.add_motor_load(
                    id,
                    j.inertia * radius * radius,
                    j.friction * radius * radius,
                    blocked,
                )?;
            }
            let limit = j.sensor.as_ref().map(|t| flat.pin(t)).transpose()?;
            if let Some(pin) = &limit {
                circuit.set_contact_voltage(pin, 0.)?;
            }
            if let Some(i) =
                cfg.and_then(|c| c.axes.iter().position(|axis| axis.part_id == part.id))
            {
                if let Some(id) = motor
                    .as_ref()
                    .filter(|id| circuit.motor_torque(id).is_some())
                {
                    let radius = if j.kind == "slider" {
                        j.pinion_radius_mm.unwrap_or(5.) * 0.001
                    } else {
                        1.
                    };
                    driven_axes[i] =
                        Some((id.clone(), part.id.clone(), radius, j.kind == "pivot", 0.));
                    circuit.set_motor_speed(id, 0.);
                }
                if limit.is_some() || motor.is_some() {
                    feedback.push((part.id.clone(), j.travel, limit, motor));
                }
                continue;
            }
            let force_per_amp = motor
                .as_ref()
                .and_then(|id| flat.project.components.iter().find(|c| &c.id == id))
                .map_or(0., |c| {
                    gen_domain::catalog::value(
                        c,
                        "shaftTorqueConstant",
                        gen_domain::catalog::value(c, "motorConstant", 0.02),
                    ) / (j.pinion_radius_mm.unwrap_or(5.) * 1e-3)
                });
            joints.push(Joint {
                force_per_amp,
                effort: 0.,
                id: part.id.clone(),
                settings: j.clone(),
                motor,
                limit,
                position: 0.,
                triggered: false,
            });
        }
    }
    let mut cpus = vec![];
    let compiler = ManagedArduinoToolchain {
        root: root.join("firmware"),
    };
    let initial = circuit.snapshot();
    for c in &flat.processors {
        if !(3.0..=3.6).contains(
            &(voltage(&flat.project, &initial, &c.component, "1")
                - catalog::component_ground(&flat.project, &c.component)
                    .and_then(|n| initial.nodes.get(&n.id))
                    .copied()
                    .ok_or("Masse ESP32 absente")?),
        ) {
            return Err(format!(
                "{} : alimentation ESP32 hors de la plage 3,0–3,6 V",
                c.instance
            ));
        }
        let image = compiler
            .compile(&c.board, cancel)?
            .artifacts
            .into_iter()
            .next()
            .ok_or("Image ESP32 absente")?;
        let session = Esp32Session::start_component(
            &flat.project,
            &c.component,
            Path::new(&image),
            &root.join("jobs"),
        )?;
        cpus.push(Cpu {
            session,
            parked: None,
            last: 0,
            frames: vec![],
        });
    }
    let topology = flat
        .processors
        .iter()
        .map(|tx| {
            flat.processors
                .iter()
                .map(|rx| {
                    let (Some(tx), Some(rx)) = (&tx.transceiver, &rx.transceiver) else {
                        return false;
                    };
                    ["5", "6", "7"].iter().all(|pin| {
                        flat.linked(
                            catalog::net_for(&flat.project, tx, pin),
                            catalog::net_for(&flat.project, rx, pin),
                        )
                    })
                })
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let end = (duration * 1e9).round() as u64;
    let mut now = 0;
    let mut next_sample = 0;
    let mut samples = vec![];
    let mut next_preview = 0;
    let mut recording = crate::machine_trace::Recording::begin(root)?;
    // A barrier is shorter than one 19200-baud 8E1 character (573 µs).
    let mut arrivals: VecDeque<(u64, usize, u8, usize)> = VecDeque::new();
    let mut dropped = 0u64;
    let mut updates = 0u64;
    let wall = Instant::now();
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("Essai du montage annulé".into());
        }
        if wall.elapsed() > Duration::from_secs(240) || updates > 1_000_000 {
            return Err("Budget de calcul de l’essai dépassé".into());
        }
        updates += 1;
        if now >= next_sample || now == end {
            let s = circuit.snapshot();
            let wires = flat
                .cables
                .iter()
                .filter_map(|(id, c)| {
                    s.readings.get(c).map(|r| {
                        (
                            id.clone(),
                            WireMeasurement {
                                current: r.current,
                                drop: r.voltage,
                                loss: r.power,
                            },
                        )
                    })
                })
                .collect::<BTreeMap<_, _>>();
            let mut electrical = BTreeMap::new();
            let mut temperatures = BTreeMap::new();
            for ((mount, component), id) in &flat.components {
                if let Some(r) = s.readings.get(id) {
                    let key = format!("{mount}/{component}");
                    if r.thermal_available {
                        temperatures.insert(key.clone(), r.temperature);
                    }
                    electrical.insert(
                        key,
                        ElectricalMeasurement {
                            voltage: r.voltage,
                            current: r.current,
                        },
                    );
                }
            }
            let mut positions: BTreeMap<_, _> = joints
                .iter()
                .map(|j| (j.id.clone(), j.position))
                .collect::<BTreeMap<_, _>>();
            let mut frame = plant
                .as_ref()
                .map(crate::plant::Plant::frame)
                .unwrap_or_default();
            positions.extend(frame.positions);
            for j in &joints {
                if j.settings.kind == "slider" && j.motor.is_some() {
                    let a = &j.settings.axis;
                    let length = a.x.hypot(a.y).hypot(a.z);
                    for (k, v) in [("Fx", a.x), ("Fy", a.y), ("Fz", a.z)] {
                        frame
                            .signals
                            .insert(format!("{}/{k} (N)", j.id), j.effort * v / length);
                    }
                }
            }
            let sample = MachineSample {
                electrical,
                poses: frame.poses,
                signals: frame.signals,
                time: now as f64 * 1e-9,
                positions,
                wires,
                temperatures,
            };
            recording.append(&sample)?;
            observe(&sample);
            if now >= next_preview || now == end {
                samples.push(sample);
                next_preview = now + (end / 150).max(10_000_000);
            }
            next_sample = now + 10_000_000;
        }
        if now == end {
            break;
        }
        let deadline = (now + if cpus.is_empty() { 2_000_000 } else { 250_000 })
            .min(end)
            .min(arrivals.front().map(|v| v.0).unwrap_or(end));
        for c in &mut cpus {
            if c.parked.is_none() {
                c.parked = Some(c.session.barrier(&circuit, deadline)?);
            }
        }
        let next = cpus
            .iter()
            .filter_map(|c| c.parked.as_ref().map(|v| v.0))
            .min()
            .unwrap_or(deadline)
            .min(deadline);
        if next < now {
            return Err("Horloge du montage incohérente".into());
        }
        while circuit.time() + 1e-12 < (next as f64) * 1e-9 {
            let previous = circuit.time();
            circuit.advance_step(next as f64 * 1e-9, cancel)?;
            if !joints.is_empty() {
                let s = circuit.snapshot();
                for j in &mut joints {
                    if let Some(r) = j.motor.as_ref().and_then(|m| s.readings.get(m)) {
                        j.effort = j.force_per_amp * r.current;
                        let speed = r.angular_velocity.unwrap_or(0.);
                        let delta = speed
                            * (s.time - previous)
                            * if j.settings.kind == "slider" {
                                j.settings.pinion_radius_mm.unwrap_or(5.)
                            } else {
                                180. / std::f64::consts::PI
                            };
                        j.position = (j.position + delta).clamp(0., j.settings.travel);
                        let limit = j.position >= j.settings.travel;
                        if limit != j.triggered {
                            if let Some(pin) = &j.limit {
                                circuit.set_contact_voltage(pin, if limit { 3.3 } else { 0. })?
                            }
                            j.triggered = limit;
                        }
                        if let Some(m) = &j.motor {
                            circuit.motor_stop(
                                m,
                                blocked
                                    || (limit && r.current > 0.)
                                    || (j.position == 0. && r.current < 0.),
                            );
                        }
                    }
                }
            }
        }
        if let (Some(plant), Some(cfg)) = (&mut plant, cfg) {
            if next - plant_clock >= 2_000_000 || next == end && next > plant_clock {
                while plant_steps < cfg.steps.len()
                    && cfg.steps[plant_steps].time <= plant_clock as f64 * 1e-9
                {
                    let step = &cfg.steps[plant_steps];
                    if let Some(i) = cfg.axes.iter().position(|a| a.part_id == step.part_id) {
                        demands[i] = step.demand;
                    }
                    plant_steps += 1;
                }
                let sample = circuit.snapshot();
                let powered: Vec<_> = enabled_pins
                    .iter()
                    .map(|pin| {
                        pin.as_ref().is_none_or(|wire| {
                            voltage(&flat.project, &sample, &wire.component_id, &wire.pin_id) > 1.65
                        })
                    })
                    .collect();
                let dt = (next - plant_clock) as f64 * 1e-9;
                let forces: Vec<_> = driven_axes
                    .iter()
                    .map(|axis| {
                        axis.as_ref().and_then(|(motor, _, radius, _, _)| {
                            circuit.motor_torque(motor).map(|tau| tau / radius)
                        })
                    })
                    .collect();
                plant.step_coupled(dt, &demands, &powered, blocked, &forces);
                if !feedback.is_empty() {
                    let measured = plant.frame();
                    for (motor, part, radius, pivot, last) in driven_axes.iter_mut().flatten() {
                        if let Some(&pos) = measured.positions.get(part) {
                            let si = if *pivot {
                                pos.to_radians()
                            } else {
                                pos * 0.001 / (*radius)
                            };
                            circuit.set_motor_speed(motor, (si - *last) / dt);
                            *last = si;
                        }
                    }
                    for (part, travel, pin, motor) in &feedback {
                        if let Some(pos) = measured.positions.get(part) {
                            let at_limit = *pos >= travel - 0.02;
                            if let Some(pin) = pin {
                                circuit
                                    .set_contact_voltage(pin, if at_limit { 3.3 } else { 0. })?;
                            }
                            if let Some(id) = motor {
                                let amps = sample.readings.get(id).map_or(0., |r| r.current);
                                circuit.motor_stop(
                                    id,
                                    blocked || at_limit && amps > 0. || *pos <= 0.02 && amps < 0.,
                                );
                            }
                        }
                    }
                }
                plant_clock = next;
            }
        }
        now = next;
        for i in 0..cpus.len() {
            if !cpus[i].parked.as_ref().is_some_and(|v| v.0 <= now) {
                continue;
            }
            let (_, events) = cpus[i].parked.take().unwrap();
            for line in events {
                cpus[i].session.apply(&mut circuit, &line)?;
                let words = line.split_whitespace().collect::<Vec<_>>();
                if words.first() != Some(&"UART") || words.get(2) != Some(&"2") {
                    continue;
                }
                let baud = words
                    .get(4)
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(0);
                if baud.abs_diff(19200) > 384 {
                    return Err(format!(
                        "UART2 mesuré à {baud} bauds. Ce banc modélise le profil 19 200 bauds, 8E1."
                    ));
                }
                let byte = words[3].parse::<u8>().map_err(|_| "Octet UART invalide")?;
                let char_ns = 11_000_000_000 / baud;
                let cpu = &mut cpus[i];
                if cpu.frames.is_empty() || now > cpu.last + char_ns * 35 / 10 {
                    if cpu.frames.len() >= 1024 {
                        return Err("Trop de trames série".into());
                    }
                    cpu.frames.push(BusFrame {
                        time: now as f64 * 1e-9,
                        instance: flat.processors[i].instance.clone(),
                        bytes: vec![],
                        crc: false,
                        delivered: 0,
                    });
                }
                let frame = cpu.frames.last_mut().unwrap();
                if frame.bytes.len() >= 256 {
                    return Err("Trame RTU supérieure à 256 octets".into());
                }
                frame.bytes.push(byte);
                frame.crc = frame.bytes.len() >= 4 && crc16(&frame.bytes) == 0;
                cpu.last = now.max(cpu.last) + char_ns;
                let s = circuit.snapshot();
                if flat.processors[i]
                    .transceiver
                    .as_deref()
                    .is_some_and(|t| enabled(&flat.project, &s, t, true))
                {
                    let item = (cpu.last, i, byte, cpu.frames.len() - 1);
                    let idx = arrivals.partition_point(|v| v.0 <= item.0);
                    arrivals.insert(idx, item);
                } else {
                    dropped += 1;
                }
            }
        }
        while arrivals.front().is_some_and(|v| v.0 <= now) {
            let (_, i, b, frame) = arrivals.pop_front().unwrap();
            let s = circuit.snapshot();
            let drivers = (0..cpus.len())
                .filter(|j| {
                    topology[i][*j]
                        && flat.processors[*j]
                            .transceiver
                            .as_ref()
                            .is_some_and(|t| enabled(&flat.project, &s, t, true))
                })
                .count();
            let mut delivered = false;
            if drivers == 1
                && flat.processors[i]
                    .transceiver
                    .as_ref()
                    .is_some_and(|t| enabled(&flat.project, &s, t, true))
            {
                for (j, c) in cpus.iter_mut().enumerate() {
                    if i != j
                        && topology[i][j]
                        && flat.processors[j]
                            .transceiver
                            .as_ref()
                            .is_some_and(|t| enabled(&flat.project, &s, t, false))
                    {
                        c.session.receive(b)?;
                        delivered = true;
                    }
                }
            }
            if delivered {
                cpus[i].frames[frame].delivered += 1
            } else {
                dropped += 1
            }
        }
    }
    let consoles = cpus
        .iter()
        .zip(&flat.processors)
        .map(|(c, id)| {
            (
                id.component.clone(),
                MachineConsole {
                    instance: id.instance.clone(),
                    text: c.session.telemetry().uart,
                },
            )
        })
        .collect::<BTreeMap<_, _>>();
    let mut frames = cpus.into_iter().flat_map(|c| c.frames).collect::<Vec<_>>();
    frames.sort_by(|a, b| a.time.total_cmp(&b.time));
    let mut notes = Vec::new();
    if assembly::designs(p)
        .iter()
        .any(|d| d.world.is_some() || d.simulation_recipe.is_some())
    {
        notes.push("Le laboratoire de chaque PCB conserve ses scénarios locaux. Cet essai utilise le circuit du montage, ses programmes et ses liaisons mécaniques.".into());
    }
    recording.finish(p,serde_json::json!({"mode":"cosimulation","duration":duration,"blocked":blocked,"unplug":unplug}),MachineReport {
        recording:String::new(),
        revision: p.revision,
        duration,
        samples,
        frames,
        consoles,
        dropped,
        steps: circuit.steps(),
        notes,
    })
}
