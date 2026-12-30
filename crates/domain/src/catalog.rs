use crate::*;

pub fn reference_prefix(kind: &str) -> &'static str {
    match kind {
        "resistor" | "thermistor" | "photoresistor" => "R",
        "potentiometer" => "RV",
        "battery" => "BT",
        "capacitor" => "C",
        "inductor" => "L",
        "led" | "diode" | "zener" | "tvs" | "bridge" => "D",
        "mosfet" | "bjt" => "Q",
        "fuse" | "ptc" => "F",
        "source" | "source_ac" | "current_source" | "connector" => "J",
        "relay" => "K",
        "motor" => "M",
        kind if kind.starts_with("switch") => "SW",
        _ => "U",
    }
}

/// The initial footprint library supports through-hole parts and front-side SMD pads.
pub fn is_smd(d: &ComponentDefinition) -> bool {
    if !d.pins.is_empty() && d.pins.iter().all(|p| p.pad.is_some()) {
        d.pins
            .iter()
            .all(|p| p.pad.as_ref().unwrap().drill.is_none())
    } else {
        d.id.ends_with("-smd") || d.id == "shunt"
    }
}

pub fn pad_geometry(d: &ComponentDefinition, p: &PinDefinition) -> PadGeometry {
    p.pad.clone().unwrap_or_else(|| {
        let smd = is_smd(d);
        PadGeometry {
            width: 1.7,
            height: 1.7,
            drill: if smd { None } else { Some(0.8) },
            shape: if smd { "rect" } else { "circle" }.into(),
        }
    })
}
/// Preserve frozen definitions while allowing an updated catalog profile in the same project.
pub fn insertion_profile(
    definitions: &[ComponentDefinition],
    incoming: &ComponentDefinition,
) -> DomainResult<ComponentDefinition> {
    if !definitions
        .iter()
        .any(|d| d.id == incoming.id && d != incoming)
    {
        return Ok(incoming.clone());
    }
    let mut candidate = incoming.clone();
    if let Some(existing) = definitions.iter().find(|existing| {
        if is_smd(existing) != is_smd(incoming) {
            return false;
        }
        candidate.id.clone_from(&existing.id);
        &candidate == *existing
    }) {
        return Ok(existing.clone());
    }
    let smd = is_smd(incoming);
    let stem = incoming.id.trim_end_matches("-smd");
    let stem: String = stem.chars().take(70).collect();
    for version in 1..=2001 {
        let id = format!("{stem}-profile-{version}{}", if smd { "-smd" } else { "" });
        if !definitions.iter().any(|d| d.id == id) {
            let mut copy = incoming.clone();
            copy.id = id;
            return Ok(copy);
        }
    }
    Err("Trop de versions de cette définition dans le projet".into())
}

pub fn mounting_holes(b: &Board) -> [Point; 4] {
    [
        Point { x: 4., y: 4. },
        Point {
            x: b.width - 4.,
            y: 4.,
        },
        Point {
            x: 4.,
            y: b.height - 4.,
        },
        Point {
            x: b.width - 4.,
            y: b.height - 4.,
        },
    ]
}

pub fn builtin_catalog() -> Vec<ComponentDefinition> {
    let mut items: Vec<ComponentDefinition> =
        serde_json::from_str(include_str!("../../../data/catalog/components.json"))
            .expect("catalogue");
    items.extend(
        serde_json::from_str::<Vec<ComponentDefinition>>(include_str!(
            "../../../data/catalog/industrial.json"
        ))
        .expect("interfaces industrielles"),
    );
    crate::package::populate(&mut items);
    items
}

pub fn definition<'a>(p: &'a ProjectSnapshot, id: &str) -> DomainResult<&'a ComponentDefinition> {
    p.definitions
        .iter()
        .find(|d| d.id == id)
        .ok_or_else(|| format!("Définition inconnue : {id}"))
}

pub fn pin_position(p: &ProjectSnapshot, node: &PinRef) -> Option<Point> {
    let c = p.components.iter().find(|c| c.id == node.component_id)?;
    let d = definition(p, &c.definition_id).ok()?;
    let pin = d.pins.iter().find(|pin| pin.id == node.pin_id)?;
    let a = c.rotation.to_radians();
    Some(Point {
        x: c.position.x + pin.x * a.cos() - pin.y * a.sin(),
        y: c.position.y + pin.x * a.sin() + pin.y * a.cos(),
    })
}

pub fn value(c: &ComponentInstance, key: &str, default: f64) -> f64 {
    c.values.get(key).copied().unwrap_or(default)
}

pub fn net_for<'a>(p: &'a ProjectSnapshot, component: &str, pin: &str) -> Option<&'a Net> {
    p.nets.iter().find(|n| {
        n.nodes
            .iter()
            .any(|r| r.component_id == component && r.pin_id == pin)
    })
}

/// Find the connected ground pad on modules with interchangeable GND headers.
pub fn component_ground<'a>(p: &'a ProjectSnapshot, c: &str) -> Option<&'a Net> {
    let part = p.components.iter().find(|v| v.id == c)?;
    definition(p, &part.definition_id)
        .ok()?
        .pins
        .iter()
        .filter(|pin| pin.name == "GND")
        .find_map(|pin| net_for(p, c, &pin.id))
}

/// Voltage-producing ports in the device equations, independent of the
/// display name of the rail. A common return is not a second output supply.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum VoltagePort {
    Supply,
    Return,
}
pub fn voltage_port(d: &ComponentDefinition, pin: &str) -> Option<VoltagePort> {
    if d.electrical_model == "geometry" {
        return None;
    }
    match (d.kind.as_str(), pin) {
        ("source" | "source_ac" | "battery", "1") | ("regulator" | "buck" | "bridge", "3") => {
            Some(VoltagePort::Supply)
        }
        ("source" | "source_ac" | "battery", "2") | ("bridge", "4") => Some(VoltagePort::Return),
        _ => None,
    }
}

/// The virtual DevKit rail is a fallback. An explicit supply takes precedence
/// and two modules on the same rail must not stamp parallel ideal sources.
pub fn bench_supplies_logic(p: &ProjectSnapshot, c: &ComponentInstance) -> bool {
    let Some(rail) = definition(p, &c.definition_id)
        .ok()
        .filter(|d| d.kind == "mcu" && d.electrical_model == "testbench")
        .and_then(|d| d.pins.iter().find(|pin| pin.name == "3V3"))
        .and_then(|pin| net_for(p, &c.id, &pin.id))
    else {
        return false;
    };
    for node in &rail.nodes {
        if node.component_id == c.id {
            continue;
        }
        let Some(other) = p
            .components
            .iter()
            .find(|other| other.id == node.component_id)
        else {
            continue;
        };
        let Ok(d) = definition(p, &other.definition_id) else {
            continue;
        };
        if voltage_port(d, &node.pin_id) == Some(VoltagePort::Supply)
            || (other.id < c.id
                && d.kind == "mcu"
                && d.electrical_model == "testbench"
                && d.pins
                    .iter()
                    .any(|pin| pin.id == node.pin_id && pin.name == "3V3"))
        {
            return false;
        }
    }
    true
}
