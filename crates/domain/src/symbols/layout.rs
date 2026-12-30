//! Symbol placement is independent of the manufactured board. Only a newly
//! generated document (or one newly inserted symbol) opts in to this spacing.
use super::{definition, point};
use crate::{
    catalog,
    pcb::{Bounds, Shape},
    *,
};

fn envelope(d: &ComponentDefinition, angle: f64, name_len: usize) -> Bounds {
    let model = definition(d);
    // Keep room for pin labels, the reference above, and outward connections.
    let margin = (name_len as f64 * 1.24 + 3.45).max(7.5);
    let vertical = if model.pins.iter().any(|p| p.orientation % 180. != 0.) {
        14.
    } else {
        6.
    };
    Shape::rect(
        point(0., 0.),
        model.width + margin * 2.,
        model.height + vertical,
        angle,
    )
    .bounds()
}

fn name_lengths(p: &ProjectSnapshot) -> std::collections::BTreeMap<&str, usize> {
    let mut names = std::collections::BTreeMap::new();
    for net in &p.nets {
        let length = net.name.chars().count();
        for node in &net.nodes {
            let slot = names.entry(node.component_id.as_str()).or_insert(0usize);
            *slot = (*slot).max(length);
        }
    }
    names
}

fn closest(bounds: Bounds, origin: Point, occupied: &[Bounds]) -> DomainResult<Point> {
    let mut xs = vec![origin.x, -bounds.min.x];
    let mut ys = vec![origin.y, -bounds.min.y];
    for b in occupied {
        xs.extend([b.min.x - bounds.max.x, b.max.x - bounds.min.x]);
        ys.extend([b.min.y - bounds.max.y, b.max.y - bounds.min.y]);
    }
    let order = |coords: &mut Vec<f64>, target: f64, min: f64, max: f64| {
        coords.retain(|v| *v >= min && *v <= max);
        coords.sort_by(|a, b| (a - target).abs().total_cmp(&(b - target).abs()));
        coords.dedup();
    };
    order(&mut xs, origin.x, -bounds.min.x, 2000. - bounds.max.x);
    order(&mut ys, origin.y, -bounds.min.y, 2000. - bounds.max.y);

    let mut best = None;
    let mut cost = f64::INFINITY;
    for x in xs {
        let dx = (x - origin.x).powi(2);
        if dx >= cost {
            break;
        }
        for &y in &ys {
            let distance = dx + (y - origin.y).powi(2);
            if distance >= cost {
                break;
            }
            let at = point(x, y);
            let area = bounds.at(at);
            if !occupied.iter().any(|b| area.overlaps(*b, 0.)) {
                best = Some(at);
                cost = distance;
                break;
            }
        }
    }
    best.ok_or_else(|| "Espace insuffisant pour le symbole sur le schéma.".into())
}

fn occupied(p: &ProjectSnapshot) -> DomainResult<Vec<Bounds>> {
    let mut occupied = Vec::with_capacity(p.components.len());
    let names = name_lengths(p);
    for c in &p.components {
        let s = &p.schematic[&c.id];
        occupied.push(
            envelope(
                catalog::definition(p, &c.definition_id)?,
                s.rotation,
                names.get(c.id.as_str()).copied().unwrap_or_default(),
            )
            .at(s.position),
        );
    }
    Ok(occupied)
}

pub fn free_position(
    p: &ProjectSnapshot,
    d: &ComponentDefinition,
    preferred: Point,
) -> DomainResult<Point> {
    closest(envelope(d, 0., 0), preferred, &occupied(p)?)
}

pub fn duplicate_offset(
    p: &ProjectSnapshot,
    ids: &std::collections::BTreeSet<&String>,
    preferred: Point,
) -> DomainResult<Point> {
    let occupied = occupied(p)?;
    let group = p
        .components
        .iter()
        .zip(&occupied)
        .filter(|(c, _)| ids.contains(&c.id))
        .map(|(_, b)| *b)
        .reduce(|mut area, b| {
            area.include(b);
            area
        })
        .ok_or("Sélection vide")?;
    closest(group, preferred, &occupied)
}

pub fn arrange_new(p: &mut ProjectSnapshot) -> DomainResult<()> {
    let mut symbols = Vec::with_capacity(p.components.len());
    let names = name_lengths(p);
    // Templates use a 120 x 90 reference board. Retain the flow of their
    // functional blocks even for a smaller or a larger physical board.
    for c in &p.components {
        let s = &p.schematic[&c.id];
        let b = envelope(
            catalog::definition(p, &c.definition_id)?,
            s.rotation,
            names.get(c.id.as_str()).copied().unwrap_or_default(),
        );
        let at = point(
            (s.position.x * 196. / p.board.width).round(),
            (s.position.y * 114. / p.board.height).round(),
        );
        symbols.push((&c.id, b, at));
    }
    let original: Vec<_> = symbols
        .iter()
        .map(|(id, b, _)| b.at(p.schematic[*id].position))
        .collect();
    if original.iter().enumerate().all(|(i, b)| {
        b.min.x >= 0. && b.min.y >= 0. && !original[..i].iter().any(|other| b.overlaps(*other, 0.))
    }) {
        return Ok(());
    }
    symbols.sort_by(|(_, a, i), (_, b, j)| {
        (b.max.x * b.max.y)
            .total_cmp(&(a.max.x * a.max.y))
            .then(i.y.total_cmp(&j.y))
            .then(i.x.total_cmp(&j.x))
    });
    let mut occupied = Vec::new();
    for (id, b, at) in symbols {
        let position = closest(b, at, &occupied)?;
        p.schematic.get_mut(id).ok_or("Symbole manquant")?.position = position;
        occupied.push(b.at(position));
    }
    Ok(())
}
