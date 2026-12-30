use crate::{
    catalog::*,
    pcb::{self, EPS},
    *,
};
use std::collections::{BTreeMap, BTreeSet};

fn issue(
    code: &str,
    severity: &str,
    title: &str,
    message: String,
    id: Option<String>,
) -> Diagnostic {
    Diagnostic {
        code: code.into(),
        severity: severity.into(),
        title: title.into(),
        message,
        component_id: id,
    }
}

// Pads, tracks and vias of one net may share copper. Their drill holes
// still need the substrate web specified by the board's clearance.
fn drill_rule(web: f64, clearance: f64) -> Option<(&'static str, &'static str)> {
    if web + EPS < 0. {
        Some(("drc.drill-overlap", "Perçages superposés"))
    } else if web + EPS < clearance {
        Some(("drc.drill-clearance", "Perçages trop proches"))
    } else {
        None
    }
}

pub fn check(p: &ProjectSnapshot) -> Vec<Diagnostic> {
    inspect(p, None, None)
}

pub struct BoardCheck {
    pub diagnostics: Vec<Diagnostic>,
    pub airwires: Vec<Airwire>,
    pub open_copper: Vec<OpenCopper>,
}

/// A session and its proposed board need both the checks and the residual
/// connections. Build and traverse each net's physical graph just once.
pub fn board_check(p: &ProjectSnapshot) -> BoardCheck {
    let mut airwires = Vec::new();
    let mut open_copper = Vec::new();
    let diagnostics = inspect(p, Some(&mut airwires), Some(&mut open_copper));
    BoardCheck {
        diagnostics,
        airwires,
        open_copper,
    }
}

