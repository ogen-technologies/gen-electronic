//! Logical connections for the editor and SVG. These paths do not alter the
//! netlist, symbol positions, copper or project format.
use super::{definition, point};
use crate::{
    pcb::{Bounds, EPS, Shape, rotate, translate},
    *,
};
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
struct Port<'a> {
    pin: &'a PinRef,
    at: Point,
    exit: Point,
    dir: Point,
}
impl Port<'_> {
    fn label(self, half: f64) -> Point {
        translate(
            self.exit,
            point(self.dir.x * (half + 0.65), self.dir.y * 1.65),
        )
    }
}

fn port<'a>(
    p: &ProjectSnapshot,
    models: &BTreeMap<&str, SymbolDefinition>,
    parts: &BTreeMap<&str, &str>,
    pin: &'a PinRef,
) -> Option<Port<'a>> {
    let s = p.schematic.get(&pin.component_id)?;
    let model = models.get(parts.get(pin.component_id.as_str())?)?;
    let spec = model.pins.iter().find(|f| f.id == pin.pin_id)?;
    let at = translate(s.position, rotate(spec.position, s.rotation));
    let v = rotate(point(-1., 0.), s.rotation - spec.orientation);
    let dir = if v.x.abs() >= v.y.abs() {
        point(v.x.signum(), 0.)
    } else {
        point(0., v.y.signum())
    };
    let exit = translate(at, point(dir.x * 2.15, dir.y * 2.15));
    Some(Port { pin, at, exit, dir })
}

fn distance(a: Point, b: Point) -> f64 {
    (a.x - b.x).abs() + (a.y - b.y).abs()
}

fn label_box(center: Point, half: f64) -> Bounds {
    Bounds {
        min: point(center.x - half, center.y - 1.08),
        max: point(center.x + half, center.y + 1.08),
    }
}

fn simplify(points: &[Point]) -> Option<Vec<Point>> {
    let mut path: Vec<Point> = Vec::with_capacity(points.len());
    for &p in points {
        if path.last().is_some_and(|q| distance(*q, p) < EPS) {
            continue;
        }
        if path.len() >= 2 {
            let b = path[path.len() - 1];
            let a = path[path.len() - 2];
            if (a.x - p.x).abs() < EPS && (a.x - b.x).abs() < EPS
                || (a.y - p.y).abs() < EPS && (a.y - b.y).abs() < EPS
            {
                // Reject a bend that doubles back through the pin or the wire.
                if distance(a, p) + EPS < distance(a, b) + distance(b, p) {
                    return None;
                }
                path.pop();
            }
        }
        path.push(p);
    }
    (path.len() >= 2).then_some(path)
}

#[derive(Default)]
struct Sheet {
    bodies: Vec<Bounds>,
    lines: Vec<Bounds>,
    labels: Vec<Bounds>,
}

impl Sheet {
    fn connect(&self, a: Port, b: Port) -> Option<Vec<Point>> {
        let (u, v) = (a.exit, b.exit);
        let mut options = vec![vec![point(u.x, v.y)], vec![point(v.x, u.y)]];
        for x in [(u.x + v.x) / 2., u.x.min(v.x) - 2.54, u.x.max(v.x) + 2.54] {
            options.push(vec![point(x, u.y), point(x, v.y)]);
        }
        for y in [
            (u.y + v.y) / 2.,
            u.y.min(v.y) - 2.54,
            u.y.max(v.y) + 2.54,
            u.y.min(v.y) - 10.16,
            u.y.max(v.y) + 10.16,
        ] {
            options.push(vec![point(u.x, y), point(v.x, y)]);
        }
        let mut best = None;
        let mut score = f64::INFINITY;
        'candidate: for elbows in options {
            let raw = [&[a.at, u][..], &elbows, &[v, b.at][..]].concat();
            let Some(path) = simplify(&raw) else { continue };
            let mut cost = path.len() as f64 * 2.;
            for pair in path.windows(2) {
                let line = Bounds::segment(pair[0], pair[1], 0.);
                cost += distance(pair[0], pair[1]);
                if cost >= score
                    || self.bodies.iter().any(|b| b.overlaps(line, 0.))
                    || self.labels.iter().any(|b| b.overlaps(line, 0.55))
                {
                    continue 'candidate;
                }
                for other in &self.lines {
                    if !line.overlaps(*other, 0.86) {
                        continue;
                    }
                    // Only an unambiguous interior crossing is acceptable.
                    if !line.overlaps(*other, -1.) {
                        continue 'candidate;
                    }
                    cost += 16.;
                }
            }
            if cost < score {
                score = cost;
                best = Some(path);
            }
        }
        best
    }
    // Reserve all labels of a bus before attempting local point-to-point links.
    fn stub(&mut self, net: &Net, port: Port, half: f64) -> SchematicWire {
        let Port { at, exit, pin, .. } = port;
        let label = port.label(half);
        self.labels.push(label_box(label, half));
        self.lines.push(Bounds::segment(at, exit, 0.));
        SchematicWire {
            net_id: net.id.clone(),
            from: pin.clone(),
            to: None,
            points: vec![at, exit],
            label: Some(label),
        }
    }
    fn name(&mut self, links: &mut [SchematicWire], half: f64) {
        let mut best = None;
        let mut cost = f64::INFINITY;
        for (i, w) in links.iter().enumerate() {
            for pair in w.points.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                let mid = point((a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
                let horizontal = (a.y - b.y).abs() < EPS;
                for side in [-1., 1.] {
                    let at = translate(
                        mid,
                        if horizontal {
                            point(0., side * 1.72)
                        } else {
                            point(side * (half + 0.9), 0.)
                        },
                    );
                    let area = label_box(at, half);
                    if self
                        .bodies
                        .iter()
                        .chain(&self.labels)
                        .chain(&self.lines)
                        .any(|b| b.overlaps(area, 0.26))
                    {
                        continue;
                    }
                    let score = if horizontal { -distance(a, b) } else { 2. }
                        - (if side < 0. { 0.5 } else { 0. });
                    if score < cost {
                        cost = score;
                        best = Some((i, at, area))
                    }
                }
            }
        }
        if let Some((i, at, area)) = best {
            self.labels.push(area);
            links[i].label = Some(at);
        }
    }
    fn tree(&self, net: &Net, pins: &[Port]) -> Option<Vec<SchematicWire>> {
        let mut links = vec![];
        let mut group = vec![pins[0]];
        let mut remaining = pins[1..].to_vec();
        while !remaining.is_empty() {
            let (mut closest, mut index) = (group[0], 0);
            let mut cost = f64::INFINITY;
            for a in &group {
                for (i, b) in remaining.iter().enumerate() {
                    let length = distance(a.at, b.at);
                    if length < cost {
                        closest = *a;
                        index = i;
                        cost = length
                    }
                }
            }
            if cost > 90. {
                return None;
            }
            let b = remaining.remove(index);
            let path = self.connect(closest, b)?;
            links.push(SchematicWire {
                net_id: net.id.clone(),
                from: closest.pin.clone(),
                to: Some(b.pin.clone()),
                points: path,
                label: None,
            });
            group.push(b);
        }
        Some(links)
    }
}

