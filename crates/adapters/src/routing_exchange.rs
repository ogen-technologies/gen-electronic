//! Import only copper from an unchanged two-layer KiCad board.
//! Footprints, pad geometry, nets and mechanical outline are checked before proposing changes.
use crate::sexpr::{self, SExpr};
use gen_domain::{catalog::*, *};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::atomic::{AtomicBool, Ordering},
};
fn required<'a>(node: &'a SExpr, key: &str) -> DomainResult<&'a SExpr> {
    node.child(key)
        .ok_or_else(|| format!("Champ KiCad requis : {key}"))
}
fn at(node: &SExpr, key: &str) -> DomainResult<Point> {
    let p = required(node, key)?;
    Ok(Point {
        x: p.number(1)?,
        y: p.number(2)?,
    })
}
fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.01
}
fn position(a: Point, b: Point) -> bool {
    near(a.x, b.x) && near(a.y, b.y)
}
fn angle(a: f64, b: f64) -> bool {
    ((a - b + 180.).rem_euclid(360.) - 180.).abs() < 0.01
}
// A local antenna exclusion conveys no new copper or editable geometry. Only
// the exact rule of the frozen footprint may be skipped during copper import.
fn antenna_rule(z: &SExpr, d: &ComponentDefinition, c: &ComponentInstance) -> DomainResult<bool> {
    let Some(corners) = crate::manufacturing::antenna_corners(d, Some(c)) else {
        return Ok(false);
    };
    if z.child("net").is_some_and(|n| n.field(1).ok() != Some("0"))
        || z.child("net_name")
            .is_some_and(|n| n.field(1).ok() != Some(""))
        || z.child("filled_polygon").is_some()
        || z.child("filled_segments").is_some()
        || z.children("polygon").count() != 1
        || z.children("keepout").count() != 1
    {
        return Ok(false);
    }
    let rule = required(z, "keepout")?;
    for kind in ["tracks", "vias", "pads", "copperpour"] {
        if required(rule, kind)?.field(1)? != "not_allowed" {
            return Ok(false);
        }
    }
    let layers = required(z, "layers")?
        .items()
        .iter()
        .skip(1)
        .filter_map(SExpr::text)
        .collect::<BTreeSet<_>>();
    if layers != BTreeSet::from(["F.Cu", "B.Cu"]) && layers != BTreeSet::from(["*.Cu"]) {
        return Ok(false);
    }
    let points = required(required(z, "polygon")?, "pts")?;
    let mut actual = vec![];
    for pt in &points.items()[1..] {
        if pt.head() != Some("xy") || actual.len() == 5 {
            return Ok(false);
        }
        actual.push(Point {
            x: pt.number(1)?,
            y: pt.number(2)?,
        });
    }
    if actual.len() == 5 && position(actual[0], actual[4]) {
        actual.pop();
    }
    Ok(actual.len() == 4
        && (0..4).any(|start| {
            [1, 3].iter().any(|step| {
                actual
                    .iter()
                    .enumerate()
                    .all(|(i, &pt)| position(pt, corners[(start + i * step) % 4]))
            })
        }))
}
fn pad_angle(pad: &SExpr, g: &PadGeometry, rotation: f64) -> DomainResult<bool> {
    let at = required(pad, "at")?;
    let actual = match at.items().len() {
        3 => 0.,
        4 => at.number(3)?,
        _ => return Ok(false),
    };
    let square = (g.width - g.height).abs() < 1e-6;
    // KiCad stores the angle of the land in board coordinates. A half turn
    // preserves any supported pad, a quarter turn only a square rectangle.
    Ok(g.shape == "circle"
        || (g.shape == "oval" && square)
        || angle(actual, rotation)
        || angle(actual, rotation + 180.)
        || (square && (angle(actual, rotation + 90.) || angle(actual, rotation - 90.))))
}
pub fn proposal(p: &ProjectSnapshot, source: &str) -> DomainResult<AssistantAnswer> {
    proposal_cancellable(p, source, &AtomicBool::new(false))
}
pub fn proposal_cancellable(
    p: &ProjectSnapshot,
    source: &str,
    cancel: &AtomicBool,
) -> DomainResult<AssistantAnswer> {
    let check_cancel = || {
        if cancel.load(Ordering::Relaxed) {
            Err("Import du routage annulé.".to_string())
        } else {
            Ok(())
        }
    };
    check_cancel()?;
    let root = sexpr::parse(source)?;
    if root.head() != Some("kicad_pcb") {
        return Err("Un fichier .kicad_pcb est attendu.".into());
    }
    for kind in ["zone", "arc"] {
        if root.child(kind).is_some() {
            return Err(format!(
                "Le routage contient des éléments {kind} non importables. Convertissez les arcs en segments et retirez les zones avant cet échange."
            ));
        }
    }
    for n in root.items().iter().skip(1) {
        if n.head().is_some_and(|h| h.starts_with("gr_"))
            && n.child("layer")
                .and_then(|l| l.field(1).ok())
                .is_some_and(|name| name.ends_with(".Cu"))
        {
            return Err(
                "Les graphismes de cuivre ne peuvent pas être importés comme pistes.".into(),
            );
        }
    }
    let layers = required(&root, "layers")?;
    for layer in layers.items().iter().skip(1) {
        let name = layer.field(1)?;
        if name.ends_with(".Cu") && !["F.Cu", "B.Cu"].contains(&name) {
            return Err("Seules les cartes deux couches peuvent être échangées.".into());
        }
    }
    let edges: Vec<_> = root
        .items()
        .iter()
        .filter(|n| n.child("layer").and_then(|l| l.field(1).ok()) == Some("Edge.Cuts"))
        .collect();
    if edges.len() != 1
        || edges[0].head() != Some("gr_rect")
        || !position(at(edges[0], "start")?, Point { x: 0., y: 0. })
        || !position(
            at(edges[0], "end")?,
            Point {
                x: p.board.width,
                y: p.board.height,
            },
        )
    {
        return Err(
            "Le contour a changé. Cet échange importe le cuivre d’une implantation conservée."
                .into(),
        );
    }
    let thickness = required(required(&root, "general")?, "thickness")?.number(1)?;
    if !near(thickness, p.board.thickness) {
        return Err("L’épaisseur de la carte a changé.".into());
    }
    let mut nets = BTreeMap::new();
    for net in root.children("net") {
        let code = net.field(1)?.to_owned();
        let name = net.field(2)?.to_owned();
        if nets.insert(code, name).is_some() {
            return Err("Identifiant de réseau KiCad dupliqué".into());
        }
    }
    // Accept old exports with bare labels and current root-sheet names.
    // Choose the naming convention for the entire file to avoid aliasing two
    // different nets such as SIG and /SIG during an import.
    let raw: BTreeSet<_> = nets.values().map(String::as_str).collect();
    let local = p
        .nets
        .iter()
        .all(|n| raw.contains(format!("/{}", n.name).as_str()));
    let file_name = |net: &Net| {
        if local {
            format!("/{}", net.name)
        } else {
            net.name.clone()
        }
    };
    let names: BTreeMap<_, _> = p
        .nets
        .iter()
        .map(|n| (file_name(n), n.id.as_str()))
        .collect();
    let pin_nets: BTreeMap<_, _> = p
        .nets
        .iter()
        .flat_map(|n| n.nodes.iter().map(move |r| (r.clone(), file_name(n))))
        .collect();
    let net_name = |n: &SExpr| -> DomainResult<String> {
        let value = n.field(1)?;
        if let Some(name) = nets.get(value) {
            if n.items().len() > 2 && n.field(2)? != name {
                return Err("Nom et numéro de réseau KiCad incohérents".into());
            }
            Ok(name.clone())
        } else if names.contains_key(value) {
            Ok(value.into())
        } else {
            Err(format!("Réseau KiCad absent ou inconnu : {value}"))
        }
    };
    let net_id = |node: &SExpr| -> DomainResult<String> {
        let name = net_name(required(node, "net")?)?;
        names
            .get(&name)
            .map(|id| (*id).to_string())
            .ok_or_else(|| format!("Le réseau {name} n’existe pas dans ce projet."))
    };
    let mut seen = BTreeSet::new();
    let mut holes = Vec::new();
    for footprint in root.children("footprint") {
        check_cancel()?;
        for graphic in footprint.items().iter().skip(1) {
            if graphic.head().is_some_and(|h| h.starts_with("fp_"))
                && graphic
                    .child("layer")
                    .and_then(|l| l.field(1).ok())
                    .is_some_and(|n| n.ends_with(".Cu"))
            {
                return Err("Un graphisme de cuivre d’empreinte ne peut pas être ignoré.".into());
            }
        }
        let reference = footprint
            .children("property")
            .find(|n| n.field(1).ok() == Some("Reference"))
            .map(|n| n.field(2))
            .or_else(|| {
                footprint
                    .children("fp_text")
                    .find(|n| n.field(1).ok() == Some("reference"))
                    .map(|n| n.field(2))
            })
            .transpose()?;
        let pads: Vec<_> = footprint.children("pad").collect();
        if pads.len() == 1 && pads[0].field(2)? == "np_thru_hole" {
            if footprint.child("zone").is_some() {
                return Err("Zone inattendue sur un trou de fixation.".into());
            }
            if !near(required(pads[0], "drill")?.number(1)?, 3.2)
                || required(pads[0], "drill")?.items().len() != 2
                || !position(at(pads[0], "at")?, Point { x: 0., y: 0. })
                || !position(at(pads[0], "size")?, Point { x: 3.2, y: 3.2 })
                || pads[0].field(3)? != "circle"
            {
                return Err("Un perçage de fixation a changé.".into());
            }
            holes.push(at(footprint, "at")?);
            continue;
        }
        let reference = reference.ok_or("Empreinte ajoutée ou sans référence reconnue.")?;
        let c = p
            .components
            .iter()
            .find(|c| c.reference == reference)
            .ok_or_else(|| format!("Empreinte ajoutée ou inconnue : {reference}"))?;
        if !seen.insert(reference.to_owned()) {
            return Err("Référence d’empreinte dupliquée".into());
        }
        if required(footprint, "layer")?.field(1)? != "F.Cu" {
            return Err(format!("{reference} a changé de face."));
        }
        let location = required(footprint, "at")?;
        let rotation = if location.items().len() > 3 {
            location.number(3)?
        } else {
            0.
        };
        if !position(at(footprint, "at")?, c.position) || !angle(-rotation, c.rotation) {
            return Err(format!(
                "{reference} a été déplacé ou tourné. Réimportez uniquement un routage sur l’implantation d’origine."
            ));
        }
        let d = definition(p, &c.definition_id)?;
        if let Some(zone) = footprint.child("zone") {
            if footprint.children("zone").count() != 1 || !antenna_rule(zone, d, c)? {
                return Err(format!("Zone locale inconnue ou modifiée sur {reference}."));
            }
        }
        let mut pins = BTreeSet::new();
        for pad in footprint.children("pad") {
            check_cancel()?;
            let id = pad.field(1)?;
            let pin = d
                .pins
                .iter()
                .find(|pin| pin.id == id)
                .ok_or_else(|| format!("Pastille inconnue {reference}.{id}"))?;
            if !pins.insert(id.to_owned())
                || !position(at(pad, "at")?, Point { x: pin.x, y: pin.y })
            {
                return Err(format!("La géométrie de {reference}.{id} a changé."));
            }
            let g = gen_domain::catalog::pad_geometry(d, pin);
            if !pad_angle(pad, &g, rotation)? {
                return Err(format!(
                    "L’orientation de la pastille {reference}.{id} a changé."
                ));
            }
            let smd = g.drill.is_none();
            if pad.field(2)? != if smd { "smd" } else { "thru_hole" } || pad.field(3)? != g.shape {
                return Err(format!("Le type de pastille {reference}.{id} a changé."));
            }
            let layers = required(pad, "layers")?;
            let copper: BTreeSet<_> = layers
                .items()
                .iter()
                .skip(1)
                .filter_map(|n| n.text())
                .filter(|name| name.ends_with(".Cu"))
                .collect();
            let expected_layers = if smd {
                BTreeSet::from(["F.Cu"])
            } else {
                BTreeSet::from(["*.Cu"])
            };
            if copper != expected_layers
                || pad.child("primitives").is_some()
                || pad
                    .child("remove_unused_layers")
                    .is_some_and(|n| n.field(1).ok() != Some("no"))
                || pad.child("options").is_some()
            {
                return Err(format!(
                    "Les couches ou la forme de {reference}.{id} ont changé."
                ));
            }
            let size = at(pad, "size")?;
            if !near(size.x, g.width)
                || !near(size.y, g.height)
                || (smd && pad.child("drill").is_some())
                || (!smd
                    && (!near(required(pad, "drill")?.number(1)?, g.drill.unwrap())
                        || required(pad, "drill")?.items().len() != 2))
            {
                return Err(format!(
                    "Les dimensions de pastille {reference}.{id} ont changé."
                ));
            }
            let expected = pin_nets
                .get(&PinRef {
                    component_id: c.id.clone(),
                    pin_id: id.into(),
                })
                .map(String::as_str)
                .unwrap_or_default();
            let imported = if let Some(net) = pad.child("net") {
                net_name(net)?
            } else {
                String::new()
            };
            let isolated = expected.is_empty()
                && !names.contains_key(&imported)
                && imported == crate::manufacturing::isolated_pad_name(reference, pin);
            if expected != imported && !isolated {
                return Err(format!(
                    "La connexion de {reference}.{id} a changé ({expected} → {imported})."
                ));
            }
        }
        if pins.len() != d.pins.len() {
            return Err(format!("Des pastilles de {reference} sont absentes."));
        }
    }
    if seen.len() != p.components.len()
        || holes.len() != 4
        || mounting_holes(&p.board)
            .iter()
            .any(|h| !holes.iter().any(|p| position(*p, *h)))
    {
        return Err(
            "Les composants ou perçages de fixation ne correspondent pas au projet.".into(),
        );
    }
    let mut traces = vec![];
    let mut vias = vec![];
    for node in root.children("segment") {
        check_cancel()?;
        if traces.len() >= 20000 {
            return Err("Trop de segments KiCad".into());
        }
        let (a, b) = (at(node, "start")?, at(node, "end")?);
        if checks::distance(a, b) < pcb::EPS {
            return Err("Le routage KiCad contient un segment de longueur nulle.".into());
        }
        traces.push(Trace {
            id: format!("kicad-trace-{}", traces.len() + 1),
            net_id: net_id(node)?,
            layer: required(node, "layer")?.field(1)?.into(),
            width: required(node, "width")?.number(1)?,
            points: vec![a, b],
        });
    }
    for node in root.children("via") {
        check_cancel()?;
        if vias.len() >= 10000 {
            return Err("Trop de vias KiCad".into());
        }
        let layers = required(node, "layers")?;
        if layers.items().len() != 3
            || layers.field(1)? != "F.Cu"
            || layers.field(2)? != "B.Cu"
            || node
                .child("type")
                .is_some_and(|n| n.field(1).ok() != Some("through"))
            || node
                .items()
                .iter()
                .any(|n| matches!(n.text(), Some("blind" | "micro")))
        {
            return Err("Seuls les vias traversants F.Cu/B.Cu sont importables.".into());
        }
        vias.push(Via {
            id: format!("kicad-via-{}", vias.len() + 1),
            net_id: net_id(node)?,
            position: at(node, "at")?,
            diameter: required(node, "size")?.number(1)?,
            drill: required(node, "drill")?.number(1)?,
        });
    }
    Ok(AssistantAnswer {
        summary: format!(
            "Importer le routage KiCad : {} segments et {} vias.\nImplantation, connexions, géométrie des pastilles, contour et perçages vérifiés. Le cuivre actuel sera remplacé après application explicite. Les modèles et le firmware restent ceux du projet.",
            traces.len(),
            vias.len()
        ),
        commands: vec![ProjectCommand::ReplaceRouting { traces, vias }],
    })
}
