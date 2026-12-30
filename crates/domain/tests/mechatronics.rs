use gen_domain::{catalog::builtin_catalog, simulation::engine::Circuit, *};
use std::sync::atomic::AtomicBool;
fn fixture(template: &str) -> ProjectSnapshot {
    generator::generate(
        &DesignIntent {
            name: template.into(),
            template: template.into(),
            input_voltage: 12.,
            load_current: 1.,
            board_width: 200.,
            board_height: 140.,
        },
        &builtin_catalog(),
    )
    .unwrap()
}
fn advance(c: &mut Circuit, time: f64) {
    while c.time() + 1e-12 < time {
        c.advance_step(time, &AtomicBool::new(false)).unwrap();
    }
}
fn drive(c: &mut Circuit, pin: &str, voltage: f64) {
    c.set_pin_voltage(
        &PinRef {
            component_id: "esp32".into(),
            pin_id: pin.into(),
        },
        Some(voltage),
    )
    .unwrap();
}
#[test]
fn all_five_examples_validate_and_solve_without_mutating_their_documents() {
    for template in [
        "opticalLab",
        "displayLab",
        "gardenRobot",
        "rainwaterSystem",
        "solarCharging",
    ] {
        let p = fixture(template);
        let before = serde_json::to_vec(&p).unwrap();
        let mut c =
            Circuit::new(&p, &p.simulation_settings).unwrap_or_else(|e| panic!("{template}: {e}"));
        advance(&mut c, 0.03);
        assert!(c.snapshot().world.is_some());
        assert_eq!(before, serde_json::to_vec(&p).unwrap());
    }
}
#[test]
fn a_new_scene_uses_the_board_ambient_within_the_outdoor_range() {
    let mut p = fixture("displayLab");
    p.simulation_settings.ambient = 28.;
    p.world.as_mut().unwrap().environment.temperature = 12.;
    let weather =
        |project: &ProjectSnapshot| world::Runtime::new(project).frame().unwrap().environment;
    assert_eq!(weather(&p).temperature, 12.);
    p.world = None;
    assert_eq!(weather(&p).temperature, 28.);
    p.simulation_settings.ambient = 125.;
    let outdoors = weather(&p);
    assert_eq!(outdoors.temperature, 85.);
    world::validate_environment(&outdoors).unwrap();
}
#[test]
fn moved_block_cuts_actual_receiver_voltage_and_recipe_replays_identically() {
    let mut p = fixture("opticalLab");
    p.simulation_recipe.as_mut().unwrap().stimuli = vec![SimulationStimulus::MoveObject {
        time: 0.02,
        object_id: "obstacle".into(),
        position: Vector3 {
            x: 0.,
            y: 0.6,
            z: 0.,
        },
    }];
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.01);
    assert!(c.snapshot().nodes["barrier"] < 0.01);
    advance(&mut c, 0.03);
    assert!(c.snapshot().nodes["barrier"] > 3.2);
    let first = c.snapshot().nodes["barrier"];
    let mut replay = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut replay, 0.03);
    assert_eq!(replay.snapshot().nodes["barrier"], first);
    c.schedule(SimulationStimulus::MoveObject {
        time: c.time(),
        object_id: "obstacle".into(),
        position: Vector3 {
            x: 0.,
            y: 0.6,
            z: 1.,
        },
    })
    .unwrap();
    assert!(c.snapshot().nodes["barrier"] < 0.01);
}
#[test]
fn pir_requires_movement_and_holds_its_electrical_output() {
    let p = fixture("opticalLab");
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 0.01);
    assert!(c.snapshot().nodes["motion"] < 0.01);
    c.schedule(SimulationStimulus::MoveObject {
        time: c.time(),
        object_id: "person".into(),
        position: Vector3 {
            x: 0.1,
            y: 0.9,
            z: -0.5,
        },
    })
    .unwrap();
    assert!(c.snapshot().nodes["motion"] > 3.2);
    advance(&mut c, 0.1);
    assert!(c.snapshot().nodes["motion"] > 3.2);
}
#[test]
fn water_is_conserved_and_real_drive_moves_a_linear_actuator() {
    let mut p = fixture("gardenRobot");
    p.world.as_mut().unwrap().environment.evaporation = 0.;
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    drive(&mut c, "21", 3.3);
    drive(&mut c, "9", 3.3);
    drive(&mut c, "10", 0.);
    advance(&mut c, 0.5);
    let s = c.snapshot();
    let world = s.world.unwrap();
    let amount = |id: &str| world.objects.iter().find(|o| o.id == id).unwrap().amount;
    assert!(amount("storage") < 24.);
    assert!(amount("bed") > 0.3);
    assert!((amount("storage") + amount("bed") - 24.3).abs() < 1e-9);
    assert!(world.devices["actuator"].metrics["position"] > 0.001);
    assert!(
        world
            .objects
            .iter()
            .find(|o| o.id == "tool")
            .unwrap()
            .position
            .x
            > 0.001
    );
    let soil_before = s.nodes["soil-signal"];
    advance(&mut c, 1.);
    assert!(c.snapshot().nodes["soil-signal"] < soil_before);
}
#[test]
fn sunlight_charges_soc_darkness_stops_charging_and_input_output_power_balance() {
    let p = fixture("solarCharging");
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    advance(&mut c, 1.);
    let s = c.snapshot();
    assert!(s.readings["battery"].state_of_charge.unwrap() > 0.3);
    assert!(probes::reading_value(&s.readings["battery"], "stateOfCharge").unwrap() > 30.);
    assert!(s.readings["charger"].current > 0.05);
    let charger = &s.readings["charger"];
    let input = s.nodes["panel-voltage"] * charger.terminal_currents["1"];
    let output = s.nodes["battery-voltage"] * charger.current;
    assert!(input >= output);
    assert!((output / input - 0.9).abs() < 0.01);
    c.schedule(SimulationStimulus::Environment {
        time: c.time(),
        environment: WorldEnvironment {
            irradiance: 0.,
            ..Default::default()
        },
    })
    .unwrap();
    advance(&mut c, 1.05);
    assert!(c.snapshot().readings["charger"].current.abs() < 1e-9);
    assert!(c.snapshot().readings["battery"].current > 0.);
}
#[test]
fn lcd_i2c_uses_circuit_wires_address_power_and_four_bit_commands() {
    let p = fixture("displayLab");
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    assert_eq!(c.i2c_event("esp32", "25", "22", 0x28, 1).unwrap(), 1);
    assert_eq!(c.i2c_event("esp32", "22", "25", 0x27, 1).unwrap(), 1);
    fn nibble(c: &mut Circuit, v: u8) {
        c.i2c_event("esp32", "25", "22", 39, ((v | 12) as u16) << 8 | 5)
            .unwrap();
        c.i2c_event("esp32", "25", "22", 39, ((v | 8) as u16) << 8 | 5)
            .unwrap();
        let t = c.time() + 0.002;
        advance(c, t);
    }
    for v in [0x30, 0x30, 0x30, 0x20, 0x20, 0x80, 0, 0xc0, 0, 0x60] {
        nibble(&mut c, v);
    }
    nibble(&mut c, 0x41);
    nibble(&mut c, 0x11); // 'A', RS set
    assert!(c.snapshot().world.unwrap().devices["lcd"].text[0].starts_with('A'));
}
#[test]
fn oled_framebuffer_and_led_serial_registers_are_visible() {
    let p = fixture("displayLab");
    let mut c = Circuit::new(&p, &p.simulation_settings).unwrap();
    c.i2c_event("esp32", "25", "22", 60, 1).unwrap();
    for data in [0, 0xaf] {
        c.i2c_event("esp32", "25", "22", 60, ((data as u16) << 8) | 5)
            .unwrap();
    }
    c.i2c_event("esp32", "25", "22", 60, 1).unwrap();
    for data in [0x40, 0x81] {
        c.i2c_event("esp32", "25", "22", 60, ((data as u16) << 8) | 5)
            .unwrap();
    }
    assert_eq!(
        c.snapshot().world.unwrap().devices["oled"].pixels,
        vec![0, 7 * 128]
    );
    fn serial(c: &mut Circuit, reg: u16, data: u16) {
        drive(c, "29", 0.);
        for bit in (0..16).rev() {
            drive(c, "28", 0.);
            drive(
                c,
                "27",
                if ((reg << 8) | data) & (1 << bit) != 0 {
                    3.3
                } else {
                    0.
                },
            );
            drive(c, "28", 3.3);
        }
        drive(c, "29", 3.3);
    }
    serial(&mut c, 12, 1);
    serial(&mut c, 11, 7);
    serial(&mut c, 1, 0x81);
    assert_eq!(
        c.snapshot().world.unwrap().devices["matrix"].pixels,
        vec![0, 7]
    );
}
#[test]
fn geometry_intersects_rotated_boxes_and_serialization_rejects_bad_worlds() {
    let p = fixture("opticalLab");
    let mut o = p.world.as_ref().unwrap().objects[0].clone();
    o.position = Vector3 {
        x: 1.,
        y: 0.,
        z: 0.,
    };
    o.rotation = 45.;
    let t = world::ray_box(
        Vector3::default(),
        Vector3 {
            x: 1.,
            y: 0.,
            z: 0.,
        },
        &o,
    )
    .unwrap();
    assert!(t > 0.7 && t < 1.);
    assert!(
        world::ray_box(
            Vector3 {
                x: 0.,
                y: 3.,
                z: 0.
            },
            Vector3 {
                x: 1.,
                y: 0.,
                z: 0.
            },
            &o
        )
        .is_none()
    );
    let mut invalid = p.clone();
    invalid.world.as_mut().unwrap().objects[0].size.x = f64::NAN;
    assert!(commands::validate_project(&invalid).is_err());
    let bytes = serde_json::to_vec(&p).unwrap();
    let decoded = document::decode(&bytes).unwrap();
    assert_eq!(decoded.world, p.world);
    assert_eq!(decoded.firmware, p.firmware);
    assert_eq!(decoded.nets, p.nets);
}
#[test]
fn new_device_models_have_conserved_currents_and_consistent_jacobians() {
    let cat = builtin_catalog();
    for def in cat.iter().filter(|d| world::supported(&d.kind)) {
        let c = ComponentInstance {
            placement_locked: None,
            id: "test".into(),
            definition_id: def.id.clone(),
            reference: "T1".into(),
            position: Point { x: 10., y: 10. },
            rotation: 0.,
            values: def
                .parameters
                .iter()
                .map(|p| (p.key.clone(), p.initial))
                .collect(),
        };
        let count = devices::pins(&def.kind).unwrap().len();
        let voltages: Vec<_> = (0..count)
            .map(|i| if i == 0 { 6. } else { 0.17 * i as f64 })
            .collect();
        let point = devices::evaluate(&def.kind, &c, &voltages, 0.001, false, Default::default());
        assert!(
            point.currents.iter().sum::<f64>().abs() < 1e-9,
            "{} KCL",
            def.id
        );
        for j in 0..count {
            let mut delta = voltages.clone();
            delta[j] += 1e-6;
            let next = devices::evaluate(&def.kind, &c, &delta, 0.001, false, Default::default());
            for i in 0..count {
                let numeric = (next.currents[i] - point.currents[i]) / 1e-6;
                assert!(
                    (numeric - point.jacobian[i][j]).abs() < 1e-3 + numeric.abs() * 1e-3,
                    "{} J {i},{j}: {numeric} vs {}",
                    def.id,
                    point.jacobian[i][j]
                );
            }
        }
    }
}

