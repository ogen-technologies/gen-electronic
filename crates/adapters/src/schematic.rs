//! Shared logical geometry, portable SVG and a self-contained KiCad schematic.
use crate::sexpr::quote;
use gen_domain::{catalog::*, symbols, *};
fn xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}
fn uuid(key: &str) -> String {
    // Stable UUID-shaped identifiers keep symbol-to-footprint associations across exports.
    let mut a = 0xcbf29ce484222325u64;
    let mut b = 0x84222325cbf29ce4u64;
    for byte in key.bytes() {
        a = (a ^ byte as u64).wrapping_mul(0x100000001b3);
        b = (b ^ byte as u64).wrapping_mul(0x100000001b3).rotate_left(7);
    }
    format!(
        "{:08x}-{:04x}-4{:03x}-8{:03x}-{:012x}",
        a >> 32,
        (a >> 16) & 0xffff,
        a & 0xfff,
        b >> 52,
        b & 0xffffffffffff
    )
}
pub fn symbol_path(p: &ProjectSnapshot, id: &str) -> String {
    format!(
        "/{}/{}",
        uuid(&format!("{}:root", p.id)),
        uuid(&format!("{}:symbol:{id}", p.id))
    )
}
fn property(key: &str, value: &str, x: f64, y: f64, hidden: bool) -> String {
    format!(
        "(property {} {} (at {x} {y} 0) (effects (font (size 1.27 1.27)) {}))\n",
        quote(key),
        quote(value),
        if hidden { "(hide yes)" } else { "" }
    )
}
pub(crate) fn value_label(c: &ComponentInstance, d: &ComponentDefinition) -> String {
    let (key, unit) = match d.kind.as_str() {
        "resistor" | "potentiometer" | "photoresistor" => ("resistance", "ohm"),
        "capacitor" => ("capacitance", "F"),
        "inductor" => ("inductance", "H"),
        "source" | "source_ac" => ("voltage", "V"),
        "battery" => ("nominalVoltage", "V"),
        _ => return d.name.clone(),
    };
    format!("{} {unit}", value(c, key, 0.))
}
fn symbol_graphics(model: &SymbolDefinition) -> String {
    let mut out = String::new();
    for g in &model.graphics {
        let shape = match g {
            SymbolGraphic::Circle { center, radius } => format!(
                "circle (center {} {}) (radius {radius})",
                center.x, -center.y
            ),
            SymbolGraphic::Rectangle { from, to } => format!(
                "rectangle (start {} {}) (end {} {})",
                from.x, -from.y, to.x, -to.y
            ),
            SymbolGraphic::Line { from, to } => format!(
                "polyline (pts (xy {} {}) (xy {} {}))",
                from.x, -from.y, to.x, -to.y
            ),
            SymbolGraphic::Polyline { points } => format!(
                "polyline (pts {})",
                points
                    .iter()
                    .map(|p| format!("(xy {} {})", p.x, -p.y))
                    .collect::<Vec<_>>()
                    .join(" ")
            ),
        };
        out.push_str(&format!(
            "({shape} (stroke (width 0.254) (type default)) (fill (type none)))\n"
        ));
    }
    out
}
pub fn kicad(p: &ProjectSnapshot) -> DomainResult<String> {
    gen_domain::commands::validate_project(p)?;
    let root_uuid = uuid(&format!("{}:root", p.id));
    let mut out = format!(
        "(kicad_sch (version 20250114) (generator \"gen-electronic\") (uuid {}) (paper \"A3\") (title_block (title {}))\n(lib_symbols\n",
        quote(&root_uuid),
        quote(&p.name)
    );
    out.push_str(&library_symbols(p, true));
    out.push_str(")\n");
    for c in &p.components {
        let d = definition(p, &c.definition_id)?;
        let s = &p.schematic[&c.id];
        let model = symbols::definition(d);
        if (s.rotation / 90. - (s.rotation / 90.).round()).abs() > 1e-6 {
            return Err(format!(
                "{} : l’export KiCad du schéma nécessite une rotation multiple de 90°.",
                c.reference
            ));
        }
        let angle = (360. - s.rotation) % 360.;
        let id = uuid(&format!("{}:symbol:{}", p.id, c.id));
        out.push_str(&format!("(symbol (lib_id {}) (at {} {} {angle}) (unit 1) (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (uuid {})\n",quote(&format!("GenElectronic:{}",supply_variant(p,c,d).identifier(d))),s.position.x,s.position.y,quote(&id)));
        out.push_str(&property(
            "Reference",
            &c.reference,
            s.position.x,
            s.position.y - model.height / 2. - 2.,
            false,
        ));
        out.push_str(&property(
            "Value",
            &value_label(c, d),
            s.position.x,
            s.position.y + model.height / 2. + 2.,
            false,
        ));
        out.push_str(&property(
            "Footprint",
            &format!("GenElectronic:{}", d.id),
            s.position.x,
            s.position.y,
            true,
        ));
        for pin in &model.pins {
            out.push_str(&format!(
                "(pin {} (uuid {}))\n",
                quote(&pin.id),
                quote(&uuid(&format!("{id}:pin:{}", pin.id)))
            ));
        }
        out.push_str(&format!(
            "(instances (project \"board\" (path {} (reference {}) (unit 1)))))\n",
            quote(&format!("/{root_uuid}")),
            quote(&c.reference)
        ));
        for pin in &model.pins {
            let node = PinRef {
                component_id: c.id.clone(),
                pin_id: pin.id.clone(),
            };
            let pos = symbols::pin_position(p, &node).ok_or("Broche schématique absente")?;
            if let Some(net) = net_for(p, &c.id, &pin.id) {
                out.push_str(&format!("(label {} (at {} {} 0) (effects (font (size 1.0 1.0)) (justify left bottom)) (uuid {}))\n",quote(&net.name),pos.x,pos.y,quote(&uuid(&format!("{id}:label:{}",pin.id)))));
            } else {
                out.push_str(&format!(
                    "(no_connect (at {} {}) (uuid {}))\n",
                    pos.x,
                    pos.y,
                    quote(&uuid(&format!("{id}:nc:{}", pin.id)))
                ));
            }
        }
    }
    out.push_str("(sheet_instances (path \"/\" (page \"1\"))) (embedded_fonts no))\n");
    Ok(out)
}
// A local tree joins at most four pins. Only compare sections on the same
// net. Coincident runs form a single arm, even if several paths share it.
fn junctions(wires: &[SchematicWire]) -> Vec<Point> {
    use pcb::EPS;
    let mut dots = Vec::new();
    for links in wires.chunk_by(|a, b| a.net_id == b.net_id) {
        if links.len() < 2 || links[0].to.is_none() {
            continue;
        }
        let segments: Vec<_> = links
            .iter()
            .flat_map(|w| w.points.windows(2).map(|p| Bounds::segment(p[0], p[1], 0.)))
            .collect();
        let mut crossings: Vec<(Point, u8)> = Vec::new();
        for h in segments.iter().filter(|s| s.max.x - s.min.x > EPS) {
            for v in segments.iter().filter(|s| s.max.y - s.min.y > EPS) {
                if !h.overlaps(*v, 2. * EPS) {
                    continue;
                }
                let at = Point {
                    x: v.min.x,
                    y: h.min.y,
                };
                let arms = (u8::from(h.min.x < at.x - EPS))
                    | (u8::from(h.max.x > at.x + EPS) << 1)
                    | (u8::from(v.min.y < at.y - EPS) << 2)
                    | (u8::from(v.max.y > at.y + EPS) << 3);
                if let Some((_, mask)) = crossings
                    .iter_mut()
                    .find(|(q, _)| (at.x - q.x).abs() < EPS && (at.y - q.y).abs() < EPS)
                {
                    *mask |= arms;
                } else {
                    crossings.push((at, arms));
                }
            }
        }
        dots.extend(
            crossings
                .into_iter()
                .filter(|(_, mask)| mask.count_ones() >= 3)
                .map(|(p, _)| p),
        );
    }
    dots
}

