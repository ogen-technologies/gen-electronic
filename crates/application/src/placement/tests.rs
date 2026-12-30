use super::*;
use gen_domain::document;

fn node(id: &str, pin: &str) -> PinRef {
    PinRef {
        component_id: id.into(),
        pin_id: pin.into(),
    }
}

fn add(
    p: &mut ProjectSnapshot,
    reference: &str,
    definition_id: &str,
    x: f64,
    y: f64,
    rotation: f64,
) {
    let d = p
        .definitions
        .iter()
        .find(|d| d.id == definition_id)
        .unwrap();
    p.components.push(ComponentInstance {
        id: reference.into(),
        reference: reference.into(),
        definition_id: definition_id.into(),
        values: d
            .parameters
            .iter()
            .map(|param| (param.key.clone(), param.initial))
            .collect(),
        placement_locked: matches!(d.kind.as_str(), "timer" | "led" | "switch_dip4")
            .then_some(true),
        position: Point { x, y },
        rotation,
    });
}

// Each 555 has a bypass on the same pair of shared rails and a separate
// capacitor on CTRL. RESET is also tied high. A rail centroid or a cutoff at
// the first 16 pins leaves the outer channels without local decoupling.
fn timer_array(count: usize) -> ProjectSnapshot {
    let mut p = document::empty("bank".into(), "Oscillators".into(), 120., 96.);
    p.definitions = builtin_catalog()
        .into_iter()
        .filter(|d| matches!(d.id.as_str(), "timer" | "capacitor-smd" | "supply-dc"))
        .collect();
    add(&mut p, "J1", "supply-dc", 60., 91., 0.);
    let mut supply = vec![node("J1", "1")];
    let mut ground = vec![node("J1", "2")];
    for i in 0..count {
        let chip = format!("U{}", i + 1);
        let bypass = format!("C{}", 2 * i + 1);
        let control = format!("C{}", 2 * i + 2);
        add(
            &mut p,
            &chip,
            "timer",
            15. + (i % 5) as f64 * 22.,
            14. + (i / 5) as f64 * 20.,
            (i % 4) as f64 * 90.,
        );
        add(&mut p, &bypass, "capacitor-smd", 51., 48., 0.);
        add(&mut p, &control, "capacitor-smd", 70., 48., 0.);
        supply.extend([node(&chip, "8"), node(&chip, "4"), node(&bypass, "1")]);
        ground.extend([node(&chip, "1"), node(&bypass, "2"), node(&control, "2")]);
        p.nets.push(Net {
            id: format!("control-{i}"),
            name: format!("CTRL{i}"),
            nodes: vec![node(&chip, "5"), node(&control, "1")],
        });
    }
    p.nets.extend([
        Net {
            id: "vcc".into(),
            name: "VCC".into(),
            nodes: supply,
        },
        Net {
            id: "ground".into(),
            name: "GND".into(),
            nodes: ground,
        },
    ]);
    document::initialize_symbols(&mut p);
    commands::validate_project(&p).unwrap();
    p
}

#[test]
fn repeated_supply_pairs_keep_one_local_capacitor_per_device() {
    let count = 20;
    let p = timer_array(count);
    let cancel = AtomicBool::new(false);
    let next = candidate(&p, Strategy::Topology, &cancel).unwrap();
    assert_eq!(next, candidate(&p, Strategy::Topology, &cancel).unwrap());
    assert_eq!(next.nets, p.nets);
    assert_eq!(next.schematic, p.schematic);
    let mut used = std::collections::BTreeSet::new();
    for (i, device) in next
        .components
        .iter()
        .enumerate()
        .filter(|(_, c)| c.definition_id == "timer")
    {
        assert_eq!(device, &p.components[i]);
        let pos = |id: &str, pin: &str| pin_position(&next, &node(id, pin)).unwrap();
        let nearby: Vec<_> = (0..count)
            .filter(|n| {
                let cap = format!("C{}", n * 2 + 1);
                distance(pos(&cap, "1"), pos(&device.id, "8"))
                    + distance(pos(&cap, "2"), pos(&device.id, "1"))
                    <= 12.
            })
            .collect();
        assert_eq!(nearby.len(), 1, "{}: {nearby:?}", device.id);
        assert!(used.insert(nearby[0]));
    }
    assert!(local_penalty(&next) < local_penalty(&p));
    assert!(!checks::check(&next).iter().any(|d| d.severity == "error"));
}

