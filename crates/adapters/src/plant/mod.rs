//! Z-up rigid bodies in SI units. The scene and instrument adapter expose mm and degrees.
mod air;
pub mod hil;
pub mod robot;
use air::Cylinder;
use gen_domain::*;
use rapier3d_f64::{
    na::{Isometry3, Translation3, UnitQuaternion, Vector3 as V},
    prelude::*,
};
use std::{collections::BTreeMap, path::Path, sync::atomic::AtomicBool};

fn vector(p: &gen_domain::Vector3) -> V<f64> {
    V::new(p.x, p.y, p.z)
}
fn dto(p: V<f64>) -> gen_domain::Vector3 {
    gen_domain::Vector3 {
        x: p.x,
        y: p.y,
        z: p.z,
    }
}
fn iso(p: &AssemblyPart) -> Isometry3<f64> {
    Isometry3::from_parts(
        Translation3::from(vector(&p.position) * 0.001),
        UnitQuaternion::from_euler_angles(
            p.rotation.x.to_radians(),
            p.rotation.y.to_radians(),
            p.rotation.z.to_radians(),
        ),
    )
}
fn rest(a: &MachineAssembly, p: &AssemblyPart) -> Isometry3<f64> {
    let mut pose = iso(p);
    let mut parent = p.parent_id.as_deref();
    while let Some(id) = parent {
        let part = a
            .parts
            .iter()
            .find(|v| v.id == id)
            .expect("validated parent");
        pose = iso(part) * pose;
        parent = part.parent_id.as_deref();
    }
    pose
}
struct Axis {
    part: String,
    body: RigidBodyHandle,
    parent: RigidBodyHandle,
    joint: Option<ImpulseJointHandle>,
    base: Isometry3<f64>,
    axis: V<f64>,
    angular: bool,
    travel: f64,
    drive: PlantDrive,
    air: Option<Cylinder>,
    local_force: Option<V<f64>>,
    local_torque: Option<V<f64>>,
}
#[derive(Default)]
pub struct PlantFrame {
    pub poses: BTreeMap<String, MeasuredPose>,
    pub positions: BTreeMap<String, f64>,
    pub signals: BTreeMap<String, f64>,
}
struct Belts(Vec<(RigidBodyHandle, V<f64>)>);
impl PhysicsHooks for Belts {
    fn modify_solver_contacts(&self, context: &mut ContactModificationContext) {
        for (belt, velocity) in &self.0 {
            let target = if context.rigid_body1 == Some(*belt) {
                *velocity
            } else if context.rigid_body2 == Some(*belt) {
                -*velocity
            } else {
                continue;
            };
            for contact in &mut *context.solver_contacts {
                contact.tangent_velocity = target;
            }
        }
    }
}
pub struct Plant {
    pipeline: PhysicsPipeline,
    islands: IslandManager,
    broad: BroadPhaseMultiSap,
    narrow: NarrowPhase,
    bodies: RigidBodySet,
    colliders: ColliderSet,
    joints: ImpulseJointSet,
    multi: MultibodyJointSet,
    ccd: CCDSolver,
    named: BTreeMap<String, RigidBodyHandle>,
    axes: Vec<Axis>,
    contacts: usize,
}
impl Plant {
    pub fn new(
        a: &MachineAssembly,
        cfg: &MachinePlant,
        root: &Path,
        cancel: &AtomicBool,
    ) -> DomainResult<Self> {
        let mut w = Self {
            pipeline: PhysicsPipeline::new(),
            islands: IslandManager::new(),
            broad: BroadPhaseMultiSap::new(),
            narrow: NarrowPhase::new(),
            bodies: RigidBodySet::new(),
            colliders: ColliderSet::new(),
            joints: ImpulseJointSet::new(),
            multi: MultibodyJointSet::new(),
            ccd: CCDSolver::new(),
            named: BTreeMap::new(),
            axes: vec![],
            contacts: 0,
        };
        let ground = w.bodies.insert(RigidBodyBuilder::fixed().build());
        for p in &a.parts {
            let properties = cfg.bodies.iter().find(|b| b.part_id == p.id);
            let dynamic = properties.is_some() || p.joint.is_some() || p.parent_id.is_some();
            let body = if dynamic {
                RigidBodyBuilder::dynamic()
            } else {
                RigidBodyBuilder::fixed()
            };
            let handle = w
                .bodies
                .insert(body.position(rest(a, p)).ccd_enabled(dynamic).build());
            // Collision geometry is derived from the manufactured mesh, including its offset.
            let triangles = crate::cad::mesh(&p.features, p.step_source.as_deref(), root, cancel)?;
            let vertices: Vec<_> = triangles
                .chunks_exact(3)
                .map(|v| {
                    point![
                        v[0] as f64 * 0.001,
                        v[1] as f64 * 0.001,
                        v[2] as f64 * 0.001
                    ]
                })
                .collect();
            let collider = if dynamic {
                ColliderBuilder::convex_hull(&vertices).ok_or("Pièce mobile sans volume")?
            } else {
                let indices = (0..vertices.len() as u32)
                    .step_by(3)
                    .map(|i| [i, i + 1, i + 2])
                    .collect();
                ColliderBuilder::trimesh(vertices, indices).map_err(|e| e.to_string())?
            }
            .active_hooks(
                if cfg
                    .axes
                    .iter()
                    .any(|a| a.part_id == p.id && matches!(a.drive, PlantDrive::Belt { .. }))
                {
                    ActiveHooks::MODIFY_SOLVER_CONTACTS
                } else {
                    ActiveHooks::empty()
                },
            )
            .mass(properties.map_or(1., |b| b.mass_kg))
            .friction(properties.map_or(0.55, |b| b.friction))
            .build();
            w.colliders
                .insert_with_parent(collider, handle, &mut w.bodies);
            w.named.insert(p.id.clone(), handle);
        }
        for p in &a.parts {
            let body = w.named[&p.id];
            let parent = p.parent_id.as_ref().map_or(ground, |id| w.named[id]);
            let base = iso(p);
            let control = cfg.axes.iter().find(|v| v.part_id == p.id);
            let mut axis = V::x();
            let mut angular = false;
            let mut travel = 0.;
            let joint = if let Some(j) = &p.joint {
                axis = vector(&j.axis).normalize();
                angular = j.kind == "pivot";
                travel = if angular {
                    j.travel.to_radians()
                } else {
                    j.travel * 0.001
                };
                let axis_type = if angular {
                    JointAxis::AngX
                } else {
                    JointAxis::LinX
                };
                let mask = if angular {
                    JointAxesMask::LOCKED_REVOLUTE_AXES
                } else {
                    JointAxesMask::LOCKED_PRISMATIC_AXES
                };
                let frame = Isometry3::from_parts(
                    Translation3::identity(),
                    UnitQuaternion::rotation_between(&V::x(), &axis).unwrap_or_else(|| {
                        UnitQuaternion::from_axis_angle(&V::y_axis(), std::f64::consts::PI)
                    }),
                );
                let mut joint = GenericJointBuilder::new(mask)
                    .local_frame1(base * frame)
                    .local_frame2(frame)
                    .contacts_enabled(false)
                    .build();
                joint.set_limits(axis_type, [0., travel]);
                joint.set_motor_model(axis_type, MotorModel::ForceBased);
                Some(w.joints.insert(parent, body, joint, true))
            } else if p.parent_id.is_some() {
                Some(
                    w.joints.insert(
                        parent,
                        body,
                        FixedJointBuilder::new()
                            .local_frame1(base)
                            .contacts_enabled(false),
                        true,
                    ),
                )
            } else {
                None
            };
            if let Some(c) = control {
                let air = match c.drive {
                    PlantDrive::Cylinder {
                        bore_mm,
                        rod_mm,
                        dead_cm3,
                        supply_bar,
                        orifice_mm2,
                        leak_mm2,
                    } => Some(Cylinder::new(
                        bore_mm,
                        rod_mm,
                        dead_cm3,
                        travel,
                        supply_bar,
                        orifice_mm2,
                        leak_mm2,
                    )),
                    _ => None,
                };
                w.axes.push(Axis {
                    part: p.id.clone(),
                    body,
                    parent,
                    joint,
                    base,
                    axis,
                    angular,
                    travel,
                    drive: c.drive.clone(),
                    air,
                    local_force: None,
                    local_torque: None,
                });
            }
        }
        Ok(w)
    }
    fn coordinate(bodies: &RigidBodySet, a: &Axis) -> f64 {
        let relative = (bodies[a.parent].position() * a.base).inverse() * bodies[a.body].position();
        if a.angular {
            relative.rotation.scaled_axis().dot(&a.axis)
        } else {
            relative.translation.vector.dot(&a.axis)
        }
    }
    pub fn step(&mut self, dt: f64, demands: &[f64], blocked: bool) {
        self.step_powered(dt, demands, &[], blocked);
    }
    pub fn step_powered(&mut self, dt: f64, demands: &[f64], enabled: &[bool], blocked: bool) {
        self.step_coupled(dt, demands, enabled, blocked, &[]);
    }
    pub fn step_coupled(
        &mut self,
        dt: f64,
        demands: &[f64],
        enabled: &[bool],
        blocked: bool,
        external: &[Option<f64>],
    ) {
        for (_, b) in self.bodies.iter_mut() {
            if b.is_dynamic() {
                b.reset_forces(false);
                b.reset_torques(false);
            }
        }
        let mut belts = Belts(vec![]);
        for (i, a) in self.axes.iter_mut().enumerate() {
            let powered = enabled.get(i).copied().unwrap_or(true);
            let demand = if powered {
                demands.get(i).copied().unwrap_or(0.).clamp(0., 1.)
            } else {
                0.
            };
            let pos = Self::coordinate(&self.bodies, a);
            let ref_pose = self.bodies[a.parent].position() * a.base;
            let world_axis = ref_pose.rotation * a.axis;
            let dof = if a.angular {
                JointAxis::AngX
            } else {
                JointAxis::LinX
            };
            if let Some(joint) = a.joint {
                let joint = &mut self.joints.get_mut(joint, true).unwrap().data;
                joint.set_limits(dof, if blocked { [0., 0.] } else { [0., a.travel] });
            }
            if let Some(effort) = external.get(i).copied().flatten() {
                let effort = world_axis * if powered { effort } else { 0. };
                if let Some(j) = a.joint {
                    self.joints
                        .get_mut(j, true)
                        .unwrap()
                        .data
                        .set_motor_max_force(dof, 0.);
                }
                if a.angular {
                    a.local_torque = Some(self.bodies[a.body].rotation().inverse() * effort);
                    self.bodies[a.body].add_torque(effort, true);
                    self.bodies[a.parent].add_torque(-effort, true);
                } else {
                    a.local_force = Some(self.bodies[a.body].rotation().inverse() * effort);
                    let at = rapier3d_f64::na::Point3::from(ref_pose.translation.vector);
                    self.bodies[a.body].add_force_at_point(effort, at, true);
                    self.bodies[a.parent].add_force_at_point(-effort, at, true);
                }
                continue;
            }
            match a.drive {
                PlantDrive::Servo {
                    stiffness,
                    damping,
                    max_effort,
                } => {
                    let joint = &mut self.joints.get_mut(a.joint.unwrap(), true).unwrap().data;
                    joint.set_motor_position(dof, demand * a.travel, stiffness, damping);
                    joint.set_motor_max_force(dof, if powered { max_effort } else { 0. });
                }
                PlantDrive::Cylinder { .. } => {
                    let force = a.air.as_mut().unwrap().advance(pos, demand, dt) * world_axis;
                    let anchor = rapier3d_f64::na::Point3::from(ref_pose.translation.vector);
                    a.local_force = Some(self.bodies[a.body].rotation().inverse() * force);
                    self.bodies[a.body].add_force_at_point(force, anchor, true);
                    self.bodies[a.parent].add_force_at_point(-force, anchor, true);
                }
                PlantDrive::Belt { speed_mm_s } => {
                    let velocity = if blocked {
                        0.
                    } else {
                        speed_mm_s * 0.001 * demand
                    };
                    let tangent = self.bodies[a.body].rotation() * V::x();
                    belts.0.push((a.body, tangent * velocity));
                }
            }
        }
        let params = IntegrationParameters {
            dt,
            ..Default::default()
        };
        self.pipeline.step(
            &vector![0., 0., -9.80665],
            &params,
            &mut self.islands,
            &mut self.broad,
            &mut self.narrow,
            &mut self.bodies,
            &mut self.colliders,
            &mut self.joints,
            &mut self.multi,
            &mut self.ccd,
            None,
            &belts,
            &(),
        );
        for (i, a) in self.axes.iter_mut().enumerate() {
            if external.get(i).is_some_and(Option::is_some)
                || !matches!(a.drive, PlantDrive::Servo { .. })
            {
                continue;
            }
            if let Some(j) = a.joint {
                let dof = if a.angular {
                    JointAxis::AngX
                } else {
                    JointAxis::LinX
                };
                let effort = self.joints.get(j).unwrap().data.motors[dof as usize].impulse / dt;
                let world_axis = (self.bodies[a.parent].position() * a.base).rotation * a.axis;
                let local = self.bodies[a.body].rotation().inverse() * world_axis * effort;
                if a.angular {
                    a.local_torque = Some(local);
                } else {
                    a.local_force = Some(local);
                }
            }
        }
        self.contacts = self
            .narrow
            .contact_pairs()
            .filter(|c| c.has_any_active_contact)
            .count();
    }
    pub fn frame(&self) -> PlantFrame {
        let mut frame = PlantFrame::default();
        frame
            .signals
            .insert("contacts".into(), self.contacts as f64);
        for (id, h) in &self.named {
            let p = self.bodies[*h].position();
            let (x, y, z) = p.rotation.euler_angles();
            frame.poses.insert(
                id.clone(),
                MeasuredPose {
                    position: dto(p.translation.vector * 1000.),
                    rotation: dto(V::new(x.to_degrees(), y.to_degrees(), z.to_degrees())),
                },
            );
        }
        for a in &self.axes {
            if a.joint.is_some() {
                let x = Self::coordinate(&self.bodies, a);
                frame.positions.insert(
                    a.part.clone(),
                    if a.angular { x.to_degrees() } else { x * 1000. },
                );
            }
            if let Some(t) = a.local_torque {
                for (i, k) in ["Mx", "My", "Mz"].iter().enumerate() {
                    frame.signals.insert(format!("{}/{k} (N·m)", a.part), t[i]);
                }
            }
            if let Some(force) = a.local_force {
                for (i, k) in ["Fx", "Fy", "Fz"].iter().enumerate() {
                    frame
                        .signals
                        .insert(format!("{}/{k} (N)", a.part), force[i]);
                }
            }
            if let Some(air) = &a.air {
                for (i, side) in ["A", "B"].iter().enumerate() {
                    frame
                        .signals
                        .insert(format!("{}/{} (bar)", a.part, side), air.gauge(i));
                }
            }
        }
        frame
    }
}

