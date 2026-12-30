use gen_domain::{
    catalog::*,
    devices::{self, Memory},
    document, generator, simulation, *,
};
use std::sync::atomic::AtomicBool;
fn part(id: &str, kind: &str, reference: &str) -> (ComponentInstance, ComponentDefinition) {
    let d = builtin_catalog()
        .into_iter()
        .find(|d| d.id == kind)
        .unwrap();
    (
        ComponentInstance {
            placement_locked: None,
            id: id.into(),
            reference: reference.into(),
            definition_id: d.id.clone(),
            position: Point { x: 50., y: 40. },
            rotation: 0.,
            values: d
                .parameters
                .iter()
                .map(|s| (s.key.clone(), s.initial))
                .collect(),
        },
        d,
    )
}
fn empty() -> ProjectSnapshot {
    let mut p = generator::demo(&builtin_catalog());
    p.components.clear();
    p.nets.clear();
    p.traces.clear();
    p.vias.clear();
    p.thermal_links.clear();
    p.definitions.clear();
    p.schematic.clear();
    p
}
fn add(p: &mut ProjectSnapshot, id: &str, kind: &str, reference: &str) {
    let (c, d) = part(id, kind, reference);
    p.components.push(c);
    if !p.definitions.iter().any(|x| x.id == d.id) {
        p.definitions.push(d);
    }
}
fn set(p: &mut ProjectSnapshot, id: &str, key: &str, v: f64) {
    p.components
        .iter_mut()
        .find(|c| c.id == id)
        .unwrap()
        .values
        .insert(key.into(), v);
}
fn net(p: &mut ProjectSnapshot, name: &str, nodes: &[(&str, &str)]) {
    p.nets.push(Net {
        id: name.to_lowercase(),
        name: name.into(),
        nodes: nodes
            .iter()
            .map(|(c, pin)| PinRef {
                component_id: (*c).into(),
                pin_id: (*pin).into(),
            })
            .collect(),
    });
}
fn calculate(p: &mut ProjectSnapshot) -> SimulationRun {
    document::initialize_symbols(p);
    simulation::simulate(
        p,
        &SimulationSettings {
            duration: 0.05,
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
    .unwrap()
}

#[test]
fn device_jacobians_match_independent_differences_and_terminal_currents_sum_to_zero() {
    for (id, voltages) in [
        ("regulator-7805", vec![12., 0., 4.98]),
        ("buck-lm2596", vec![12., 0., 4.98, 0.]),
        ("bjt-npn", vec![0.66, 2., 0.]),
        ("bjt-pnp", vec![4.34, 3., 5.]),
        ("bridge", vec![5., -5., 4.1, -4.1]),
        ("relay", vec![5., 0., 5., 4.99, 2.]),
        ("opamp", vec![1., 0.999992, 5., 0., 0.5]),
        ("optocoupler", vec![1.3, 0., 5., 0.]),
        ("timer", vec![0., 4., 2.5, 5., 3.333, 1., 2., 5.]),
    ] {
        let (c, d) = part("dut", id, "U1");
        let memory = Memory {
            relay_closed: true,
            timer_high: true,
            ..Default::default()
        };
        let point = devices::evaluate(&d.kind, &c, &voltages, 0.001, false, memory);
        assert!(point.currents.iter().sum::<f64>().abs() < 1e-8, "KCL {id}");
        let shifted: Vec<_> = voltages.iter().map(|v| v + 13.).collect();
        let shifted_point = devices::evaluate(&d.kind, &c, &shifted, 0.001, false, memory);
        for (a, b) in point.currents.iter().zip(shifted_point.currents) {
            assert!(
                (a - b).abs() < 1e-7,
                "Reference voltage changed terminal current for {id}"
            );
        }
        for j in 0..voltages.len() {
            let mut a = voltages.clone();
            let mut b = voltages.clone();
            let delta = 1e-8;
            a[j] += delta;
            b[j] -= delta;
            let pa = devices::evaluate(&d.kind, &c, &a, 0.001, false, memory);
            let pb = devices::evaluate(&d.kind, &c, &b, 0.001, false, memory);
            for i in 0..voltages.len() {
                let numeric = (pa.currents[i] - pb.currents[i]) / (2. * delta);
                assert!(
                    (point.jacobian[i][j] - numeric).abs() < 1e-5 * (1. + numeric.abs()),
                    "Jacobian {id} {i}/{j}: {} != {numeric}",
                    point.jacobian[i][j]
                );
            }
        }
    }
}
fn regulator_fixture(kind: &str, load: f64, input: f64) -> ProjectSnapshot {
    let mut p = empty();
    add(&mut p, "source", "supply-dc", "J1");
    add(&mut p, "regulator", kind, "U1");
    add(&mut p, "load", "resistor-power", "R1");
    set(&mut p, "source", "voltage", input);
    set(&mut p, "load", "resistance", load);
    set(&mut p, "load", "tempco", 0.);
    net(&mut p, "VIN", &[("source", "1"), ("regulator", "1")]);
    if kind == "buck-lm2596" {
        net(
            &mut p,
            "GND",
            &[
                ("source", "2"),
                ("regulator", "2"),
                ("regulator", "4"),
                ("load", "2"),
            ],
        );
    } else {
        net(
            &mut p,
            "GND",
            &[("source", "2"), ("regulator", "2"), ("load", "2")],
        );
    }
    net(&mut p, "VOUT", &[("regulator", "3"), ("load", "1")]);
    p
}
#[test]
fn ldo_regulates_drops_out_limits_current_and_conserves_power() {
    let mut p = regulator_fixture("regulator-7805", 100., 12.);
    let run = calculate(&mut p);
    let sample = run.samples.last().unwrap();
    let v = 5. * 100. / 100.05;
    assert!((sample.nodes["vout"] - v).abs() < 1e-7);
    let io = v / 100.;
    assert!((sample.readings["source"].current - io - 0.005).abs() < 1e-7);
    let input = sample.readings["source"].voltage * sample.readings["source"].current;
    let dissipated = sample.readings["load"].power + sample.readings["regulator"].power;
    assert!((input - dissipated).abs() < 1e-7);
    let mut p = regulator_fixture("regulator-7805", 100., 6.);
    let dropout = calculate(&mut p);
    assert!(dropout.samples.last().unwrap().nodes["vout"] < 4.001);
    let mut p = regulator_fixture("regulator-7805", 1., 12.);
    set(&mut p, "regulator", "currentLimit", 0.1);
    let limited = calculate(&mut p);
    assert!((limited.samples.last().unwrap().readings["load"].current - 0.1).abs() < 1e-7);
}
#[test]
fn averaged_buck_accounts_for_input_power_and_efficiency() {
    let mut p = regulator_fixture("buck-lm2596", 10., 12.);
    let run = calculate(&mut p);
    let sample = run.samples.last().unwrap();
    let pin = sample.readings["source"].current * sample.readings["source"].voltage;
    let pout = sample.readings["load"].power;
    assert!(pout / pin > 0.87 && pout / pin < 0.9);
    assert!((pin - pout - sample.readings["regulator"].power).abs() < 1e-6);
}
#[test]
fn electrically_isolated_ports_do_not_hide_a_floating_return() {
    let mut p = regulator_fixture("buck-lm2596", 10., 12.);
    p.nets
        .iter_mut()
        .find(|n| n.name == "GND")
        .unwrap()
        .nodes
        .retain(|pin| {
            !(pin.component_id == "regulator" && pin.pin_id == "4") && pin.component_id != "load"
        });
    net(&mut p, "FLOATING", &[("regulator", "4"), ("load", "2")]);
    document::initialize_symbols(&mut p);
    let error = simulation::simulate(&p, &SimulationSettings::default(), &AtomicBool::new(false))
        .unwrap_err();
    assert!(error.contains("flottant"), "{error}");
    assert!(
        !devices::connections("relay")
            .iter()
            .any(|&(a, b)| a < 2 && b >= 2)
    );
}
#[test]
fn opamp_solves_negative_feedback_and_supply_saturation() {
    let mut p = empty();
    add(&mut p, "supply", "supply-dc", "J1");
    add(&mut p, "signal", "supply-dc", "J2");
    add(&mut p, "amp", "opamp", "U1");
    add(&mut p, "load", "resistor", "R1");
    set(&mut p, "supply", "voltage", 5.);
    set(&mut p, "signal", "voltage", 1.);
    set(&mut p, "load", "resistance", 10000.);
    set(&mut p, "load", "tempco", 0.);
    net(&mut p, "VCC", &[("supply", "1"), ("amp", "7")]);
    net(&mut p, "IN", &[("signal", "1"), ("amp", "3")]);
    net(&mut p, "OUT", &[("amp", "6"), ("amp", "2"), ("load", "1")]);
    net(
        &mut p,
        "GND",
        &[
            ("supply", "2"),
            ("signal", "2"),
            ("amp", "4"),
            ("load", "2"),
        ],
    );
    let follow = calculate(&mut p);
    assert!((follow.samples.last().unwrap().nodes["out"] - 1.).abs() < 0.0001);
    set(&mut p, "signal", "voltage", 4.);
    let saturated = calculate(&mut p);
    let last = saturated.samples.last().unwrap();
    assert!(last.nodes["out"] < 3.51 && last.nodes["out"] > 3.4);
    assert!(last.readings["amp"].power >= 0.);
    let (c, d) = part("off", "opamp", "U2");
    let off = devices::evaluate(
        &d.kind,
        &c,
        &[1., 0., 0., 0., 0.],
        0.001,
        false,
        Memory::default(),
    );
    assert!(off.current.abs() < 1e-10);
}
#[test]
fn bjt_switches_off_and_saturates_with_sufficient_base_current() {
    let mut p = empty();
    add(&mut p, "supply", "supply-dc", "J1");
    add(&mut p, "signal", "supply-dc", "J2");
    add(&mut p, "q", "bjt-npn", "Q1");
    add(&mut p, "rb", "resistor", "R1");
    add(&mut p, "load", "resistor", "R2");
    set(&mut p, "supply", "voltage", 5.);
    set(&mut p, "signal", "voltage", 5.);
    set(&mut p, "rb", "resistance", 1000.);
    set(&mut p, "load", "resistance", 100.);
    set(&mut p, "load", "tempco", 0.);
    net(&mut p, "VCC", &[("supply", "1"), ("load", "1")]);
    net(&mut p, "DRIVE", &[("signal", "1"), ("rb", "1")]);
    net(&mut p, "BASE", &[("rb", "2"), ("q", "1")]);
    net(&mut p, "COLLECTOR", &[("load", "2"), ("q", "2")]);
    net(
        &mut p,
        "GND",
        &[("supply", "2"), ("signal", "2"), ("q", "3")],
    );
    let on = calculate(&mut p);
    assert!(on.samples.last().unwrap().nodes["collector"] < 0.12);
    set(&mut p, "signal", "voltage", 0.);
    let off = calculate(&mut p);
    assert!(off.samples.last().unwrap().readings["load"].current.abs() < 1e-7);
}
#[test]
fn relay_obeys_pickup_release_hysteresis_and_delays() {
    let (c, d) = part("relay", "relay", "K1");
    let mut memory = Memory::default();
    for _ in 0..4 {
        memory = devices::evaluate(&d.kind, &c, &[5., 0., 5., 5., 5.], 0.001, false, memory).memory;
        assert!(!memory.relay_closed);
    }
    memory = devices::evaluate(&d.kind, &c, &[5., 0., 5., 5., 5.], 0.001, false, memory).memory;
    assert!(memory.relay_closed);
    for _ in 0..10 {
        memory = devices::evaluate(&d.kind, &c, &[2., 0., 5., 5., 5.], 0.001, false, memory).memory;
    }
    assert!(memory.relay_closed);
    for _ in 0..3 {
        memory = devices::evaluate(&d.kind, &c, &[0., 0., 5., 5., 5.], 0.001, false, memory).memory;
    }
    assert!(!memory.relay_closed);
}

#[test]
fn relay_switches_the_actual_load_after_delay_with_an_unused_nc_terminal() {
    let mut p = empty();
    add(&mut p, "source", "supply-dc", "J1");
    add(&mut p, "relay", "relay", "K1");
    add(&mut p, "load", "resistor", "R1");
    set(&mut p, "source", "voltage", 5.);
    set(&mut p, "load", "resistance", 100.);
    set(&mut p, "load", "tempco", 0.);
    net(
        &mut p,
        "VIN",
        &[("source", "1"), ("relay", "1"), ("relay", "3")],
    );
    net(&mut p, "OUT", &[("relay", "4"), ("load", "1")]);
    net(
        &mut p,
        "GND",
        &[("source", "2"), ("relay", "2"), ("load", "2")],
    );
    let run = calculate(&mut p);
    let early = run.samples.iter().find(|s| s.time >= 0.004).unwrap();
    assert!(early.readings["load"].current.abs() < 1e-7);
    let first = run
        .samples
        .iter()
        .find(|s| s.readings["load"].current > 0.04)
        .unwrap();
    assert!(first.time >= 0.005 && first.time < 0.0052, "{}", first.time);
    let last = run.samples.last().unwrap();
    assert!((last.readings["load"].current - 0.05).abs() < 0.0002);
    assert_eq!(last.readings["relay"].state, "energized");
    assert!(!last.nodes.keys().any(|name| name.contains("relay")));
}

#[test]
fn supply_templates_generate_connected_simulatable_power_circuits() {
    for template in ["linearSupply", "rectifierSupply"] {
        let p = generator::generate(
            &DesignIntent {
                name: template.into(),
                template: template.into(),
                input_voltage: 12.,
                load_current: 0.1,
                board_width: 120.,
                board_height: 90.,
            },
            &builtin_catalog(),
        )
        .unwrap();
        let run = simulation::simulate(
            &p,
            &SimulationSettings {
                duration: 0.15,
                ..Default::default()
            },
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(
            !gen_domain::checks::check(&p)
                .iter()
                .any(|d| d.severity == "error")
        );
        let voltage = run.samples.last().unwrap().nodes["vout"];
        if template == "linearSupply" {
            assert!(voltage > 4.9 && voltage < 5.01);
        } else {
            assert!(voltage > 8. && voltage < 10.7);
        }
    }
}

#[test]
fn optocoupler_obeys_ctr_response_time_and_galvanic_separation() {
    let (c, d) = part("opto", "optocoupler", "U1");
    let time_constant = value(&c, "responseTime", 1e-5);
    let expected = (1.3 - 1.2) / 20. * 0.5;
    let point = devices::evaluate(
        &d.kind,
        &c,
        &[1.3, 0., 5., 0.],
        time_constant,
        false,
        Memory::default(),
    );
    assert!((point.current - expected * (1. - (-1.0f64).exp())).abs() < 1e-12);
    let shifted = devices::evaluate(
        &d.kind,
        &c,
        &[1.3, 0., 1005., 1000.],
        time_constant,
        false,
        Memory::default(),
    );
    assert!((shifted.current - point.current).abs() < 1e-12);
    assert!((point.currents[0] + point.currents[1]).abs() < 1e-12);
    assert!((point.currents[2] + point.currents[3]).abs() < 1e-12);
    let steady = devices::evaluate(
        &d.kind,
        &c,
        &[1.3, 0., 5., 0.],
        time_constant * 50.,
        false,
        Memory::default(),
    );
    assert!((steady.current - expected).abs() < 1e-12);
    let saturated = devices::evaluate(
        &d.kind,
        &c,
        &[1.3, 0., 0.11, 0.],
        time_constant * 50.,
        false,
        Memory::default(),
    );
    assert!((saturated.current - 0.0005).abs() < 1e-12);
    let dark = devices::evaluate(
        &d.kind,
        &c,
        &[0., 0., 5., 0.],
        time_constant,
        false,
        steady.memory,
    );
    assert!((dark.current - expected * (-1.0f64).exp()).abs() < 1e-12);
}

#[test]
fn optical_transfer_drives_a_real_load_without_concealing_an_isolated_floating_return() {
    let mut p = empty();
    for (id, kind, reference) in [
        ("input", "supply-dc", "J1"),
        ("output", "supply-dc", "J2"),
        ("opto", "optocoupler", "U1"),
        ("led-r", "resistor", "R1"),
        ("load", "resistor", "R2"),
    ] {
        add(&mut p, id, kind, reference);
    }
    set(&mut p, "input", "voltage", 5.);
    set(&mut p, "output", "voltage", 12.);
    for id in ["led-r", "load"] {
        set(&mut p, id, "resistance", 1000.);
        set(&mut p, id, "tempco", 0.);
    }
    net(&mut p, "IN", &[("input", "1"), ("led-r", "1")]);
    net(&mut p, "LED", &[("led-r", "2"), ("opto", "1")]);
    net(&mut p, "SUPPLY", &[("output", "1"), ("load", "1")]);
    net(&mut p, "OUT", &[("load", "2"), ("opto", "4")]);
    net(
        &mut p,
        "GND",
        &[
            ("input", "2"),
            ("output", "2"),
            ("opto", "2"),
            ("opto", "3"),
        ],
    );
    let run = calculate(&mut p);
    let expected = (5. - 1.2) / (1000. + 20. + 0.05) * 0.5;
    assert!((run.samples.last().unwrap().readings["load"].current - expected).abs() < 1e-8);
    set(&mut p, "opto", "ctr", 0.);
    let dark = calculate(&mut p);
    assert!(dark.samples.last().unwrap().readings["load"].current.abs() < 1e-7);
    p.nets
        .iter_mut()
        .find(|n| n.name == "GND")
        .unwrap()
        .nodes
        .retain(|node| {
            node.component_id != "output" && !(node.component_id == "opto" && node.pin_id == "3")
        });
    net(&mut p, "ISOLATED_RETURN", &[("output", "2"), ("opto", "3")]);
    assert!(
        simulation::simulate(
            &p,
            &SimulationSettings {
                duration: 0.01,
                ..Default::default()
            },
            &AtomicBool::new(false)
        )
        .unwrap_err()
        .contains("flottant")
    );
}

#[test]
fn timer_latch_has_reset_priority_trigger_priority_hold_and_control_thresholds() {
    let (c, d) = part("timer", "timer", "U1");
    let mut v = vec![0., 0.2, 0., 0., 3.333, 4., 2., 5.];
    let mut m = devices::advance_discrete(
        &d.kind,
        &c,
        &v,
        Memory {
            timer_high: true,
            ..Default::default()
        },
    );
    assert!(!m.timer_high);
    v[3] = 5.;
    m = devices::advance_discrete(&d.kind, &c, &v, m);
    assert!(m.timer_high); // TRIG below CTRL/2 dominates THRES.
    v[1] = 2.;
    v[5] = 2.;
    m = devices::advance_discrete(&d.kind, &c, &v, m);
    assert!(m.timer_high);
    v[5] = 4.;
    m = devices::advance_discrete(&d.kind, &c, &v, m);
    assert!(!m.timer_high);
    v[4] = 2.;
    v[1] = 0.9;
    m = devices::advance_discrete(&d.kind, &c, &v, m);
    assert!(m.timer_high);
    v[7] = 3.;
    assert!(!devices::advance_discrete(&d.kind, &c, &v, m).timer_high);
}

#[test]
fn astable_timer_template_oscillates_at_the_rc_reference_and_reset_stops_the_output() {
    let mut p = generator::generate(
        &DesignIntent {
            name: "555 reference".into(),
            template: "timerOscillator".into(),
            input_voltage: 5.,
            load_current: 0.01,
            board_width: 120.,
            board_height: 90.,
        },
        &builtin_catalog(),
    )
    .unwrap();
    let run = simulation::simulate(&p, &p.simulation_settings, &AtomicBool::new(false)).unwrap();
    let mut rises = vec![];
    for pair in run.samples.windows(2) {
        if pair[0].nodes["out"] < 2. && pair[1].nodes["out"] >= 2. {
            rises.push(pair[1].time);
        }
    }
    assert!(rises.len() >= 3, "Only {} rising edges", rises.len());
    let period = std::f64::consts::LN_2 * (10000. + 2. * 47000.) * 1e-6;
    for pair in rises.windows(2).skip(1) {
        assert!(
            ((pair[1] - pair[0]) / period - 1.).abs() < 0.03,
            "Period {} expected {period}",
            pair[1] - pair[0]
        );
    }
    assert!(
        run.samples
            .iter()
            .any(|s| s.readings["timer"].state == "high")
    );
    assert!(
        run.samples
            .iter()
            .any(|s| s.readings["timer"].state == "low")
    );
    let reset = PinRef {
        component_id: "timer".into(),
        pin_id: "4".into(),
    };
    for net in &mut p.nets {
        net.nodes.retain(|node| node != &reset);
    }
    p.nets
        .iter_mut()
        .find(|n| n.name == "GND")
        .unwrap()
        .nodes
        .push(reset);
    let stopped =
        simulation::simulate(&p, &p.simulation_settings, &AtomicBool::new(false)).unwrap();
    assert!(stopped.samples.iter().all(|s| s.nodes["out"].abs() < 1e-5));
}
