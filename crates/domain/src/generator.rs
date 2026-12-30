#[path = "generators/builder.rs"]
mod builder;
#[path = "generators/industrial.rs"]
mod industrial;
#[path = "generators/machine.rs"]
mod machine;
#[path = "generators/mechatronics.rs"]
mod mechatronics;
#[path = "generators/supplies.rs"]
mod supplies;
#[path = "generators/timer.rs"]
mod timer;
use crate::{commands::validate_project, *};

pub fn generate(
    intent: &DesignIntent,
    cat: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    if !intent.input_voltage.is_finite()
        || !(1.0..=24.0).contains(&intent.input_voltage)
        || !intent.load_current.is_finite()
        || !(0.01..=3.0).contains(&intent.load_current)
    {
        return Err("Les gabarits couvrent 1–24 V et 0,01–3 A.".into());
    }
    if ["conveyorCell", "pneumaticStation", "robotArm"].contains(&intent.template.as_str()) {
        return industrial::generate(intent, cat);
    }
    if intent.template == "machineCarriage" {
        return machine::generate(intent, cat);
    }
    if ![
        "powerDriver",
        "resistorLab",
        "motorDriver",
        "linearSupply",
        "rectifierSupply",
        "timerOscillator",
        "opticalLab",
        "displayLab",
        "gardenRobot",
        "rainwaterSystem",
        "solarCharging",
    ]
    .contains(&intent.template.as_str())
    {
        return Err("Gabarit inconnu.".into());
    }
    if [
        "opticalLab",
        "displayLab",
        "gardenRobot",
        "rainwaterSystem",
        "solarCharging",
    ]
    .contains(&intent.template.as_str())
    {
        return mechatronics::generate(intent, cat);
    }
    if intent.template == "timerOscillator" {
        return timer::generate(intent, cat);
    }
    if ["linearSupply", "rectifierSupply"].contains(&intent.template.as_str()) {
        return supplies::generate(intent, cat);
    }
    let mut p = blank(intent);
    if p.board.width < 100.0 || p.board.height < 75.0 {
        return Err("Le gabarit nécessite au moins 100 × 75 mm.".into());
    }
    let sx = p.board.width / 120.0;
    let sy = p.board.height / 90.0;
    let mut placements = if intent.template == "resistorLab" {
        vec![
            ("source", "supply-dc", "J1", 20., 45.),
            ("load", "resistor-power", "R1", 70., 45.),
        ]
    } else {
        vec![
            ("source", "supply-dc", "J1", 15., 22.),
            ("fuse", "fuse", "F1", 42., 22.),
            ("load", "resistor-power", "R1", 85., 22.),
            ("mosfet", "mosfet-n", "Q1", 85., 50.),
            ("esp32", "esp32-devkit", "U1", 35., 53.),
            ("gate", "resistor", "R2", 65., 50.),
            ("pulldown", "resistor", "R3", 68., 65.),
            ("led", "led", "D1", 98., 67.),
            ("led-r", "resistor", "R4", 98., 79.),
            ("decouple", "electrolytic", "C1", 106., 35.),
            ("ntc", "ntc", "RT1", 81., 78.),
            ("ntc-r", "resistor", "R5", 66., 78.),
        ]
    };
    if intent.template == "motorDriver" {
        placements.iter_mut().find(|p| p.0 == "load").unwrap().1 = "motor";
        placements.push(("flyback", "schottky", "D2", 108., 50.));
    }
    for (id, def, reference, x, y) in placements {
        let d = cat
            .iter()
            .find(|d| d.id == def)
            .ok_or("Définition absente du catalogue")?;
        if !p.definitions.iter().any(|x| x.id == def) {
            p.definitions.push(d.clone());
        }
        p.components.push(ComponentInstance {
            placement_locked: None,
            id: id.into(),
            definition_id: def.into(),
            reference: reference.into(),
            position: Point {
                x: x * sx,
                y: y * sy,
            },
            rotation: 0.,
            values: d
                .parameters
                .iter()
                .map(|v| (v.key.clone(), v.initial))
                .collect(),
        });
    }
    let set = |p: &mut ProjectSnapshot, id: &str, key: &str, v: f64| {
        p.components
            .iter_mut()
            .find(|c| c.id == id)
            .unwrap()
            .values
            .insert(key.into(), v);
    };
    set(&mut p, "source", "voltage", intent.input_voltage);
    set(
        &mut p,
        "load",
        "resistance",
        intent.input_voltage / intent.load_current,
    );
    if intent.template == "motorDriver" {
        set(&mut p, "load", "voltageRating", intent.input_voltage);
    } else {
        set(
            &mut p,
            "load",
            "ratedPower",
            (intent.input_voltage * intent.load_current * 2.0).max(1.0),
        );
    }
    fn net(p: &mut ProjectSnapshot, id: &str, name: &str, pins: &[(&str, &str)]) {
        p.nets.push(Net {
            id: id.into(),
            name: name.into(),
            nodes: pins
                .iter()
                .map(|(c, p)| PinRef {
                    component_id: (*c).into(),
                    pin_id: (*p).into(),
                })
                .collect(),
        });
    }
    if intent.template == "resistorLab" {
        net(&mut p, "vin", "VIN", &[("source", "1"), ("load", "1")]);
        net(&mut p, "ground", "GND", &[("source", "2"), ("load", "2")]);
    } else {
        set(&mut p, "gate", "resistance", 100.);
        set(&mut p, "pulldown", "resistance", 100000.);
        set(&mut p, "led-r", "resistance", 1000.);
        set(&mut p, "ntc-r", "resistance", 10000.);
        set(
            &mut p,
            "fuse",
            "ratedCurrent",
            (intent.load_current * 1.5).max(0.05),
        );
        net(&mut p, "vin", "VIN", &[("source", "1"), ("fuse", "1")]);
        net(
            &mut p,
            "protected",
            "VPROT",
            &[("fuse", "2"), ("load", "1"), ("decouple", "1")],
        );
        net(&mut p, "drain", "DRAIN", &[("load", "2"), ("mosfet", "2")]);
        net(&mut p, "pwm", "PWM", &[("esp32", "21"), ("gate", "1")]);
        net(
            &mut p,
            "gate-net",
            "GATE",
            &[("gate", "2"), ("mosfet", "1"), ("pulldown", "1")],
        );
        net(
            &mut p,
            "logic",
            "3V3",
            &[("esp32", "1"), ("led-r", "1"), ("ntc-r", "1")],
        );
        net(&mut p, "led-anode", "LED", &[("led-r", "2"), ("led", "1")]);
        net(
            &mut p,
            "sense",
            "TEMP",
            &[("ntc-r", "2"), ("ntc", "1"), ("esp32", "5")],
        );
        net(
            &mut p,
            "ground",
            "GND",
            &[
                ("source", "2"),
                ("mosfet", "3"),
                ("pulldown", "2"),
                ("esp32", "14"),
                ("esp32", "20"),
                ("esp32", "26"),
                ("decouple", "2"),
                ("led", "2"),
                ("ntc", "2"),
            ],
        );
    }
    if intent.template == "motorDriver" {
        p.nets
            .iter_mut()
            .find(|n| n.id == "protected")
            .unwrap()
            .nodes
            .push(PinRef {
                component_id: "flyback".into(),
                pin_id: "2".into(),
            });
        p.nets
            .iter_mut()
            .find(|n| n.id == "drain")
            .unwrap()
            .nodes
            .push(PinRef {
                component_id: "flyback".into(),
                pin_id: "1".into(),
            });
    }
    crate::document::initialize_symbols(&mut p);
    crate::symbols::arrange_new(&mut p)?;
    validate_project(&p)?;
    crate::pcb::fit_template(&mut p)?;
    validate_project(&p)?;
    Ok(p)
}

pub fn demo(cat: &[ComponentDefinition]) -> ProjectSnapshot {
    generate(
        &DesignIntent {
            name: "Power Lab · ESP32".into(),
            template: "powerDriver".into(),
            input_voltage: 12.0,
            load_current: 1.0,
            board_width: 120.0,
            board_height: 90.0,
        },
        cat,
    )
    .expect("valid demo")
}

fn blank(intent: &DesignIntent) -> ProjectSnapshot {
    let mut project = document::empty(
        "power-lab".into(),
        intent.name.clone(),
        intent.board_width,
        intent.board_height,
    );
    project.firmware.source = include_str!("../../../data/firmware/power-driver.cpp").into();
    project
}
