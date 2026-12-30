use gen_domain::{catalog::*, commands::*, devices, document, generator, simulation, spice, *};
use std::sync::atomic::AtomicBool;

fn empty() -> ProjectSnapshot {
    let mut p = generator::demo(&builtin_catalog());
    p.components.clear();
    p.definitions.clear();
    p.nets.clear();
    p.traces.clear();
    p.vias.clear();
    p.schematic.clear();
    p.thermal_links.clear();
    p
}
fn add(p: &mut ProjectSnapshot, id: &str, definition_id: &str, reference: &str) {
    let d = builtin_catalog()
        .into_iter()
        .find(|d| d.id == definition_id)
        .unwrap();
    p.components.push(ComponentInstance {
        placement_locked: None,
        id: id.into(),
        definition_id: d.id.clone(),
        reference: reference.into(),
        position: Point { x: 40., y: 40. },
        rotation: 0.,
        values: d
            .parameters
            .iter()
            .map(|s| (s.key.clone(), s.initial))
            .collect(),
    });
    if !p.definitions.iter().any(|old| old.id == d.id) {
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
        id: name.into(),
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
fn calculate(p: &mut ProjectSnapshot, duration: f64) -> DomainResult<SimulationRun> {
    document::initialize_symbols(p);
    simulation::simulate(
        p,
        &SimulationSettings {
            duration,
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
}
fn near(a: f64, b: f64, tolerance: f64) {
    assert!((a - b).abs() <= tolerance, "{a} != {b} ± {tolerance}");
}
fn battery_load(def: &str) -> ProjectSnapshot {
    let mut p = empty();
    add(&mut p, "cell", def, "BT1");
    add(&mut p, "load", "resistor-power", "R1");
    set(&mut p, "load", "resistance", 10.);
    set(&mut p, "load", "tempco", 0.);
    set(&mut p, "cell", "internalResistance", 0.1);
    net(&mut p, "VOUT", &[("cell", "1"), ("load", "1")]);
    net(&mut p, "GND", &[("cell", "2"), ("load", "2")]);
    p
}

#[test]
fn entire_library_including_every_default_instance_passes_domain_validation() {
    let catalog = builtin_catalog();
    assert!(catalog.len() >= 800 && catalog.len() <= 2000);
    assert_eq!(catalog.iter().filter(|d| d.kind == "battery").count(), 49);
    assert!(
        catalog
            .iter()
            .filter(|d| d.kind.starts_with("switch"))
            .count()
            >= 25
    );
    let mut p = empty();
    p.board.width = 1000.;
    p.board.height = 1000.;
    p.definitions = catalog;
    for (i, d) in p.definitions.iter().enumerate() {
        p.components.push(ComponentInstance {
            placement_locked: None,
            id: format!("part{i}"),
            reference: format!("U{i}"),
            definition_id: d.id.clone(),
            position: Point { x: 50., y: 50. },
            rotation: 0.,
            values: d
                .parameters
                .iter()
                .map(|s| (s.key.clone(), s.initial))
                .collect(),
        });
    }
    document::initialize_symbols(&mut p);
    validate_project(&p).unwrap();
    for d in &p.definitions {
        let symbol = gen_domain::symbols::definition(d);
        let symbol_ids: std::collections::BTreeSet<_> = symbol.pins.iter().map(|p| &p.id).collect();
        assert_eq!(symbol_ids.len(), d.pins.len(), "incomplete symbol {}", d.id);
    }
    assert_eq!(reference_prefix("battery"), "BT");
    assert_eq!(reference_prefix("switch_dpdt"), "SW");
    assert_eq!(reference_prefix("potentiometer"), "RV");
    assert!(
        p.definitions
            .iter()
            .filter(|d| d.id.ends_with("-smd"))
            .all(is_smd)
    );
}

#[test]
fn battery_matches_an_independent_exponential_reference_and_coulomb_balance() {
    let mut p = battery_load("battery-liion-18650");
    set(&mut p, "cell", "capacity", 1.);
    let run = calculate(&mut p, 0.5).unwrap();
    let sample = run.samples.last().unwrap();
    let ocv = 4.2 * (-1.2_f64 * 0.5 / 10.1).exp();
    let expected_soc = (ocv - 3.) / 1.2;
    near(
        sample.readings["cell"].state_of_charge.unwrap(),
        expected_soc,
        7e-6,
    );
    near(sample.readings["load"].voltage, ocv * 10. / 10.1, 1e-5);
    for pair in run.samples.windows(2) {
        let prior = pair[0].readings["cell"].state_of_charge.unwrap();
        let cell = &pair[1].readings["cell"];
        near(
            prior - cell.state_of_charge.unwrap(),
            (cell.current + pair[0].readings["cell"].current) / 2. * (pair[1].time - pair[0].time),
            2e-8,
        );
        near(cell.current, pair[1].readings["load"].current, 1e-9);
        near(cell.power, cell.current.powi(2) * 0.1, 1e-10);
    }
    // A second run starts at the frozen initial SOC rather than the previous run's final state.
    let repeated = calculate(&mut p, 0.5).unwrap();
    near(
        repeated.samples[0].readings["cell"]
            .state_of_charge
            .unwrap(),
        1.,
        0.,
    );
    near(
        repeated.samples.last().unwrap().readings["cell"].voltage,
        sample.readings["cell"].voltage,
        0.,
    );
}

#[test]
fn battery_crosses_the_ocv_knee_implicitly_without_advancing_state_during_newton() {
    // Alkaline's lower and upper segments have different slopes, unlike this Li-ion profile.
    let mut p = battery_load("battery-alkaline-aa");
    set(&mut p, "cell", "capacity", 0.5);
    set(&mut p, "cell", "stateOfCharge", 0.501);
    let c = &p.components[0];
    let memory = devices::Memory {
        battery_soc: Some(0.501),
        ..Default::default()
    };
    let point = devices::evaluate("battery", c, &[0.5, 0.], 0.01, false, memory);
    let soc = point.memory.battery_soc.unwrap();
    assert!(soc < 0.5);
    near(soc, 0.501 - point.current * 0.01 / 0.5, 1e-12);
    near(0.5, 0.9 + 1.2 * soc - point.current * 0.1, 1e-12);
    assert_eq!(memory.battery_soc, Some(0.501));
    let run = calculate(&mut p, 0.05).unwrap();
    assert!(
        run.samples.last().unwrap().readings["cell"]
            .state_of_charge
            .unwrap()
            < 0.5
    );
}

#[test]
fn battery_reversal_preserves_chemical_discharge_and_capacity_limits_are_explicit() {
    let mut p = battery_load("battery-liion-18650");
    document::initialize_symbols(&mut p);
    let run = simulation::simulate(
        &p,
        &SimulationSettings {
            duration: 0.1,
            fault: "reverse".into(),
            ..Default::default()
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    let cell = &run.samples.last().unwrap().readings["cell"];
    assert!(cell.voltage < 0. && cell.current < 0. && cell.state_of_charge.unwrap() < 1.);
    set(&mut p, "cell", "capacity", 0.001);
    assert!(calculate(&mut p, 0.1).unwrap_err().contains("épuisée"));
    set(&mut p, "cell", "stateOfCharge", 0.);
    assert!(calculate(&mut p, 0.1).unwrap_err().contains("épuisée"));
    assert!(
        spice::netlist(&p, &SimulationSettings::default())
            .unwrap_err()
            .contains("modèle dynamique")
    );
}

fn charge_fixture(def: &str) -> ProjectSnapshot {
    let mut p = empty();
    add(&mut p, "cell", def, "BT1");
    add(&mut p, "source", "supply-dc", "J1");
    add(&mut p, "limit", "resistor", "R1");
    set(&mut p, "cell", "stateOfCharge", 0.5);
    set(&mut p, "cell", "capacity", 100.);
    set(&mut p, "source", "voltage", 5.);
    set(&mut p, "limit", "resistance", 10.);
    set(&mut p, "limit", "tempco", 0.);
    net(&mut p, "VIN", &[("source", "1"), ("limit", "1")]);
    net(&mut p, "VBAT", &[("limit", "2"), ("cell", "1")]);
    net(&mut p, "GND", &[("source", "2"), ("cell", "2")]);
    p
}
#[test]
fn rechargeable_cells_accept_charge_but_primary_charging_and_overcharge_are_rejected() {
    let mut p = charge_fixture("battery-liion-18650");
    let run = calculate(&mut p, 0.5).unwrap();
    let cell = &run.samples.last().unwrap().readings["cell"];
    assert!(cell.current < 0. && cell.state_of_charge.unwrap() > 0.5 && cell.power > 0.);
    set(&mut p, "cell", "stateOfCharge", 1.);
    assert!(calculate(&mut p, 0.5).unwrap_err().contains("surcharge"));
    let mut primary = charge_fixture("battery-alkaline-aa");
    assert!(
        calculate(&mut primary, 0.5)
            .unwrap_err()
            .contains("recharge forcée")
    );
}

#[test]
fn invalid_battery_voltage_order_and_fractional_switch_positions_are_atomic_errors() {
    let catalog = builtin_catalog();
    let mut p = battery_load("battery-liion-18650");
    document::initialize_symbols(&mut p);
    let batch = CommandBatch {
        expected_revision: p.revision,
        commands: vec![ProjectCommand::SetParameter {
            id: "cell".into(),
            key: "fullVoltage".into(),
            value: 2.,
        }],
    };
    assert!(
        apply_batch(&p, &batch, &catalog)
            .unwrap_err()
            .contains("Pile/batterie")
    );
    add(&mut p, "switch", "switch-toggle-spdt", "SW1");
    document::initialize_symbols(&mut p);
    let batch = CommandBatch {
        expected_revision: p.revision,
        commands: vec![ProjectCommand::SetParameter {
            id: "switch".into(),
            key: "position".into(),
            value: 0.5,
        }],
    };
    assert!(
        apply_batch(&p, &batch, &catalog)
            .unwrap_err()
            .contains("position discrète")
    );
    near(
        p.components
            .iter()
            .find(|c| c.id == "switch")
            .unwrap()
            .values["position"],
        0.,
        0.,
    );
}

#[test]
fn loaded_potentiometer_obeys_the_voltage_divider_and_endpoints_remain_finite() {
    let mut p = empty();
    add(&mut p, "source", "supply-dc", "J1");
    add(&mut p, "pot", "potentiometer-10000ohm", "RV1");
    add(&mut p, "load", "resistor", "R1");
    set(&mut p, "source", "voltage", 10.);
    set(&mut p, "load", "resistance", 10000.);
    set(&mut p, "load", "tempco", 0.);
    net(&mut p, "VIN", &[("source", "1"), ("pot", "1")]);
    net(&mut p, "OUT", &[("pot", "2"), ("load", "1")]);
    net(
        &mut p,
        "GND",
        &[("source", "2"), ("pot", "3"), ("load", "2")],
    );
    let run = calculate(&mut p, 0.01).unwrap();
    let bottom = 1. / (1. / 5001. + 1. / 10000.);
    near(
        run.samples[0].nodes["OUT"],
        10. * bottom / (5001.05 + bottom),
        1e-7,
    );
    for position in [0., 1.] {
        set(&mut p, "pot", "position", position);
        assert!(calculate(&mut p, 0.01).unwrap().samples[0].nodes["OUT"].is_finite());
    }
    assert!(
        spice::netlist(&p, &SimulationSettings::default())
            .unwrap()
            .contains("Rcontact")
    );
}

#[test]
fn spdt_selects_exactly_one_throw_and_center_off_leaks_only() {
    let mut p = empty();
    add(&mut p, "source", "supply-dc", "J1");
    add(&mut p, "switch", "switch-toggle-spdt-center-off", "SW1");
    for (id, r) in [("no", "R1"), ("nc", "R2")] {
        add(&mut p, id, "resistor", r);
        set(&mut p, id, "resistance", 1000.);
        set(&mut p, id, "tempco", 0.);
    }
    set(&mut p, "source", "voltage", 5.);
    net(&mut p, "VIN", &[("source", "1"), ("switch", "1")]);
    net(&mut p, "NO", &[("switch", "2"), ("no", "1")]);
    net(&mut p, "NC", &[("switch", "3"), ("nc", "1")]);
    net(&mut p, "GND", &[("source", "2"), ("no", "2"), ("nc", "2")]);
    for position in [0., 1., 2.] {
        set(&mut p, "switch", "position", position);
        let run = calculate(&mut p, 0.001).unwrap();
        let s = &run.samples[0];
        for (id, active) in [("no", position == 1.), ("nc", position == 0.)] {
            if active {
                near(s.readings[id].current, 5. / 1000.1, 1e-8);
            } else {
                assert!(s.readings[id].current.abs() < 1e-9);
            }
        }
    }
    // An unconnected throw remains an open internal node and exports explicitly.
    p.nets.retain(|n| n.name != "NC");
    p.components.retain(|c| c.id != "nc");
    p.nets
        .iter_mut()
        .find(|n| n.name == "GND")
        .unwrap()
        .nodes
        .retain(|n| n.component_id != "nc");
    calculate(&mut p, 0.001).unwrap();
    assert!(
        spice::netlist(&p, &SimulationSettings::default())
            .unwrap()
            .contains("unused")
    );
}

#[test]
fn switch_poles_dip_channels_and_tactile_pairs_have_the_correct_isolation() {
    assert!(
        !devices::connections("switch_dpdt")
            .iter()
            .any(|&(a, b)| (a < 3) != (b < 3))
    );
    let mut p = empty();
    add(&mut p, "dut", "switch-dip-8", "SW1");
    let c = &mut p.components[0];
    c.values.insert("closed1".into(), 1.);
    let voltages = [
        5., 3., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0.,
    ];
    let point = devices::evaluate("switch_dip8", c, &voltages, 0., true, Default::default());
    near(point.currents[0], 100., 1e-10);
    near(point.currents[15], -100., 1e-10);
    assert!(point.currents[1].abs() < 1e-9);
    near(point.currents.iter().sum(), 0., 1e-9);
    let mut circuit = battery_load("battery-alkaline-aa");
    add(&mut circuit, "dip", "switch-dip-8", "SW1");
    set(&mut circuit, "dip", "closed1", 1.);
    circuit
        .nets
        .iter_mut()
        .find(|n| n.name == "VOUT")
        .unwrap()
        .nodes
        .retain(|n| n.component_id != "load");
    circuit
        .nets
        .iter_mut()
        .find(|n| n.name == "VOUT")
        .unwrap()
        .nodes
        .push(PinRef {
            component_id: "dip".into(),
            pin_id: "1".into(),
        });
    net(&mut circuit, "SWOUT", &[("dip", "16"), ("load", "1")]);
    assert!(calculate(&mut circuit, 0.001).unwrap().samples[0].readings["load"].current > 0.1);
    let mut p = empty();
    add(&mut p, "dut", "switch-tactile-4pin", "SW1");
    let c = &mut p.components[0];
    let released = devices::evaluate(
        "switch_tactile",
        c,
        &[5., 5., 0., 0.],
        0.,
        true,
        Default::default(),
    );
    assert!(released.currents[0].abs() < 1e-9);
    c.values.insert("closed".into(), 1.);
    let pressed = devices::evaluate(
        "switch_tactile",
        c,
        &[5., 5., 0., 0.],
        0.,
        true,
        Default::default(),
    );
    near(pressed.currents[0], 100., 1e-10);
    assert!(devices::connections("switch_tactile").contains(&(0, 1)));
}

#[test]
fn zener_has_forward_and_reverse_conduction_and_ldr_handles_complete_darkness() {
    let mut p = empty();
    add(&mut p, "source", "supply-dc", "J1");
    add(&mut p, "r", "resistor", "R1");
    add(&mut p, "z", "zener-5p1v", "D1");
    set(&mut p, "source", "voltage", 12.);
    set(&mut p, "r", "resistance", 1000.);
    set(&mut p, "r", "tempco", 0.);
    net(&mut p, "VIN", &[("source", "1"), ("r", "1")]);
    net(&mut p, "OUT", &[("r", "2"), ("z", "2")]);
    net(&mut p, "GND", &[("source", "2"), ("z", "1")]);
    let run = calculate(&mut p, 0.001).unwrap();
    // The BZX55C5V1 model is specified at 5 mA with 35 Ω differential impedance.
    let i = (12. - 5.1 + 0.005 * 35.) / (1000.05 + 35.);
    near(run.samples[0].nodes["OUT"], 5.1 + (i - 0.005) * 35., 1e-7);
    assert!(run.samples[0].readings["z"].current < 0.);
    let old = serde_json::from_str::<Vec<ComponentDefinition>>(include_str!(
        "../../../data/catalog/components.json"
    ))
    .unwrap()
    .into_iter()
    .find(|d| d.id == "zener-5p1v")
    .unwrap();
    p.components
        .iter_mut()
        .find(|c| c.id == "z")
        .unwrap()
        .values = old
        .parameters
        .iter()
        .map(|s| (s.key.clone(), s.initial))
        .collect();
    *p.definitions.iter_mut().find(|d| d.id == old.id).unwrap() = old.clone();
    let legacy = calculate(&mut p, 0.001).unwrap();
    near(
        legacy.samples[0].nodes["OUT"],
        5.1 + 5. * (12. - 5.1) / 1005.05,
        1e-7,
    );
    let mut p = empty();
    add(&mut p, "ldr", "photoresistor", "R1");
    let c = &mut p.components[0];
    near(devices::photoresistance(c), 10000., 0.);
    c.values.insert("illuminance".into(), 0.);
    near(devices::photoresistance(c), 1e6, 0.);
    c.values.insert("illuminance".into(), 100.);
    assert!(devices::photoresistance(c) < 3000.);
}

#[test]
fn new_contact_and_battery_jacobians_match_finite_differences() {
    for (id, voltages) in [
        ("battery-liion-18650", vec![3.8, 0.]),
        ("potentiometer-10000ohm", vec![5., 1., 0.]),
        ("switch-toggle-dpdt", vec![5., 2., 1., 8., 4., 0.]),
    ] {
        let mut p = empty();
        add(&mut p, "dut", id, "U1");
        let c = &p.components[0];
        let kind = &p.definitions[0].kind;
        let memory = devices::Memory {
            battery_soc: Some(0.8),
            ..Default::default()
        };
        let point = devices::evaluate(kind, c, &voltages, 0.001, false, memory);
        for j in 0..voltages.len() {
            let mut a = voltages.clone();
            let mut b = voltages.clone();
            a[j] += 1e-6;
            b[j] -= 1e-6;
            let pa = devices::evaluate(kind, c, &a, 0.001, false, memory);
            let pb = devices::evaluate(kind, c, &b, 0.001, false, memory);
            for i in 0..voltages.len() {
                near(
                    point.jacobian[i][j],
                    (pa.currents[i] - pb.currents[i]) / 2e-6,
                    1e-6,
                );
            }
        }
    }
}