pub fn wires(p: &ProjectSnapshot) -> Vec<SchematicWire> {
    let models: BTreeMap<_, _> = p
        .definitions
        .iter()
        .map(|d| (d.id.as_str(), definition(d)))
        .collect();
    let parts: BTreeMap<_, _> = p
        .components
        .iter()
        .map(|c| (c.id.as_str(), c.definition_id.as_str()))
        .collect();
    let mut sheet = Sheet::default();
    for (&id, def) in &parts {
        if let (Some(s), Some(model)) = (p.schematic.get(id), models.get(def)) {
            let rect = Shape::rect(s.position, model.width, model.height, s.rotation).bounds();
            sheet.bodies.push(rect);
            let reference = translate(
                s.position,
                rotate(point(0., -model.height / 2. - 2.), s.rotation),
            );
            sheet
                .bodies
                .push(Shape::rect(reference, 8., 2.8, s.rotation).bounds());
        }
    }
    let mut paths = Vec::new();
    let mut local = vec![];
    // Bound the search cost on imported sheets with thousands of endpoints.
    let dense = p.components.len() > 160 || p.nets.len() > 256;
    for net in &p.nets {
        let pins: Vec<_> = net
            .nodes
            .iter()
            .filter_map(|pin| port(p, &models, &parts, pin))
            .collect();
        let half = net.name.chars().count() as f64 * 0.62;
        if dense || !(2..=4).contains(&pins.len()) {
            paths.extend(pins.into_iter().map(|a| sheet.stub(net, a, half)));
        } else {
            local.push((net, pins, half));
        }
    }
    local.sort_by(|(_, a, _), (_, b, _)| {
        distance(a[0].at, a[1].at).total_cmp(&distance(b[0].at, b[1].at))
    });
    // Reserve room for the name of every pending signal, even when a short
    // connection will ultimately replace its two individual labels.
    for (_, pins, half) in local.iter().rev() {
        for port in pins {
            let mut slot = label_box(port.label(*half), *half);
            slot.include(Bounds::segment(port.at, port.exit, 0.3));
            sheet.bodies.push(slot);
        }
    }
    for (net, pins, half) in local {
        sheet.bodies.truncate(sheet.bodies.len() - pins.len());
        if let Some(mut links) = sheet.tree(net, &pins) {
            let start = sheet.lines.len();
            for w in &links {
                sheet
                    .lines
                    .extend(w.points.windows(2).map(|p| Bounds::segment(p[0], p[1], 0.)));
            }
            sheet.name(&mut links, half);
            if links.iter().any(|w| w.label.is_some()) {
                paths.extend(links);
                continue;
            }
            sheet.lines.truncate(start);
        }
        paths.extend(pins.into_iter().map(|a| sheet.stub(net, a, half)));
    }
    paths
}

pub fn drawing_bounds(p: &ProjectSnapshot, wires: &[SchematicWire]) -> Bounds {
    let mut bounds = Bounds {
        min: point(f64::INFINITY, f64::INFINITY),
        max: point(f64::NEG_INFINITY, f64::NEG_INFINITY),
    };
    let names: BTreeMap<_, _> = p
        .nets
        .iter()
        .map(|n| (&n.id, n.name.chars().count() as f64 * 0.62))
        .collect();
    for wire in wires {
        for &at in &wire.points {
            bounds.include(Bounds::segment(at, at, 0.));
        }
        if let Some(label) = wire.label {
            bounds.include(label_box(label, names[&wire.net_id]));
        }
    }
    for c in &p.components {
        let Some(s) = p.schematic.get(&c.id) else {
            continue;
        };
        let Ok(d) = catalog::definition(p, &c.definition_id) else {
            continue;
        };
        let model = definition(d);
        bounds.include(
            Shape::rect(
                s.position,
                model.width.max(c.reference.chars().count() as f64 * 1.5),
                model.height + 8.,
                s.rotation,
            )
            .bounds(),
        );
    }
    if !bounds.min.x.is_finite() {
        return Bounds {
            min: point(0., 0.),
            max: point(120., 90.),
        };
    }
    bounds
}
