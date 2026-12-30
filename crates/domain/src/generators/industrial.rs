//! Reference machines are ordinary editable parts, actuators and time-stamped commands.
use super::machine;
use crate::*;
fn v(x: f64, y: f64, z: f64) -> Vector3 {
    Vector3 { x, y, z }
}
fn part(id: &str, name: &str, parent: Option<&str>, at: Vector3, size: Vector3) -> AssemblyPart {
    AssemblyPart {
        id: id.into(),
        name: name.into(),
        parent_id: parent.map(str::to_owned),
        position: at,
        rotation: Vector3::default(),
        step_source: None,
        features: vec![machine::block(size.x, size.y, size.z)],
        joint: None,
    }
}
fn joint(kind: &str, axis: Vector3, travel: f64) -> GuidedJoint {
    GuidedJoint {
        pinion_radius_mm: Some(5.),
        kind: kind.into(),
        axis,
        travel,
        inertia: 0.15,
        friction: 0.04,
        drive: None,
        sensor: None,
    }
}
fn axis(id: &str, drive: PlantDrive) -> PlantAxis {
    PlantAxis {
        part_id: id.into(),
        enable_pin: Some(Terminal {
            instance_id: "drive".into(),
            component_id: "switch".into(),
            pin_id: "1".into(),
        }),
        drive,
    }
}
fn body(id: &str, mass: f64) -> PlantBody {
    PlantBody {
        part_id: id.into(),
        mass_kg: mass,
        friction: 0.55,
    }
}
fn step(time: f64, part: &str, demand: f64) -> PlantStep {
    PlantStep {
        time,
        part_id: part.into(),
        demand,
    }
}
pub fn generate(
    intent: &DesignIntent,
    cat: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    let (mut p, mut a) = machine::electronics(intent, cat)?;
    let offset = p.board.height / 2. + 65.;
    let mut plant = MachinePlant {
        bodies: vec![],
        axes: vec![],
        steps: vec![],
        robot_chain: vec![],
        tool_offset: v(0., 0., 0.),
    };
    match intent.template.as_str() {
        "conveyorCell" => {
            a.parts.extend([
                part(
                    "belt",
                    "Convoyeur",
                    None,
                    v(0., offset, 0.),
                    v(210., 55., 8.),
                ),
                part(
                    "load",
                    "Pièce transportée",
                    None,
                    v(-76., offset, 8.2),
                    v(18., 18., 15.),
                ),
                part(
                    "stop",
                    "Butée de sortie",
                    None,
                    v(90., offset, 8.),
                    v(5., 55., 24.),
                ),
                part(
                    "guide",
                    "Support du pousseur",
                    None,
                    v(-40., offset + 42., 0.),
                    v(80., 12., 8.),
                ),
            ]);
            let mut slider = part(
                "pusher",
                "Pousseur",
                Some("guide"),
                v(0., -9., 10.),
                v(20., 8., 8.),
            );
            slider.joint = Some(joint("slider", v(0., -1., 0.), 26.));
            a.parts.push(slider);
            plant.bodies = vec![body("load", 0.05), body("pusher", 0.12)];
            plant.axes = vec![
                axis("belt", PlantDrive::Belt { speed_mm_s: 65. }),
                axis(
                    "pusher",
                    PlantDrive::Servo {
                        stiffness: 400.,
                        damping: 15.,
                        max_effort: 20.,
                    },
                ),
            ];
            plant.steps = vec![
                step(0., "belt", 1.),
                step(0.5, "pusher", 1.),
                step(1., "pusher", 0.),
                step(3., "belt", 0.),
            ];
        }
        "pneumaticStation" => {
            a.parts.push(part(
                "cylinder",
                "Corps du vérin",
                None,
                v(0., offset, 0.),
                v(60., 24., 24.),
            ));
            let mut rod = part(
                "rod",
                "Tige du vérin",
                Some("cylinder"),
                v(38., 0., 8.),
                v(16., 8., 8.),
            );
            rod.joint = Some(joint("slider", v(1., 0., 0.), 60.));
            a.parts.push(rod);
            plant.bodies.push(body("rod", 0.35));
            plant.axes.push(axis(
                "rod",
                PlantDrive::Cylinder {
                    bore_mm: 16.,
                    rod_mm: 6.,
                    dead_cm3: 2.,
                    supply_bar: 4.,
                    orifice_mm2: 0.18,
                    leak_mm2: 0.,
                },
            ));
            plant.steps = vec![step(0.2, "rod", 1.), step(1.5, "rod", 0.)];
        }
        "robotArm" => {
            a.parts.push(part(
                "base",
                "Socle",
                None,
                v(0., offset, 0.),
                v(60., 55., 12.),
            ));
            let mut parent = "base".to_owned();
            for (i, (rotation, height)) in [
                (v(0., 0., 1.), 30.),
                (v(0., 1., 0.), 50.),
                (v(0., 1., 0.), 45.),
                (v(0., 0., 1.), 23.),
                (v(0., 1., 0.), 18.),
                (v(0., 0., 1.), 14.),
            ]
            .into_iter()
            .enumerate()
            {
                let id = format!("axis{}", i + 1);
                let previous = a.parts.last().unwrap().features[0].depth;
                let mut link = part(
                    &id,
                    &format!("Axe {}", i + 1),
                    Some(&parent),
                    v(0., 0., previous),
                    v(12., 12., height),
                );
                link.joint = Some(joint("pivot", rotation, 140.));
                a.parts.push(link);
                plant.bodies.push(body(&id, 0.08));
                plant.axes.push(axis(
                    &id,
                    PlantDrive::Servo {
                        stiffness: 14.,
                        damping: 1.2,
                        max_effort: 5.,
                    },
                ));
                plant
                    .steps
                    .push(step(0.2, &id, [0.2, 0.24, 0.18, 0.12, 0.35, 0.1][i]));
                plant.robot_chain.push(id.clone());
                parent = id;
            }
            plant.tool_offset = v(0., 0., 14.);
        }
        _ => return Err("Machine inconnue".into()),
    }
    a.plant = Some(plant);
    p.assembly = Some(a);
    commands::validate_project(&p)?;
    Ok(p)
}
