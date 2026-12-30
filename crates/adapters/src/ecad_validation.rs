//! Compare the netlist produced by the real KiCad reader to the authoritative document.
use crate::sexpr::{self, SExpr};
use gen_domain::{catalog::definition, *};
use std::collections::{BTreeMap, BTreeSet};

fn field<'a>(node: &'a SExpr, key: &str) -> DomainResult<&'a str> {
    node.child(key)
        .ok_or_else(|| format!("Champ absent de la netlist KiCad : {key}"))?
        .field(1)
}

pub fn verify_connections(p: &ProjectSnapshot, source: &str) -> DomainResult<()> {
    let root = sexpr::parse(source)?;
    if root.head() != Some("export") {
        return Err("Netlist KiCad attendue".into());
    }
    let components = root
        .child("components")
        .ok_or("Composants absents de la netlist KiCad")?;
    let mut seen = BTreeSet::new();
    let references: BTreeMap<_, _> = p
        .components
        .iter()
        .map(|c| (c.reference.as_str(), c))
        .collect();
    for component in components.children("comp") {
        let reference = field(component, "ref")?;
        let c = references
            .get(reference)
            .ok_or_else(|| format!("Composant KiCad inattendu : {reference}"))?;
        if !seen.insert(reference)
            || field(component, "footprint")? != format!("GenElectronic:{}", c.definition_id)
        {
            return Err(format!(
                "Référence dupliquée ou association d’empreinte perdue : {reference}"
            ));
        }
    }
    if seen.len() != references.len() {
        return Err("Des composants sont absents du schéma lu par KiCad.".into());
    }
    let expected: BTreeMap<_, _> = p
        .nets
        .iter()
        .flat_map(|net| {
            net.nodes.iter().map(move |node| {
                let c = p
                    .components
                    .iter()
                    .find(|c| c.id == node.component_id)
                    .unwrap();
                (
                    (c.reference.as_str(), node.pin_id.as_str()),
                    net.name.as_str(),
                )
            })
        })
        .collect();
    let nets = root
        .child("nets")
        .ok_or("Réseaux absents de la netlist KiCad")?;
    let mut pins = BTreeSet::new();
    let mut matched = BTreeSet::new();
    let mut net_names = BTreeSet::new();
    for net in nets.children("net") {
        let name = field(net, "name")?;
        let nodes: Vec<_> = net.children("node").collect();
        let mut expected_net = None;
        for node in &nodes {
            let reference = field(node, "ref")?;
            let pin = field(node, "pin")?;
            let c = references
                .get(reference)
                .ok_or("Référence inconnue dans un réseau KiCad")?;
            if !definition(p, &c.definition_id)?
                .pins
                .iter()
                .any(|p| p.id == pin)
                || !pins.insert((reference, pin))
            {
                return Err(format!(
                    "Broche inconnue ou dupliquée dans la netlist : {reference}.{pin}"
                ));
            }
            if let Some(expected_name) = expected.get(&(reference, pin)) {
                if *expected_name != name && name.strip_prefix('/') != Some(*expected_name) {
                    return Err(format!(
                        "Connexion perdue ou renommée : {reference}.{pin}, {expected_name} → {name}"
                    ));
                }
                matched.insert((reference, pin));
                if expected_net.is_some_and(|net| net != *expected_name) {
                    return Err("Fusion de réseaux dans le schéma KiCad".into());
                }
                expected_net = Some(*expected_name);
            } else if nodes.len() != 1 {
                return Err(format!("Connexion supplémentaire sur {reference}.{pin}"));
            }
        }
        if let Some(name) = expected_net {
            if !net_names.insert(name) {
                return Err(format!("Le réseau {name} a été fragmenté"));
            }
        }
    }
    if matched.len() != expected.len() {
        return Err("Des broches connectées sont absentes de la netlist KiCad.".into());
    }
    Ok(())
}