pub fn svg(p: &ProjectSnapshot) -> DomainResult<String> {
    gen_domain::commands::validate_project(p)?;
    let wires = symbols::wires(p);
    let bounds = symbols::drawing_bounds(p, &wires);
    let (left, top) = (bounds.min.x - 12., bounds.min.y - 12.);
    let (width, height) = (bounds.max.x - left + 12., bounds.max.y - top + 12.);
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{left} {top} {width} {height}\"><title>{}</title><rect x=\"{left}\" y=\"{top}\" width=\"100%\" height=\"100%\" fill=\"white\"/><g font-family=\"sans-serif\" font-size=\"1.8\" stroke-width=\"0.25\">",
        xml(&p.name)
    );
    let names: std::collections::BTreeMap<_, _> =
        p.nets.iter().map(|n| (&n.id, xml(&n.name))).collect();
    for w in &wires {
        let points = w
            .points
            .iter()
            .map(|p| format!("{},{}", p.x, p.y))
            .collect::<Vec<_>>()
            .join(" ");
        out.push_str(&format!("<polyline points=\"{points}\" stroke=\"#168478\" fill=\"none\"><title>{}</title></polyline>",names[&w.net_id]));
    }
    for at in junctions(&wires) {
        out.push_str(&format!(
            "<circle class=\"junction\" cx=\"{}\" cy=\"{}\" r=\"0.58\" fill=\"#168478\"/>",
            at.x, at.y
        ));
    }
    for w in &wires {
        if let Some(at) = w.label {
            out.push_str(&format!("<text x=\"{}\" y=\"{}\" text-anchor=\"middle\" dominant-baseline=\"central\" font-family=\"monospace\" fill=\"#0d6558\" stroke=\"white\" stroke-width=\"0.5\" paint-order=\"stroke\">{}</text>",at.x,at.y,names[&w.net_id]));
        }
    }
    for c in &p.components {
        let d = definition(p, &c.definition_id)?;
        let s = &p.schematic[&c.id];
        let model = symbols::definition(d);
        out.push_str(&format!(
            "<g transform=\"translate({} {}) rotate({})\" stroke=\"#1c343a\" fill=\"none\">",
            s.position.x, s.position.y, s.rotation
        ));
        for g in &model.graphics {
            out.push_str(&match g {
                SymbolGraphic::Line { from, to } => format!(
                    "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\"/>",
                    from.x, from.y, to.x, to.y
                ),
                SymbolGraphic::Rectangle { from, to } => format!(
                    "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/>",
                    from.x.min(to.x),
                    from.y.min(to.y),
                    (to.x - from.x).abs(),
                    (to.y - from.y).abs()
                ),
                SymbolGraphic::Circle { center, radius } => format!(
                    "<circle cx=\"{}\" cy=\"{}\" r=\"{radius}\"/>",
                    center.x, center.y
                ),
                SymbolGraphic::Polyline { points } => format!(
                    "<polyline points=\"{}\"/>",
                    points
                        .iter()
                        .map(|p| format!("{},{}", p.x, p.y))
                        .collect::<Vec<_>>()
                        .join(" ")
                ),
            });
        }
        out.push_str(&format!("<text x=\"0\" y=\"{}\" text-anchor=\"middle\" stroke=\"none\" fill=\"#1c343a\">{} · {}</text>",-model.height/2.-2.,xml(&c.reference),xml(&value_label(c,d))));
        for pin in &model.pins {
            out.push_str(&format!(
                "<circle cx=\"{}\" cy=\"{}\" r=\"0.35\"><title>{}</title></circle>",
                pin.position.x,
                pin.position.y,
                xml(&pin.name)
            ));
        }
        out.push_str("</g>");
    }
    out.push_str("</g></svg>");
    Ok(out)
}