fn runtime_part(def: &str) -> (world::Runtime, ProjectSnapshot) {
    let mut p = fixture("displayLab");
    let d = builtin_catalog().into_iter().find(|d| d.id == def).unwrap();
    p.components = vec![ComponentInstance {
        placement_locked: None,
        id: "dut".into(),
        definition_id: def.into(),
        reference: "DUT1".into(),
        position: Point::default(),
        rotation: 0.,
        values: d
            .parameters
            .iter()
            .map(|s| (s.key.clone(), s.initial))
            .collect(),
    }];
    p.definitions = vec![d];
    p.world.as_mut().unwrap().placements.clear();
    (world::Runtime::new(&p), p)
}
#[test]
fn servo_waits_for_a_real_pulse_and_stepper_obeys_direction_sleep_and_enable() {
    let (mut servo, _) = runtime_part("servo-micro-180");
    servo.observe("dut", &[5., 0., 0.], 0.005, 0.).unwrap();
    servo.prepare(0.1, 0.1);
    assert_eq!(
        servo.frame().unwrap().devices["dut"].metrics["position"],
        0.
    );
    servo.observe("dut", &[5., 0., 3.3], 0.005, 0.1).unwrap();
    servo.observe("dut", &[5., 0., 0.], 0.005, 0.1015).unwrap();
    servo.prepare(0.1, 0.2015);
    assert!((servo.frame().unwrap().devices["dut"].metrics["position"] - 30.).abs() < 1e-8);
    let (mut stepper, _) = runtime_part("stepper-axis-16");
    stepper
        .observe("dut", &[12., 0., 3.3, 0., 3.3, 3.3, 0.], 0.1, 0.)
        .unwrap();
    stepper
        .observe("dut", &[12., 0., 3.3, 3.3, 3.3, 3.3, 0.], 0.1, 0.001)
        .unwrap();
    assert!((stepper.frame().unwrap().devices["dut"].metrics["position"] - 0.1125).abs() < 1e-9);
    stepper
        .observe("dut", &[12., 0., 3.3, 0., 0., 3.3, 0.], 0.1, 0.002)
        .unwrap();
    stepper
        .observe("dut", &[12., 0., 3.3, 3.3, 0., 3.3, 0.], 0.1, 0.003)
        .unwrap();
    assert!(stepper.frame().unwrap().devices["dut"].metrics["position"].abs() < 1e-9);
    stepper
        .observe("dut", &[12., 0., 3.3, 0., 3.3, 3.3, 3.3], 0.1, 0.004)
        .unwrap();
    stepper
        .observe("dut", &[12., 0., 3.3, 3.3, 3.3, 3.3, 3.3], 0.1, 0.005)
        .unwrap();
    assert!(stepper.frame().unwrap().devices["dut"].metrics["position"].abs() < 1e-9);
}
#[test]
fn ultrasonic_echo_width_is_distance_over_sound_speed_and_short_trigger_is_ignored() {
    let (_, mut p) = runtime_part("ultrasonic-hcsr04");
    let w = p.world.as_mut().unwrap();
    w.objects.push(WorldObject {
        group: None,
        id: "wall".into(),
        name: "Wall".into(),
        kind: "block".into(),
        position: Vector3 {
            x: 1.1,
            y: 0.,
            z: 0.,
        },
        size: Vector3 {
            x: 0.2,
            y: 2.,
            z: 2.,
        },
        rotation: 0.,
        tilt_x: 0.,
        tilt_z: 0.,
        capacity: 1.,
        initial: 0.,
    });
    w.placements.insert(
        "dut".into(),
        WorldPlacement {
            position: Vector3::default(),
            yaw: 0.,
            pitch: 0.,
            target: None,
            drives: None,
        },
    );
    let air_temperature = w.environment.temperature;
    let mut probe = world::Runtime::new(&p);
    probe.observe("dut", &[5., 0., 0., 0.], 0.015, 0.).unwrap();
    probe.prepare(0., 0.);
    probe.observe("dut", &[5., 0., 3.3, 0.], 0.015, 0.).unwrap();
    probe
        .observe("dut", &[5., 0., 0., 0.], 0.015, 0.000005)
        .unwrap();
    assert!(probe.next_edge(0.).is_infinite());
    probe
        .observe("dut", &[5., 0., 3.3, 0.], 0.015, 0.01)
        .unwrap();
    probe
        .observe("dut", &[5., 0., 0., 0.], 0.015, 0.01002)
        .unwrap();
    let rise = probe.next_edge(0.01);
    assert!((rise - 0.01022).abs() < 1e-9);
    probe.prepare(0., rise);
    assert_eq!(probe.frame().unwrap().devices["dut"].metrics["signal"], 1.);
    let fall = probe.next_edge(rise);
    assert!((fall - rise - 2. / (331.3 + 0.606 * air_temperature)).abs() < 1e-9);
    probe.prepare(0., fall);
    assert_eq!(probe.frame().unwrap().devices["dut"].metrics["signal"], 0.);
}
#[test]
fn parallel_lcd_and_seven_segment_use_actual_terminal_levels() {
    let (mut lcd, _) = runtime_part("lcd-162-parallel");
    let mut time = 0.;
    fn pulse(lcd: &mut world::Runtime, time: &mut f64, data: u8, rs: bool) {
        let mut pins = vec![0.; 16];
        pins[1] = 5.;
        pins[3] = if rs { 3.3 } else { 0. };
        for i in 0..8 {
            pins[6 + i] = if data & (1 << i) != 0 { 3.3 } else { 0. };
        }
        pins[5] = 3.3;
        lcd.observe("dut", &pins, 0.001, *time).unwrap();
        *time += 0.000002;
        pins[5] = 0.;
        lcd.observe("dut", &pins, 0.001, *time).unwrap();
        *time += 0.002;
    }
    for data in [0x30, 0x30, 0x30, 0x20, 0x20, 0x80, 0, 0xc0] {
        pulse(&mut lcd, &mut time, data, false);
    }
    pulse(&mut lcd, &mut time, 0x40, true);
    pulse(&mut lcd, &mut time, 0x20, true);
    assert!(lcd.frame().unwrap().devices["dut"].text[0].starts_with('B'));
    let (mut led, _) = runtime_part("seven-segment-cathode-rouge");
    led.observe("dut", &[3.3, 0., 3.3, 0., 0., 0., 0., 0., 0., 0.], 0.02, 0.)
        .unwrap();
    assert_eq!(led.frame().unwrap().devices["dut"].pixels, vec![0, 2]);
}