fn inspect(
    p: &ProjectSnapshot,
    mut wires: Option<&mut Vec<Airwire>>,
    mut markers: Option<&mut Vec<OpenCopper>>,
) -> Vec<Diagnostic> {
    if !pcb::within_capacity(p) {
        return vec![issue("drc.capacity","error","Contrôle interactif hors capacité","Le DRC interactif est limité à 512 composants, 2 000 segments et 2 000 vias. Exportez le PCB pour un contrôle externe.".into(),None)];
    }
    let mut out = vec![];
    let holes = mounting_holes(&p.board);
    let copper_edge = pcb::copper_edge_clearance(&p.board);
    let links: BTreeMap<_, _> = p
        .nets
        .iter()
        .flat_map(|n| {
            n.nodes.iter().map(move |node| {
                (
                    (node.component_id.as_str(), node.pin_id.as_str()),
                    n.id.as_str(),
                )
            })
        })
        .collect();
    let mut pads = vec![];
    let mut bodies = vec![];
    let mut supplies = BTreeMap::<&str, Vec<&ComponentInstance>>::new();
    let shorts = shorted_sources(p);

    for c in &p.components {
        let Ok(d) = definition(p, &c.definition_id) else {
            continue;
        };
        let body = pcb::body(d, c.rotation).at(c.position);
        let yard = pcb::courtyard(d, c.rotation).at(c.position);
        bodies.push((c, body, yard, yard.bounds()));
        if pcb::antenna_keepout(d, c.rotation)
            .is_some_and(|area| !pcb::clears_copper(p, area.at(c.position), pcb::BOTH))
        {
            out.push(issue(
                "drc.antenna",
                "warning",
                "Cuivre sous l’antenne",
                format!("{} · Une piste ou un via empiète sur la zone réservée à l’antenne ou sa marge. Déplacez le cuivre ou essayez un recalcul complet.", c.reference),
                Some(c.id.clone()),
            ));
        }
        if !body.bounds().inside(&p.board, p.board.clearance) {
            out.push(issue(
                "board.edge",
                "error",
                "Composant en bord de carte",
                format!(
                    "{} dépasse le contour ou sa marge de sécurité.",
                    c.reference
                ),
                Some(c.id.clone()),
            ));
        }
        if holes
            .iter()
            .any(|&h| body.segment_gap(h, h) + EPS < pcb::HOLE_RADIUS + p.board.clearance)
        {
            out.push(issue(
                "drc.body-hole",
                "error",
                "Fixation inaccessible",
                format!("{} recouvre un trou de fixation ou sa marge.", c.reference),
                Some(c.id.clone()),
            ));
        }
        let mut missing = Vec::new();
        let mut connected = false;
        for pin in &d.pins {
            let pad = pcb::pad(d, pin, c.position, c.rotation);
            let area = pad.shape.bounds();
            let net = links.get(&(c.id.as_str(), pin.id.as_str())).copied();
            pads.push((c, pin, pad, area, net));
            if !area.inside(&p.board, copper_edge)
                || holes.iter().any(|&h| {
                    pad.shape.segment_gap(h, h) + EPS < pcb::HOLE_RADIUS + p.board.clearance
                })
            {
                out.push(issue(
                    "drc.pad-edge",
                    "error",
                    "Pastille hors zone utile",
                    format!(
                        "{}.{} est trop proche d’un bord ou d’un trou de fixation.",
                        c.reference, pin.name
                    ),
                    Some(c.id.clone()),
                ));
            }
            if let Some(net) = net {
                connected = true;
                if voltage_port(d, &pin.id) == Some(VoltagePort::Supply) {
                    supplies.entry(net).or_default().push(c);
                }
            } else if required_pin(d, pin) {
                missing.push(pin.name.as_str());
            }
        }
        if d.kind == "mcu" && component_ground(p, &c.id).is_none() {
            missing.push("GND");
        }
        if !connected && !d.pins.is_empty() {
            out.push(issue(
                "erc.unconnected",
                "warning",
                "Composant non connecté",
                format!("{} n’appartient à aucun réseau.", c.reference),
                Some(c.id.clone()),
            ));
        } else if !missing.is_empty() {
            out.push(issue(
                "erc.required-pin",
                "warning",
                "Broche nécessaire à la simulation",
                format!(
                    "{} attend une connexion sur {}.",
                    c.reference,
                    missing.join(", ")
                ),
                Some(c.id.clone()),
            ));
        }
        if shorts.contains(&c.id) {
            out.push(issue(
                "erc.source-short",
                "error",
                "Source en court-circuit",
                format!(
                    "L’alimentation et le retour de {} appartiennent au même réseau.",
                    c.reference
                ),
                Some(c.id.clone()),
            ));
        }
        if d.electrical_model == "geometry" {
            out.push(issue(
                "model.unavailable",
                "warning",
                "Modèle électrique à ajouter",
                format!(
                    "{} peut être implanté ; sa simulation nécessite un modèle qualifié.",
                    d.name
                ),
                Some(c.id.clone()),
            ));
        }
        if d.kind == "mcu" && d.electrical_model == "testbench" {
            let model = if bench_supplies_logic(p, c) {
                "Le banc fournit le rail 3V3 de ce module par une alimentation USB virtuelle."
            } else {
                "Le banc ne fournit pas de source de tension sur le rail 3V3 de ce module."
            };
            out.push(issue("model.testbench","info","Banc ESP32", format!("{model} Hors exécution du firmware, le réglage PWM agit sur IO23 si cette broche est reliée."),Some(c.id.clone())));
        }
        if d.kind == "fuse" {
            out.push(issue("model.fuse","info","Protection à qualifier","Le seuil I²t est un paramètre de banc. Utilisez une courbe fabricant avant de qualifier une protection réelle.".into(),Some(c.id.clone())));
        }
        if d.kind == "resistor"
            && value(c, "ratedPower", 1.) < 0.25
            && value(c, "resistance", 1.) < 10.
        {
            out.push(issue(
                "rating.power",
                "warning",
                "Vérifier la dissipation",
                format!(
                    "{} : faible résistance et puissance nominale limitée.",
                    c.reference
                ),
                Some(c.id.clone()),
            ));
        }
    }
    // Sharing ground is normal. Paralleling two physical outputs needs a
    // design review, even when both nominal voltages happen to match.
    for n in &p.nets {
        if let Some(outputs) = supplies.get(n.id.as_str()).filter(|v| v.len() > 1) {
            let refs = outputs
                .iter()
                .map(|c| c.reference.as_str())
                .collect::<Vec<_>>()
                .join(", ");
            out.push(issue(
                "erc.parallel-supplies",
                "warning",
                "Plusieurs alimentations sur un réseau",
                format!("Les sorties de {refs} sont reliées sur {}. Vérifiez la mise en parallèle des sources.",n.name),
                Some(outputs[0].id.clone()),
            ));
        }
    }
    for (i, &(a, body, yard, area)) in bodies.iter().enumerate() {
        for &(b, other, other_yard, bounds) in &bodies[..i] {
            if !area.overlaps(bounds, p.board.clearance) {
                continue;
            }
            if body.gap(other) + EPS < p.board.clearance {
                out.push(issue(
                    "drc.overlap",
                    "error",
                    "Boîtiers trop proches",
                    format!(
                        "{} et {} se chevauchent ou ne respectent pas l’écartement.",
                        a.reference, b.reference
                    ),
                    Some(a.id.clone()),
                ));
            } else if yard.gap(other_yard) + EPS < p.board.clearance {
                out.push(issue(
                    "drc.courtyard",
                    "error",
                    "Empreintes trop proches",
                    format!(
                        "Espace insuffisant entre {} et {} en tenant compte des pastilles qui dépassent du boîtier.",
                        a.reference, b.reference
                    ),
                    Some(a.id.clone()),
                ));
            }
        }
    }
    pads.sort_by(|a, b| a.3.min.x.total_cmp(&b.3.min.x));
    for (i, &(a, pin, pad, area, net)) in pads.iter().enumerate() {
        for &(b, other, opad, bounds, on) in &pads[i + 1..] {
            if bounds.min.x >= area.max.x + p.board.clearance - EPS {
                break;
            }
            if net.is_some() && net == on {
                if let (Some(a_hole), Some(b_hole)) = (pad.drill, opad.drill) {
                    if let Some((code, title)) = drill_rule(
                        distance(pad.center, opad.center) - (a_hole + b_hole) * 0.5,
                        p.board.clearance,
                    ) {
                        out.push(issue(
                            code,
                            "error",
                            title,
                            format!(
                                "Entre les perçages de {}.{} et {}.{}, prévoyez au moins {} mm.",
                                a.reference, pin.name, b.reference, other.name, p.board.clearance
                            ),
                            Some(a.id.clone()),
                        ));
                    }
                }
                continue;
            }
            if area.overlaps(bounds, p.board.clearance)
                && pad.shape.gap(opad.shape) + EPS < p.board.clearance
            {
                out.push(issue(
                    "drc.pad-pad",
                    "error",
                    "Pastilles trop proches",
                    format!(
                        "{}.{} et {}.{} ne respectent pas l’écartement.",
                        a.reference, pin.name, b.reference, other.name
                    ),
                    Some(a.id.clone()),
                ));
            }
        }
    }
    let mut pending = 0;
    for net in &p.nets {
        let graph = pcb::CopperGraph::new(p, net);
        if !graph.connected(net) {
            pending += 1;
            if let Some(ref mut wires) = wires {
                wires.extend(graph.airwires(net));
            }
        }
        let floating = graph
            .islands
            .iter()
            .filter(|g| g.pads.is_empty() && !g.traces.is_empty())
            .count();
        if floating > 0 {
            out.push(issue(
                "drc.floating-copper",
                "warning",
                "Cuivre sans connexion",
                format!(
                    "Le réseau {} comporte des pistes qui ne rejoignent aucune pastille.",
                    net.name
                ),
                None,
            ));
        }
        let mut open = graph
            .islands
            .iter()
            .filter(|g| !g.pads.is_empty())
            .flat_map(|g| &g.open_ends);
        if let Some(first) = open.next() {
            let side = if first.layer == pcb::FRONT {
                "F.Cu"
            } else {
                "B.Cu"
            };
            let title = match first.source {
                pcb::EndSource::Trace(_) => "Extrémité de piste libre",
                pcb::EndSource::Via(_) => "Via relié sur une seule face",
            };
            out.push(issue(
                "drc.dangling",
                "warning",
                title,
                format!("{} · {} sur {side} à ({:.2}, {:.2}) mm. Vérifiez le cuivre conservé ou essayez un recalcul complet.",
                    net.name, title, first.at.x, first.at.y),
                None,
            ));
        }
        if let Some(ref mut markers) = markers {
            for end in graph.islands.iter().flat_map(|g| &g.open_ends) {
                let (id, via) = match end.source {
                    pcb::EndSource::Trace(i) => (&p.traces[i].id, false),
                    pcb::EndSource::Via(i) => (&p.vias[i].id, true),
                };
                markers.push(OpenCopper {
                    id: id.clone(),
                    via,
                    net_id: net.id.clone(),
                    position: end.at,
                    layer: Some(
                        if end.layer == pcb::FRONT {
                            "F.Cu"
                        } else {
                            "B.Cu"
                        }
                        .into(),
                    ),
                });
            }
        }
    }
    if pending > 0 {
        out.push(issue(
            "drc.unrouted",
            "warning",
            "Réseaux à router",
            if pending == 1 {
                "Un réseau reste à router.".into()
            } else {
                format!("{pending} réseaux ne sont pas entièrement reliés par des pistes.")
            },
            None,
        ));
    }
    let areas: Vec<_> = p.traces.iter().map(pcb::Bounds::trace).collect();
    for (i, a) in p.traces.iter().enumerate() {
        for (j, b) in p.traces.iter().enumerate().skip(i + 1) {
            if a.net_id == b.net_id
                || a.layer != b.layer
                || !areas[i].overlaps(areas[j], p.board.clearance)
            {
                continue;
            }
            if a.points.windows(2).any(|s| {
                b.points.windows(2).any(|t| {
                    segment_distance(s[0], s[1], t[0], t[1]) + EPS
                        < (a.width + b.width) / 2. + p.board.clearance
                })
            }) {
                out.push(issue(
                    "drc.clearance",
                    "error",
                    "Écartement de pistes insuffisant",
                    format!(
                        "Les réseaux {} et {} sont trop proches sur {}.",
                        a.net_id, b.net_id, a.layer
                    ),
                    None,
                ));
            }
        }
    }
    for (t, area) in p.traces.iter().zip(&areas) {
        if t.points.windows(2).any(|s| distance(s[0], s[1]) < EPS) {
            out.push(issue(
                "drc.zero-segment",
                "warning",
                "Segment de longueur nulle",
                format!("{} contient des points consécutifs identiques.", t.id),
                None,
            ));
        }
        if t.points
            .iter()
            .any(|&pt| !pcb::Bounds::segment(pt, pt, t.width / 2.).inside(&p.board, copper_edge))
        {
            out.push(issue(
                "drc.trace-edge",
                "error",
                "Piste en bord de carte",
                format!("{} ne respecte pas l’écartement au bord.", t.id),
                None,
            ));
        }
        if holes.iter().any(|pt| {
            t.points.windows(2).any(|s| {
                point_segment_distance(*pt, s[0], s[1]) + EPS
                    < pcb::HOLE_RADIUS + t.width / 2. + p.board.clearance
            })
        }) {
            out.push(issue(
                "drc.mounting-hole",
                "error",
                "Piste proche d’un perçage",
                format!(
                    "{} ne respecte pas l’écartement aux trous de fixation.",
                    t.id
                ),
                None,
            ));
        }
        for &(c, pin, pad, bounds, net) in &pads {
            if bounds.min.x >= area.max.x + p.board.clearance - EPS {
                break;
            }
            if pad.layers & pcb::layer_mask(&t.layer) == 0
                || net == Some(t.net_id.as_str())
                || !area.overlaps(bounds, p.board.clearance)
            {
                continue;
            }
            if t.points
                .windows(2)
                .any(|s| pad.shape.segment_gap(s[0], s[1]) + EPS < t.width / 2. + p.board.clearance)
            {
                out.push(issue(
                    "drc.pad-clearance",
                    "error",
                    "Piste proche d’une autre pastille",
                    format!("{} croise la pastille {}.{}.", t.id, c.reference, pin.name),
                    Some(c.id.clone()),
                ));
            }
        }
    }
    for (i, via) in p.vias.iter().enumerate() {
        let radius = via.diameter / 2.;
        let edge = radius + p.board.clearance;
        if !pcb::Bounds::segment(via.position, via.position, radius).inside(&p.board, copper_edge)
            || holes
                .iter()
                .any(|pt| distance(*pt, via.position) + EPS < edge + pcb::HOLE_RADIUS)
        {
            out.push(issue(
                "drc.via-edge",
                "error",
                "Via près d’un bord ou perçage",
                format!("{} ne respecte pas l’écartement mécanique.", via.id),
                None,
            ));
        }
        let crosses_trace = p.traces.iter().filter(|t| t.net_id != via.net_id).any(|t| {
            t.points.windows(2).any(|s| {
                point_segment_distance(via.position, s[0], s[1]) + EPS < edge + t.width / 2.
            })
        });
        let mut crosses_pad = false;
        let area = pcb::Bounds::segment(via.position, via.position, edge);
        for &(c, pin, pad, bounds, net) in &pads {
            if bounds.min.x >= area.max.x - EPS {
                break;
            }
            if !area.overlaps(bounds, 0.) {
                continue;
            }
            if net != Some(via.net_id.as_str()) {
                crosses_pad |= pad.shape.segment_gap(via.position, via.position) + EPS < edge;
            } else if let Some(hole) = pad.drill {
                if let Some((code, title)) = drill_rule(
                    distance(via.position, pad.center) - (via.drill + hole) * 0.5,
                    p.board.clearance,
                ) {
                    out.push(issue(
                        code,
                        "error",
                        title,
                        format!(
                            "Entre les perçages de {} et {}.{}, prévoyez au moins {} mm.",
                            via.id, c.reference, pin.name, p.board.clearance
                        ),
                        Some(c.id.clone()),
                    ));
                }
            } else if pad.shape.segment_gap(via.position, via.position) + EPS < via.drill / 2. {
                out.push(issue(
                    "drc.via-in-pad",
                    "warning",
                    "Via dans une pastille CMS",
                    format!(
                        "Le perçage de {} empiète sur {}.{}. Déplacez le via ou vérifiez le procédé de remplissage avec le fabricant.",
                        via.id, c.reference, pin.name
                    ),
                    Some(c.id.clone()),
                ));
            }
        }
        let mut crosses_via = false;
        let mut closest_hole = None;
        for other in p.vias.iter().skip(i + 1) {
            let separation = distance(via.position, other.position);
            if other.net_id != via.net_id {
                crosses_via |= separation + EPS < edge + other.diameter / 2.;
            } else {
                let web = separation - (via.drill + other.drill) / 2.;
                if closest_hole.is_none_or(|(min, _)| web < min) {
                    closest_hole = Some((web, &other.id));
                }
            }
        }
        if let Some((web, other)) = closest_hole
            && let Some((code, title)) = drill_rule(web, p.board.clearance)
        {
            out.push(issue(
                code,
                "error",
                title,
                format!(
                    "Entre les perçages de {} et {}, prévoyez au moins {} mm.",
                    via.id, other, p.board.clearance
                ),
                None,
            ));
        }
        if crosses_trace || crosses_pad || crosses_via {
            out.push(issue(
                "drc.via-clearance",
                "error",
                "Écartement de via insuffisant",
                format!("{} est trop proche d’un autre réseau.", via.id),
                None,
            ));
        }
        if !p
            .traces
            .iter()
            .any(|t| t.net_id == via.net_id && pcb::trace_touches_via(t, via))
        {
            out.push(issue(
                "drc.via-isolated",
                "warning",
                "Via isolé",
                format!("{} n’est relié à aucune piste.", via.id),
                None,
            ));
            if let Some(ref mut markers) = markers {
                markers.push(OpenCopper {
                    id: via.id.clone(),
                    via: true,
                    net_id: via.net_id.clone(),
                    position: via.position,
                    layer: None,
                });
            }
        }
    }
    out
}