// A rail with several voltage sources sharing a return has one reference
// driver. Additional negative terminals are returns, not competing sources.
// Distinct positive outputs stay visible to KiCad's pin-to-pin ERC.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum SupplyVariant {
    Standard,
    SharedReturn,
    ExternalLogic,
    UsbReturn(usize),
}
impl SupplyVariant {
    fn identifier(self, d: &ComponentDefinition) -> String {
        let suffix = match self {
            Self::Standard => "",
            Self::SharedReturn => ".CommonReturn",
            Self::ExternalLogic => ".External3V3",
            Self::UsbReturn(i) => return format!("{}.UsbReturn{}", d.id, i + 1),
        };
        format!("{}{suffix}", d.id)
    }
    fn electrical_type(self, d: &ComponentDefinition, pin: &SymbolPin) -> &'static str {
        match voltage_port(d, &pin.id) {
            Some(VoltagePort::Return) if self == Self::SharedReturn => return "passive",
            Some(_) => return "power_out",
            None => {}
        }
        if d.kind == "mcu"
            && d.electrical_model == "testbench"
            && self != Self::ExternalLogic
            && (pin.name == "3V3" || matches!(self, Self::UsbReturn(i) if d.pins[i].id == pin.id))
        {
            return "power_out";
        }
        match pin.role.as_str() {
            "input" => "input",
            "output" => "output",
            "power" => "power_in",
            _ => "passive",
        }
    }
}