#[test]
fn printable_tube_preserves_its_bore_for_sensors_and_legacy_objects_import() {
    let mut o: WorldObject = serde_json::from_value(serde_json::json!({
        "id":"pipe", "name":"Tube","kind":"tube","position":{"x":0,"y":0,"z":0},
        "size":{"x":2,"y":2,"z":2},"capacity":1,"initial":0,"rotation":0
    }))
    .unwrap();
    assert!(o.group.is_none());
    let at = |x, y, z| Vector3 { x, y, z };
    assert!(world::ray_box(at(0., 3., 0.), at(0., -1., 0.), &o).is_none());
    assert_eq!(
        world::ray_box(at(0.8, 3., 0.), at(0., -1., 0.), &o),
        Some(2.)
    );
    assert!((world::ray_box(at(0., 0., 0.), at(1., 0., 0.), &o).unwrap() - 0.7).abs() < 1e-10);
    o.kind = "sphere".into();
    assert!(world::ray_box(at(0.9, 3., 0.9), at(0., -1., 0.), &o).is_none());
    o.kind = "wedge".into();
    assert!((world::ray_box(at(0.5, 3., 0.), at(0., -1., 0.), &o).unwrap() - 3.5).abs() < 1e-10);
}

#[test]
fn physical_rays_follow_a_tilted_blocks_rendered_faces() {
    let p = fixture("opticalLab");
    let mut o = p
        .world
        .unwrap()
        .objects
        .into_iter()
        .find(|o| o.id == "obstacle")
        .unwrap();
    o.kind = "block".into();
    o.position = Vector3::default();
    o.rotation = 0.;
    o.size = Vector3 {
        x: 0.02,
        y: 0.12,
        z: 0.04,
    };
    let origin = Vector3 {
        x: -1.,
        y: 0.045,
        z: 0.,
    };
    let ray = Vector3 {
        x: 1.,
        y: 0.,
        z: 0.,
    };
    assert!((world::ray_box(origin, ray, &o).unwrap() - 0.99).abs() < 1e-9);
    o.tilt_z = 90.;
    assert!(world::ray_box(origin, ray, &o).is_none());
    assert!((world::ray_box(Vector3 { y: 0., ..origin }, ray, &o).unwrap() - 0.94).abs() < 1e-9);
    o.tilt_z = 0.;
    o.tilt_x = 90.;
    assert!(world::ray_box(origin, ray, &o).is_none());
}
