use super::builder::Builder;
use crate::*;
fn panel(
    intent: &DesignIntent,
    cat: &[ComponentDefinition],
    driver: bool,
) -> DomainResult<ProjectSnapshot> {
    let mut b = Builder::new(intent, cat);
    for (id, kind, r, x, y) in [
        ("mcu", "esp32-devkit", "U1", 34., 42.),
        ("bus", "sn65hvd72-smd", "U2", 73., 26.),
        ("term", "resistor", "R1", 90., 25.),
        ("logic", "supply-dc", "J1", 20., 12.),
        ("plug", "header-3", "J2", 95., 12.),
    ] {
        b.part(id, kind, r, x, y)?;
    }
    b.value("term", "resistance", 120.);
    b.value("logic", "voltage", 3.3);
    b.net("vcc", "3V3", &[("mcu", "1"), ("bus", "8"), ("logic", "1")]);
    b.net("tx", "TX2", &[("mcu", "30"), ("bus", "4")]);
    b.net("rx", "RX2", &[("mcu", "31"), ("bus", "1")]);
    b.net("de", "ENABLE", &[("mcu", "32"), ("bus", "2"), ("bus", "3")]);
    b.net("plus", "D1", &[("bus", "6"), ("term", "1"), ("plug", "1")]);
    b.net("minus", "D0", &[("bus", "7"), ("term", "2"), ("plug", "2")]);
    let mut ground = vec![("bus", "5"), ("mcu", "14"), ("logic", "2"), ("plug", "3")];
    if driver {
        for (id, k, r, x, y) in [
            ("motor", "motor", "M1", 88., 58.),
            ("switch", "mosfet-n", "Q1", 69., 61.),
            ("power", "supply-dc", "J3", 105., 42.),
            ("gate", "resistor", "R2", 53., 72.),
            ("sense", "resistor", "R3", 45., 11.),
            ("diode", "schottky", "D1", 104., 62.),
        ] {
            b.part(id, k, r, x, y)?;
        }
        b.value("power", "voltage", 12.);
        b.value("gate", "resistance", 100000.);
        b.value("sense", "resistance", 10000.);
        b.net(
            "supply",
            "12V",
            &[("power", "1"), ("motor", "1"), ("diode", "2")],
        );
        b.net(
            "drain",
            "DRAIN",
            &[("motor", "2"), ("switch", "2"), ("diode", "1")],
        );
        b.net(
            "gate",
            "RUN",
            &[("mcu", "21"), ("gate", "1"), ("switch", "1")],
        );
        b.net("limit", "LIMIT", &[("mcu", "5"), ("sense", "1")]);
        ground.extend([
            ("power", "2"),
            ("switch", "3"),
            ("gate", "2"),
            ("sense", "2"),
        ]);
    }
    b.net("ground", "GND", &ground);
    b.p.firmware.source = if driver {
        include_str!("../../../../data/firmware/machine-drive.cpp")
    } else {
        include_str!("../../../../data/firmware/machine-controller.cpp")
    }
    .into();
    b.finish()
}
fn vec3(x: f64, y: f64, z: f64) -> Vector3 {
    Vector3 { x, y, z }
}
fn terminal(instance: &str, c: &str, p: &str) -> Terminal {
    Terminal {
        instance_id: instance.into(),
        component_id: c.into(),
        pin_id: p.into(),
    }
}
pub(super) fn block(w: f64, h: f64, depth: f64) -> SketchFeature {
    SketchFeature {
        operation: "add".into(),
        center: Point::default(),
        radius: 0.,
        base: 0.,
        depth,
        profile: [(-w, -h), (w, -h), (w, h), (-w, h)]
            .into_iter()
            .map(|(x, y)| Point {
                x: x / 2.,
                y: y / 2.,
            })
            .collect(),
    }
}
pub(super) fn electronics(
    intent: &DesignIntent,
    cat: &[ComponentDefinition],
) -> DomainResult<(ProjectSnapshot, MachineAssembly)> {
    let mut p = panel(intent, cat, false)?;
    let d = panel(intent, cat, true)?;
    let spacing = p.board.width + 12.;
    let mut mounts = vec![];
    for (id, name, x) in [
        ("control", "Commande", -spacing / 2.),
        ("drive", "Entraînement", spacing / 2.),
    ] {
        mounts.push(BoardMount {
            id: id.into(),
            name: name.into(),
            design_id: id.into(),
            position: vec3(x, 0., 0.),
            rotation: Vector3::default(),
            parent_id: None,
            program: None,
        });
    }
    let wires = ["D1", "D0", "Commun"]
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let pin = (i + 1).to_string();
            Conductor {
                id: format!("W{i}"),
                name: n.to_string(),
                from: terminal("control", "plug", &pin),
                to: terminal("drive", "plug", &pin),
                via: vec![],
                length_mm: spacing + 30.,
                section_mm2: 0.5,
            }
        })
        .collect();
    p.schema_version = 4;
    let assembly = MachineAssembly {
        qualification: None,
        plant: None,
        active: "control".into(),
        active_name: "Commande".into(),
        designs: vec![BoardDesign::capture(
            &d,
            "drive".into(),
            "Entraînement".into(),
        )],
        mounts,
        wires,
        parts: vec![],
    };
    Ok((p, assembly))
}

pub fn generate(
    intent: &DesignIntent,
    cat: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    let (mut p, mut a) = electronics(intent, cat)?;
    let spacing = p.board.width + 12.;
    let mut base = AssemblyPart {
        step_source: None,
        id: "plate".into(),
        name: "Platine".into(),
        parent_id: None,
        position: vec3(0., 0., -10.),
        rotation: Vector3::default(),
        features: vec![block(2. * spacing + 15., p.board.height + 64., 5.)],
        joint: None,
    };
    for mount in &mut a.mounts {
        let x = mount.position.x;
        mount.parent_id = Some(base.id.clone());
        mount.position.z = -base.position.z;
        for dx in [-1., 1.] {
            for dy in [-1., 1.] {
                base.features.push(SketchFeature {
                    operation: "cut".into(),
                    center: Point {
                        x: x + dx * (p.board.width / 2. - 4.),
                        y: dy * (p.board.height / 2. - 4.),
                    },
                    radius: 1.6,
                    base: -1.,
                    depth: 7.,
                    profile: vec![],
                });
            }
        }
    }
    let slide = AssemblyPart {
        step_source: None,
        id: "carriage".into(),
        name: "Chariot".into(),
        parent_id: Some("plate".into()),
        position: vec3(-20., -p.board.height / 2. - 14., 5.),
        rotation: Vector3::default(),
        features: vec![block(36., 20., 12.)],
        joint: Some(GuidedJoint {
            pinion_radius_mm: Some(5.),
            kind: "slider".into(),
            axis: vec3(1., 0., 0.),
            travel: 20.,
            inertia: 0.05,
            friction: 0.02,
            drive: Some(terminal("drive", "motor", "1")),
            sensor: Some(terminal("drive", "mcu", "5")),
        }),
    };
    a.parts = vec![base, slide];
    p.assembly = Some(a);
    crate::commands::validate_project(&p)?;
    Ok(p)
}