pub fn shorted_sources(p: &ProjectSnapshot) -> BTreeSet<String> {
    p.components
        .iter()
        .filter_map(|c| {
            let d = definition(p, &c.definition_id).ok()?;
            if d.kind == "mcu" && d.electrical_model == "testbench" {
                let rail =
                    |pin: &PinDefinition| net_for(p, &c.id, &pin.id).map(|net| net.id.as_str());
                let returns: BTreeSet<_> = d
                    .pins
                    .iter()
                    .filter(|pin| pin.name == "GND")
                    .filter_map(rail)
                    .collect();
                return d
                    .pins
                    .iter()
                    .filter(|pin| matches!(pin.name.as_str(), "3V3" | "5V"))
                    .filter_map(rail)
                    .any(|net| returns.contains(net))
                    .then(|| c.id.clone());
            }
            if !matches!(d.kind.as_str(), "source" | "source_ac" | "battery")
                || d.pins.len() != 2
                || c.values.get("voltage").is_some_and(|v| v.abs() < 1e-12)
            {
                return None;
            }
            let a = net_for(p, &c.id, &d.pins[0].id)?;
            let b = net_for(p, &c.id, &d.pins[1].id)?;
            (a.id == b.id).then(|| c.id.clone())
        })
        .collect()
}

fn required_pin(d: &ComponentDefinition, pin: &PinDefinition) -> bool {
    if d.electrical_model == "geometry"
        || matches!(d.kind.as_str(), "mcu" | "connector")
        || crate::devices::optional_pins(&d.kind).contains(&pin.id.as_str())
    {
        return false;
    }
    if let Some(pins) = crate::devices::pins(&d.kind) {
        pins.contains(&pin.id.as_str())
    } else {
        matches!(pin.id.as_str(), "1" | "2") || (d.kind == "mosfet" && pin.id == "3")
    }
}

pub fn net_is_routed(p: &ProjectSnapshot, n: &Net) -> bool {
    pcb::CopperGraph::new(p, n).connected(n)
}
pub fn distance(a: Point, b: Point) -> f64 {
    ((a.x - b.x).powi(2) + (a.y - b.y).powi(2)).sqrt()
}
pub fn point_segment_distance(p: Point, a: Point, b: Point) -> f64 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let l = dx * dx + dy * dy;
    if l < 1e-15 {
        return distance(p, a);
    }
    let t = (((p.x - a.x) * dx + (p.y - a.y) * dy) / l).clamp(0., 1.);
    distance(
        p,
        Point {
            x: a.x + t * dx,
            y: a.y + t * dy,
        },
    )
}
pub fn segment_distance(a: Point, b: Point, c: Point, d: Point) -> f64 {
    fn cross(a: Point, b: Point, c: Point) -> f64 {
        (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    }
    if cross(a, b, c) * cross(a, b, d) < 0. && cross(c, d, a) * cross(c, d, b) < 0. {
        return 0.;
    }
    point_segment_distance(a, c, d)
        .min(point_segment_distance(b, c, d))
        .min(point_segment_distance(c, a, b))
        .min(point_segment_distance(d, a, b))
}