pub fn mechanical_run(
    project: &ProjectSnapshot,
    root: &Path,
    duration: f64,
    blocked: bool,
    cancel: &AtomicBool,
    mut observe: impl FnMut(&MachineSample),
) -> DomainResult<MachineReport> {
    if !(0.02..=3600.).contains(&duration) {
        return Err("Durée du banc hors plage (0,02–3 600 s)".into());
    }
    let a = project.assembly.as_ref().ok_or("Montage absent")?;
    let cfg = a
        .plant
        .as_ref()
        .ok_or("Configurez d’abord les actionneurs du banc")?;
    let mut plant = Plant::new(a, cfg, &root.join("jobs"), cancel)?;
    let mut recording = crate::machine_trace::Recording::begin(root)?;
    let mut demands = vec![0.; cfg.axes.len()];
    let mut seq = 0;
    let mut preview = vec![];
    let mut steps = 0u32;
    let end = (duration * 1e9).round() as u64;
    let mut now = 0u64;
    let mut next_record = 0;
    let mut next_preview = 0;
    loop {
        if cancel.load(std::sync::atomic::Ordering::Relaxed) {
            return Err("Essai du montage annulé".into());
        }
        if now >= next_record || now == end {
            let frame = plant.frame();
            let sample = MachineSample {
                electrical: BTreeMap::new(),
                time: now as f64 * 1e-9,
                poses: frame.poses,
                positions: frame.positions,
                signals: frame.signals,
                temperatures: BTreeMap::new(),
                wires: BTreeMap::new(),
            };
            recording.append(&sample)?;
            observe(&sample);
            if now >= next_preview || now == end {
                preview.push(sample);
                next_preview = now + (end / 160).max(10_000_000);
            }
            next_record = now + 10_000_000;
        }
        if now == end {
            break;
        }
        while seq < cfg.steps.len() && (cfg.steps[seq].time * 1e9).round() as u64 <= now {
            let step = &cfg.steps[seq];
            if let Some(i) = cfg.axes.iter().position(|a| a.part_id == step.part_id) {
                demands[i] = step.demand;
            }
            seq += 1;
        }
        let next = (now + 2_000_000).min(end).min(
            cfg.steps
                .get(seq)
                .map_or(end, |s| (s.time * 1e9).round() as u64),
        );
        plant.step((next - now) as f64 * 1e-9, &demands, blocked);
        steps += 1;
        now = next;
    }
    recording.finish(
        project,
        serde_json::json!({"mode":"mechanical","duration":duration,"blocked":blocked}),
        MachineReport {
            recording: String::new(),
            revision: project.revision,
            duration,
            samples: preview,
            frames: vec![],
            consoles: BTreeMap::new(),
            dropped: 0,
            steps,
            notes: vec![
            "Banc mécanique en temps virtuel. Les consignes proviennent de la séquence du montage."
                .into(),
        ],
        },
    )
}
