use super::builder::Builder;
use crate::*;
use std::collections::BTreeMap;
fn pos(x: f64, y: f64, z: f64) -> Vector3 {
    Vector3 { x, y, z }
}
fn object(
    id: &str,
    name: &str,
    kind: &str,
    position: Vector3,
    size: Vector3,
    capacity: f64,
    initial: f64,
) -> WorldObject {
    WorldObject {
        group: None,
        id: id.into(),
        name: name.into(),
        kind: kind.into(),
        position,
        size,
        rotation: 0.,
        tilt_x: 0.,
        tilt_z: 0.,
        capacity,
        initial,
    }
}
fn place(w: &mut WorldScene, id: &str, p: Vector3, target: Option<&str>) {
    w.placements.insert(
        id.into(),
        WorldPlacement {
            position: p,
            yaw: 0.,
            pitch: 0.,
            target: target.map(str::to_string),
            drives: None,
        },
    );
}
pub(super) fn generate(
    intent: &DesignIntent,
    cat: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    if intent.board_width < 160. || intent.board_height < 110. {
        return Err("Les scènes de robotique nécessitent une carte d’au moins 160 × 110 mm (modules hors carte représentés par leur connecteur).".into());
    }
    let mut b = Builder::new(intent, cat);
    let mut w = WorldScene::default();
    let solar = intent.template == "solarCharging";
    if solar {
        b.part("panel", "solar-panel-6v-6w", "PV1", 22., 28.)?;
        b.part("charger", "solar-charger-liion-1s", "CH1", 60., 28.)?;
        b.part("battery", "battery-liion-18650", "BT1", 85., 55.)?;
        b.part("load", "resistor-power", "R1", 90., 25.)?;
        b.value("battery", "stateOfCharge", 0.3);
        b.value("load", "resistance", 100.);
        b.net(
            "ground",
            "GND",
            &[
                ("panel", "2"),
                ("charger", "2"),
                ("charger", "4"),
                ("battery", "2"),
                ("load", "2"),
            ],
        );
        b.net("panel-voltage", "PV", &[("panel", "1"), ("charger", "1")]);
        b.net(
            "battery-voltage",
            "VBAT",
            &[("battery", "1"), ("charger", "3"), ("load", "1")],
        );
        place(&mut w, "panel", pos(-1., 0.1, 0.), None);
        place(&mut w, "battery", pos(1., 0.1, 0.), None);
        b.p.firmware.source =
            "// Cette scène est un circuit autonome sans microcontrôleur.\n".into();
        b.p.simulation_settings.duration = 3600.;
    } else {
        let robot = ["gardenRobot", "rainwaterSystem"].contains(&intent.template.as_str());
        b.part("source", "supply-dc", "PS1", 12., 12.)?;
        b.value("source", "voltage", if robot { 12. } else { 5. });
        b.part("esp32", "esp32-devkit", "U1", 32., 51.)?;
        b.part("lcd", "lcd-162-i2c", "LCD1", 78., 15.)?;
        let mut g = vec![("source", "2"), ("esp32", "14"), ("lcd", "2")];
        let mut five = vec![("lcd", "1")];
        let mut logic = vec![("esp32", "1")];
        let mut twelve = vec![("source", "1")];
        b.part("sda-pullup", "resistor", "R_SDA", 53., 30.)?;
        b.part("scl-pullup", "resistor", "R_SCL", 64., 30.)?;
        b.value("sda-pullup", "resistance", 4700.);
        b.value("scl-pullup", "resistance", 4700.);
        logic.extend([("sda-pullup", "1"), ("scl-pullup", "1")]);
        if robot {
            b.part("buck", "buck-lm2596", "DC1", 15., 30.)?;
            b.value("buck", "outputVoltage", 5.);
            g.extend([("buck", "2"), ("buck", "4")]);
            twelve.push(("buck", "1"));
            five.push(("buck", "3"));
        } else {
            five.push(("source", "1"));
        }
        b.net("sda", "SDA", &[("esp32", "25"), ("lcd", "3")]);
        b.net("scl", "SCL", &[("esp32", "22"), ("lcd", "4")]);
        for (net, id) in [("sda", "sda-pullup"), ("scl", "scl-pullup")] {
            b.p.nets
                .iter_mut()
                .find(|n| n.id == net)
                .unwrap()
                .nodes
                .push(PinRef {
                    component_id: id.into(),
                    pin_id: "2".into(),
                });
        }
        place(&mut w, "lcd", pos(-1., 1., -1.), None);
        match intent.template.as_str() {
            "opticalLab" => {
                for (id, def, r, x, y) in [
                    ("laser", "laser-5v", "LS1", 60., 47.),
                    ("receiver", "laser-receiver", "RX1", 88., 47.),
                    ("pir", "pir-hcsr501", "PIR1", 62., 70.),
                ] {
                    b.part(id, def, r, x, y)?;
                    g.push((id, "2"));
                    five.push((id, "1"));
                }
                b.net("barrier", "BEAM", &[("receiver", "3"), ("esp32", "7")]);
                b.net("motion", "MOTION", &[("pir", "3"), ("esp32", "11")]);
                place(&mut w, "laser", pos(-1.5, 0.6, 0.), None);
                place(&mut w, "receiver", pos(1.5, 0.6, 0.), Some("laser"));
                place(&mut w, "pir", pos(-1.5, 1., -1.), None);
                w.objects.push(object(
                    "obstacle",
                    "Bloc mobile",
                    "block",
                    pos(0., 0.6, 1.),
                    pos(0.3, 0.8, 0.3),
                    1.,
                    0.,
                ));
                w.objects.push(object(
                    "person",
                    "Personne mobile",
                    "person",
                    pos(0., 0.9, -0.5),
                    pos(0.4, 1.8, 0.4),
                    1.,
                    0.,
                ));
                b.p.firmware.source =
                    include_str!("../../../../data/firmware/optical-lab.cpp").into();
            }
            "displayLab" => {
                b.part("oled", "oled-12864-i2c", "OLED1", 78., 47.)?;
                b.part("matrix", "led-matrix-max7219", "LED1", 81., 72.)?;
                b.part("buffer", "logic-buffer-3v3-5v", "BUF1", 54., 55.)?;
                g.push(("buffer", "2"));
                five.push(("buffer", "1"));
                g.extend([("oled", "2"), ("matrix", "2")]);
                logic.push(("oled", "1"));
                five.push(("matrix", "1"));
                for (name, device_pin) in [("sda", "3"), ("scl", "4")] {
                    b.p.nets
                        .iter_mut()
                        .find(|n| n.id == name)
                        .unwrap()
                        .nodes
                        .push(PinRef {
                            component_id: "oled".into(),
                            pin_id: device_pin.into(),
                        });
                }
                b.net("din", "LED_DATA_3V3", &[("esp32", "27"), ("buffer", "3")]);
                b.net(
                    "clock",
                    "LED_CLOCK_3V3",
                    &[("esp32", "28"), ("buffer", "4")],
                );
                b.net("latch", "LED_LOAD_3V3", &[("esp32", "29"), ("buffer", "5")]);
                b.net("din-5v", "LED_DATA_5V", &[("buffer", "6"), ("matrix", "3")]);
                b.net(
                    "clock-5v",
                    "LED_CLOCK_5V",
                    &[("buffer", "7"), ("matrix", "4")],
                );
                b.net(
                    "latch-5v",
                    "LED_LOAD_5V",
                    &[("buffer", "8"), ("matrix", "5")],
                );
                place(&mut w, "oled", pos(0., 1., 0.), None);
                place(&mut w, "matrix", pos(1., 1., 0.), None);
                b.p.firmware.source =
                    include_str!("../../../../data/firmware/display-lab.cpp").into();
            }
            _ => {
                b.part("pump", "pump-12v", "P1", 100., 43.)?;
                b.part("pump-driver", "hbridge-module", "H1", 72., 44.)?;
                g.extend([("pump-driver", "2"), ("pump-driver", "5")]);
                twelve.push(("pump-driver", "1"));
                logic.extend([("pump-driver", "3"), ("pump-driver", "6")]);
                b.net(
                    "pump-control",
                    "PUMP",
                    &[("esp32", "21"), ("pump-driver", "4")],
                );
                b.net("pump-plus", "PUMP+", &[("pump-driver", "7"), ("pump", "1")]);
                b.net(
                    "pump-minus",
                    "PUMP-",
                    &[("pump-driver", "8"), ("pump", "2")],
                );
                b.part("level", "water-float", "LV1", 66., 72.)?;
                g.push(("level", "2"));
                logic.push(("level", "1"));
                b.net("level-signal", "LEVEL", &[("level", "3"), ("esp32", "7")]);
                w.objects.push(object(
                    "storage",
                    "Réserve de pluie",
                    "tank",
                    pos(-1., 0.5, 0.),
                    pos(0.8, 1., 0.8),
                    40.,
                    0.6,
                ));
                w.objects.push(object(
                    "roof",
                    "Toiture collectrice",
                    "roof",
                    pos(-1., 1.8, 0.),
                    pos(1.5, 0.08, 1.5),
                    10.,
                    0.,
                ));
                place(&mut w, "level", pos(-1., 0.6, 0.), Some("storage"));
                place(&mut w, "pump", pos(0., 0.1, 0.), None);
                b.part("rain-valve", "valve-12v", "V1", 107., 17.)?;
                twelve.push(("rain-valve", "1"));
                g.push(("rain-valve", "2"));
                w.water_links.push(WaterLink {
                    id: "collection".into(),
                    from: "roof".into(),
                    to: "storage".into(),
                    actuator: "rain-valve".into(),
                    gate: None,
                });
                if intent.template == "gardenRobot" {
                    b.part("soil", "soil-capacitive", "SM1", 50., 72.)?;
                    g.push(("soil", "2"));
                    logic.push(("soil", "1"));
                    b.net("soil-signal", "SOIL", &[("soil", "3"), ("esp32", "5")]);
                    b.part("servo", "servo-micro-180", "SRV1", 102., 72.)?;
                    g.push(("servo", "2"));
                    five.push(("servo", "1"));
                    b.net("servo-pwm", "SERVO", &[("esp32", "27"), ("servo", "3")]);
                    b.part("actuator", "linear-actuator-100mm", "ACT1", 55., 58.)?;
                    b.part("axis-driver", "hbridge-module", "H2", 80., 58.)?;
                    twelve.push(("axis-driver", "1"));
                    logic.extend([("axis-driver", "3"), ("axis-driver", "6")]);
                    g.push(("axis-driver", "2"));
                    b.net("extend", "EXTEND", &[("esp32", "9"), ("axis-driver", "4")]);
                    b.net(
                        "retract",
                        "RETRACT",
                        &[("esp32", "10"), ("axis-driver", "5")],
                    );
                    b.net(
                        "axis-a",
                        "AXIS_A",
                        &[("axis-driver", "7"), ("actuator", "1")],
                    );
                    b.net(
                        "axis-b",
                        "AXIS_B",
                        &[("axis-driver", "8"), ("actuator", "2")],
                    );
                    w.objects.push(object(
                        "bed",
                        "Bac de culture",
                        "soil",
                        pos(1., 0.2, 0.),
                        pos(1., 0.4, 0.7),
                        2.,
                        0.15,
                    ));
                    w.objects.push(object(
                        "tool",
                        "Chariot d’arrosage",
                        "block",
                        pos(0., 0.8, 0.),
                        pos(0.15, 0.12, 0.15),
                        1.,
                        0.,
                    ));
                    place(&mut w, "soil", pos(1., 0.3, 0.), Some("bed"));
                    place(&mut w, "actuator", pos(0., 0.8, 0.), None);
                    w.placements.get_mut("actuator").unwrap().drives = Some("tool".into());
                    place(&mut w, "servo", pos(0., 0.8, 0.5), None);
                    w.water_links.push(WaterLink {
                        id: "watering".into(),
                        from: "storage".into(),
                        to: "bed".into(),
                        actuator: "pump".into(),
                        gate: None,
                    });
                    b.p.firmware.source =
                        include_str!("../../../../data/firmware/garden-robot.cpp").into();
                } else {
                    b.part("flow", "water-flow-yfs201", "FL1", 50., 72.)?;
                    g.push(("flow", "2"));
                    five.push(("flow", "1"));
                    b.net("flow-signal", "FLOW", &[("flow", "3"), ("esp32", "8")]);
                    w.objects.push(object(
                        "reuse",
                        "Cuve de réutilisation",
                        "tank",
                        pos(1., 0.4, 0.),
                        pos(0.7, 0.8, 0.7),
                        20.,
                        0.1,
                    ));
                    w.water_links.push(WaterLink {
                        id: "recycling".into(),
                        from: "storage".into(),
                        to: "reuse".into(),
                        actuator: "pump".into(),
                        gate: None,
                    });
                    place(&mut w, "flow", pos(0.5, 0.2, 0.), Some("recycling"));
                    w.environment.rain = 12.;
                    b.p.firmware.source =
                        include_str!("../../../../data/firmware/rainwater-system.cpp").into();
                }
            }
        }
        b.net("ground", "GND", &g);
        b.net("five-volts", "5V", &five);
        b.net("logic-volts", "3V3", &logic);
        if robot {
            b.net("supply", "12V", &twelve);
        }
        b.p.firmware.source = format!(
            "{}\n{}",
            include_str!("../../../../data/firmware/lcd-world.h"),
            b.p.firmware.source
        );
        b.p.simulation_settings.duration = 120.;
    }
    b.p.schema_version = 3;
    b.p.world = Some(w);
    b.p.simulation_recipe = Some(SimulationRecipe {
        probes: if solar {
            vec![
                Probe::Component {
                    component_id: "panel".into(),
                    quantity: "current".into(),
                },
                Probe::Component {
                    component_id: "charger".into(),
                    quantity: "current".into(),
                },
                Probe::Component {
                    component_id: "battery".into(),
                    quantity: "stateOfCharge".into(),
                },
            ]
        } else {
            vec![]
        },
        firmware: if solar {
            None
        } else {
            Some(FirmwareBinding {
                component_id: "esp32".into(),
                mode: "bench".into(),
                target: "esp32".into(),
            })
        },
        physics: BTreeMap::new(),
        ..Default::default()
    });
    b.finish()
}