fn supply_variant(
    p: &ProjectSnapshot,
    c: &ComponentInstance,
    d: &ComponentDefinition,
) -> SupplyVariant {
    if d.kind == "mcu" && d.electrical_model == "testbench" {
        if !bench_supplies_logic(p, c) {
            return SupplyVariant::ExternalLogic;
        }
        // The same USB-powered bench source that drives 3V3 in SPICE
        // supplies its return. Prefer an explicit supply on a common ground.
        // Select only the first connected GND, as in the simulator.
        if let Some((index, ground)) = d
            .pins
            .iter()
            .enumerate()
            .filter(|(_, pin)| pin.name == "GND")
            .find_map(|(i, pin)| net_for(p, &c.id, &pin.id).map(|net| (i, net)))
        {
            let driven = ground.nodes.iter().any(|node| {
                let Some(other) = p
                    .components
                    .iter()
                    .find(|other| other.id == node.component_id)
                else {
                    return false;
                };
                let Ok(profile) = definition(p, &other.definition_id) else {
                    return false;
                };
                voltage_port(profile, &node.pin_id).is_some()
                    || (other.id < c.id
                        && profile.kind == "mcu"
                        && component_ground(p, &other.id).is_some_and(|net| net.id == ground.id)
                        && bench_supplies_logic(p, other))
            });
            if !driven {
                return SupplyVariant::UsbReturn(index);
            }
        }
        return SupplyVariant::Standard;
    }
    let Some(return_net) = d
        .pins
        .iter()
        .find(|pin| voltage_port(d, &pin.id) == Some(VoltagePort::Return))
        .and_then(|ret| net_for(p, &c.id, &ret.id))
    else {
        return SupplyVariant::Standard;
    };
    if return_net.nodes.iter().any(|node| {
        node.component_id != c.id
            && p.components
                .iter()
                .find(|v| v.id == node.component_id)
                .and_then(|v| definition(p, &v.definition_id).ok())
                .and_then(|other| voltage_port(other, &node.pin_id))
                .is_some_and(|port| port == VoltagePort::Supply || node.component_id < c.id)
    }) {
        return SupplyVariant::SharedReturn;
    }
    SupplyVariant::Standard
}

fn library_symbols(p: &ProjectSnapshot, qualified: bool) -> String {
    let mut out = String::new();
    for d in &p.definitions {
        let model = symbols::definition(d);
        let mut variants = std::collections::BTreeSet::from([SupplyVariant::Standard]);
        for c in p.components.iter().filter(|c| c.definition_id == d.id) {
            variants.insert(supply_variant(p, c, d));
        }
        for variant in variants {
            let name = variant.identifier(d);
            out.push_str(&format!("(symbol {} (pin_names (offset 0.508)) (exclude_from_sim no) (in_bom yes) (on_board yes)\n",quote(&if qualified{format!("GenElectronic:{name}")}else{name.clone()})));
            out.push_str(&property(
                "Reference",
                reference_prefix(&d.kind),
                0.,
                model.height / 2. + 2.,
                false,
            ));
            out.push_str(&property(
                "Value",
                &d.name,
                0.,
                -model.height / 2. - 2.,
                false,
            ));
            out.push_str(&property(
                "Footprint",
                &format!("GenElectronic:{}", d.id),
                0.,
                0.,
                true,
            ));
            out.push_str(&format!(
                "(symbol {} {})\n(symbol {}\n",
                quote(&format!("{name}_0_1")),
                symbol_graphics(&model),
                quote(&format!("{name}_1_1"))
            ));
            for pin in &model.pins {
                let role = variant.electrical_type(d, pin);
                out.push_str(&format!("(pin {role} line (at {} {} {}) (length 0) (name {} (effects (font (size 0.9 0.9)))) (number {} (effects (font (size 0.9 0.9)))))\n",pin.position.x,-pin.position.y,pin.orientation,quote(&pin.name),quote(&pin.id)));
            }
            out.push_str(") (embedded_fonts no))\n");
        }
    }
    out
}
pub fn library(p: &ProjectSnapshot) -> DomainResult<String> {
    gen_domain::commands::validate_project(p)?;
    Ok(format!(
        "(kicad_symbol_lib (version 20241209) (generator \"gen-electronic\") {})\n",
        library_symbols(p, false)
    ))
}

#[test]
fn schematic_junctions_only_mark_shared_three_or_four_way_branches() {
    let node = PinRef {
        component_id: "r".into(),
        pin_id: "1".into(),
    };
    let wire = |id: &str, points: &[(f64, f64)]| SchematicWire {
        net_id: id.into(),
        from: node.clone(),
        to: Some(node.clone()),
        points: points.iter().map(|&(x, y)| Point { x, y }).collect(),
        label: None,
    };
    let cross = wire("a", &[(-2., 0.), (2., 0.)]);
    let through = wire("a", &[(0., -2.), (0., 2.)]);
    let other = wire("b", &[(0., -2.), (0., 2.)]);
    let branch = wire("a", &[(-2., 0.), (0., 0.), (0., 2.)]);
    let turn = wire("a", &[(-2., 0.), (0., 0.)]);
    assert!(junctions(&[cross.clone(), other]).is_empty());
    assert!(junctions(&[turn, branch.clone()]).is_empty());
    assert_eq!(
        junctions(&[cross.clone(), branch.clone()]),
        vec![Point::default()]
    );
    assert_eq!(junctions(&[cross, through, branch]), vec![Point::default()]);
}
