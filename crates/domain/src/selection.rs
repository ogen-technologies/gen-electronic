//! Group operations remain one atomic revision-checked command.
use crate::{commands::fresh_id, *};
use std::collections::{BTreeMap, BTreeSet};
fn selected<'a>(p: &ProjectSnapshot, ids: &'a [String]) -> DomainResult<BTreeSet<&'a String>> {
    let selected: BTreeSet<_> = ids.iter().collect();
    if selected.is_empty()
        || selected.len() != ids.len()
        || ids.len() > 2000
        || ids
            .iter()
            .any(|id| !p.components.iter().any(|c| c.id == *id))
    {
        return Err("Sélection vide, dupliquée ou invalide".into());
    }
    Ok(selected)
}
fn delta(dx: f64, dy: f64) -> DomainResult<()> {
    if !dx.is_finite() || !dy.is_finite() || dx.abs() > 2000. || dy.abs() > 2000. {
        Err("Déplacement de groupe hors limites".into())
    } else {
        Ok(())
    }
}
pub fn translate(
    p: &mut ProjectSnapshot,
    ids: &[String],
    dx: f64,
    dy: f64,
    schematic: bool,
) -> DomainResult<()> {
    let ids = selected(p, ids)?;
    delta(dx, dy)?;
    if schematic {
        for id in &ids {
            let s = p.schematic.get_mut(*id).ok_or("Symbole absent")?;
            s.position.x += dx;
            s.position.y += dy;
        }
    } else {
        if dx != 0. || dy != 0. {
            crate::pcb::detach(p, |node| ids.contains(&node.component_id), false);
        }
        for c in &mut p.components {
            if ids.contains(&c.id) {
                c.position.x += dx;
                c.position.y += dy;
            }
        }
    }
    Ok(())
}
pub fn rotate(p: &mut ProjectSnapshot, ids: &[String], schematic: bool) -> DomainResult<()> {
    let ids = selected(p, ids)?;
    if !schematic {
        crate::pcb::detach(p, |node| ids.contains(&node.component_id), false);
    }
    let points: Vec<_> = p
        .components
        .iter()
        .filter(|c| ids.contains(&c.id))
        .map(|c| {
            if schematic {
                p.schematic[&c.id].position
            } else {
                c.position
            }
        })
        .collect();
    let center = Point {
        x: points.iter().map(|p| p.x).sum::<f64>() / points.len() as f64,
        y: points.iter().map(|p| p.y).sum::<f64>() / points.len() as f64,
    };
    for id in &ids {
        if schematic {
            let s = p.schematic.get_mut(*id).ok_or("Symbole absent")?;
            s.position = Point {
                x: center.x - (s.position.y - center.y),
                y: center.y + (s.position.x - center.x),
            };
            s.rotation = (s.rotation + 90.) % 360.;
        } else {
            let c = p.components.iter_mut().find(|c| &c.id == *id).unwrap();
            c.position = Point {
                x: center.x - (c.position.y - center.y),
                y: center.y + (c.position.x - center.x),
            };
            c.rotation = (c.rotation + 90.) % 360.;
        }
    }
    Ok(())
}
pub fn delete(p: &mut ProjectSnapshot, ids: &[String]) -> DomainResult<()> {
    let ids = selected(p, ids)?;
    crate::pcb::detach(p, |node| ids.contains(&node.component_id), true);
    p.components.retain(|c| !ids.contains(&c.id));
    p.schematic.retain(|id, _| !ids.contains(id));
    p.thermal_links
        .retain(|l| !ids.contains(&l.from) && !ids.contains(&l.to));
    for net in &mut p.nets {
        net.nodes.retain(|r| !ids.contains(&r.component_id));
    }
    p.nets.retain(|n| n.nodes.len() > 1);
    Ok(())
}
pub fn duplicate(p: &mut ProjectSnapshot, ids: &[String], dx: f64, dy: f64) -> DomainResult<()> {
    let ids = selected(p, ids)?;
    delta(dx, dy)?;
    let originals: Vec<_> = p
        .components
        .iter()
        .filter(|c| ids.contains(&c.id))
        .cloned()
        .collect();
    let nets = p.nets.clone();
    let offset = crate::pcb::duplicate_offset(p, &originals, Point { x: dx, y: dy })?;
    let symbols = crate::symbols::duplicate_offset(p, &ids, Point { x: dx, y: dy })?;
    let thermal = p.thermal_links.clone();
    let mut mapping = BTreeMap::new();
    for original in originals {
        let mut clone = original.clone();
        clone.id = fresh_id("part-", p.components.iter().map(|c| c.id.clone()));
        let prefix: String = original
            .reference
            .chars()
            .take_while(|c| c.is_ascii_alphabetic())
            .collect();
        clone.reference = fresh_id(
            if prefix.is_empty() { "U" } else { &prefix },
            p.components.iter().map(|c| c.reference.clone()),
        );
        clone.position.x += offset.x;
        clone.position.y += offset.y;
        mapping.insert(original.id.clone(), clone.id.clone());
        let mut symbol = p.schematic[&original.id].clone();
        symbol.position = crate::pcb::translate(symbol.position, symbols);
        p.schematic.insert(clone.id.clone(), symbol);
        p.components.push(clone);
    }
    for net in nets {
        let nodes: Vec<_> = net
            .nodes
            .iter()
            .filter_map(|r| {
                mapping.get(&r.component_id).map(|id| PinRef {
                    component_id: id.clone(),
                    pin_id: r.pin_id.clone(),
                })
            })
            .collect();
        if ["GND", "0"].contains(&net.name.as_str()) {
            if let Some(existing) = p.nets.iter_mut().find(|n| n.id == net.id) {
                existing.nodes.extend(nodes);
            }
        } else if nodes.len() > 1 {
            p.nets.push(Net {
                id: fresh_id("net-", p.nets.iter().map(|n| n.id.clone())),
                name: fresh_id("N", p.nets.iter().map(|n| n.name.clone())),
                nodes,
            });
        }
    }
    for link in thermal {
        if let (Some(from), Some(to)) = (mapping.get(&link.from), mapping.get(&link.to)) {
            p.thermal_links.push(ThermalLink {
                id: fresh_id("thermal-", p.thermal_links.iter().map(|l| l.id.clone())),
                from: from.clone(),
                to: to.clone(),
                resistance: link.resistance,
            });
        }
    }
    Ok(())
}