#[test]
fn restores_instead_of_returning_partial_packing_and_honors_cancel() {
    let mut p = timer_array(12);
    p.board.width = 20.;
    p.board.height = 20.;
    for c in &mut p.components {
        c.position = Point { x: 10., y: 10. };
        c.placement_locked = Some(false);
    }
    assert_eq!(
        candidate(&p, Strategy::Topology, &AtomicBool::new(false)).unwrap(),
        p
    );
    assert!(candidate(&p, Strategy::Topology, &AtomicBool::new(true)).is_err());
}

#[test]
fn anchored_bypass_keeps_its_copper_while_another_pad_leaves_a_hole() {
    let mut p = timer_array(1);
    let at = pin_position(&p, &node("C1", "1")).unwrap();
    p.traces.push(Trace {
        id: "existing".into(),
        net_id: "vcc".into(),
        width: 0.35,
        layer: "F.Cu".into(),
        points: vec![
            at,
            Point {
                x: at.x - 5.,
                y: at.y,
            },
        ],
    });
    let hole = mounting_holes(&p.board)[0];
    p.components
        .iter_mut()
        .find(|c| c.id == "C2")
        .unwrap()
        .position = hole;
    let next = candidate(&p, Strategy::Topology, &AtomicBool::new(false)).unwrap();
    assert_eq!(p.traces, next.traces);
    assert_eq!(pin_position(&next, &node("C1", "1")).unwrap(), at);
    assert_ne!(
        next.components
            .iter()
            .find(|c| c.id == "C2")
            .unwrap()
            .position,
        hole
    );
    assert!(!checks::check(&next).iter().any(|d| d.severity == "error"));
}

#[test]
fn channels_face_their_control_resistors_and_align_with_fixed_loads() {
    let mut p = document::empty("gates".into(), "Four channels".into(), 98., 66.);
    p.definitions = builtin_catalog()
        .into_iter()
        .filter(|d| {
            matches!(
                d.id.as_str(),
                "switch-dip-4" | "resistor-smd" | "led" | "mosfet-n"
            )
        })
        .collect();
    add(&mut p, "S1", "switch-dip-4", 10., 33., 0.);
    let mut ground = vec![];
    for i in 0..4 {
        let q = format!("Q{}", i + 1);
        let r = format!("R{}", i + 1);
        let d = format!("D{}", i + 1);
        add(&mut p, &d, "led", 91., 15. + 12. * i as f64, 0.);
        add(&mut p, &r, "resistor-smd", 48., 33., 0.);
        add(&mut p, &q, "mosfet-n", 48., 33., 90.);
        ground.push(node(&q, "3"));
        for (prefix, from, to) in [
            ("control", node("S1", &(8 - i).to_string()), node(&r, "1")),
            ("gate", node(&r, "2"), node(&q, "1")),
            ("load", node(&q, "2"), node(&d, "2")),
        ] {
            let id = format!("{prefix}-{i}");
            p.nets.push(Net {
                name: id.clone(),
                id,
                nodes: vec![from, to],
            });
        }
    }
    p.nets.push(Net {
        id: "ground".into(),
        name: "GND".into(),
        nodes: ground,
    });
    document::initialize_symbols(&mut p);
    commands::validate_project(&p).unwrap();
    let next = candidate(&p, Strategy::Topology, &AtomicBool::new(false)).unwrap();
    for i in 1..=4 {
        let pin = |id: &str, pin: &str| pin_position(&next, &node(id, pin)).unwrap();
        let q = format!("Q{i}");
        let gate = pin(&q, "1");
        let drain = pin(&q, "2");
        assert!(gate.x < drain.x);
        assert!((drain.y - pin(&format!("D{i}"), "2").y).abs() < EPS);
        assert!(distance(gate, pin(&format!("R{i}"), "2")) < 8.);
    }
    assert!(!checks::check(&next).iter().any(|d| d.severity == "error"));
}
