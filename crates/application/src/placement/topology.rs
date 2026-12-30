//! Constructive placement. Start with fixed footprints and grow the board
//! along short electrical paths, then refine with both endpoints in place.
mod channels;
use super::*;
use channels::{Channel, channels};
use std::collections::BTreeSet;

#[derive(Clone, Copy)]
struct Bypass {
    cap: usize,
    device: usize,
    nets: (usize, usize),
    length: f64,
    preferred: bool,
}

fn supply_pin(d: &ComponentDefinition, pin: &PinDefinition) -> bool {
    pin.role == "power" || voltage_port(d, &pin.id).is_some()
}

// Two different supply terminals must match both capacitor nets. In
// particular, the RESET pin of a 555 tied to VCC is not its supply pin.
// Prefer one bypass per device and rail pair before assigning spares.
fn bypasses(p: &ProjectSnapshot) -> Vec<Bypass> {
    if !p.definitions.iter().any(|d| d.kind == "capacitor") {
        return vec![];
    }
    let mut caps = BTreeSet::new();
    let mut inputs = BTreeSet::new();
    let mut pins = BTreeMap::new();
    for (i, part) in p.components.iter().enumerate() {
        let Ok(d) = definition(p, &part.definition_id) else {
            continue;
        };
        let cap = d.kind == "capacitor" && d.pins.len() == 2;
        if cap {
            caps.insert(i);
        }
        if d.pins
            .iter()
            .any(|pin| voltage_port(d, &pin.id) == Some(VoltagePort::Return))
        {
            inputs.insert(i);
        }
        for pin in d.pins.iter().filter(|pin| cap || supply_pin(d, pin)) {
            let at = pcb::pad(d, pin, part.position, part.rotation).center;
            pins.insert((part.id.as_str(), pin.id.as_str()), (i, at));
        }
    }
    let mut terminals = vec![vec![]; p.components.len()];
    for (n, net) in p.nets.iter().enumerate() {
        for node in &net.nodes {
            if let Some(&(i, at)) = pins.get(&(node.component_id.as_str(), node.pin_id.as_str())) {
                terminals[i].push((n, at));
            }
        }
    }
    let mut pairs = vec![];
    for &cap in &caps {
        let &[(a, from), (b, to)] = terminals[cap].as_slice() else {
            continue;
        };
        if a == b {
            continue;
        }
        // A bulk reservoir and local bypasses can share both rail names.
        // The size rule is a placement preference, not an electrical rating.
        let bulk = value(&p.components[cap], "capacitance", 0.) > 1e-6;
        for (device, pads) in terminals.iter().enumerate() {
            if pads.len() < 2 || caps.contains(&device) {
                continue;
            }
            let closest = |net, point| {
                pads.iter()
                    .filter(|&&(n, _)| n == net)
                    .map(|&(_, pos)| distance(pos, point))
                    .fold(f64::INFINITY, f64::min)
            };
            let length = closest(a, from) + closest(b, to);
            if length.is_finite() {
                pairs.push(Bypass {
                    cap,
                    device,
                    nets: (a, b),
                    length,
                    preferred: bulk == inputs.contains(&device),
                });
            }
        }
    }
    pairs.sort_by(|a, b| {
        b.preferred
            .cmp(&a.preferred)
            .then_with(|| a.length.total_cmp(&b.length))
    });
    let mut served = BTreeSet::new();
    let mut assignments = vec![];
    for &pair in &pairs {
        if caps.contains(&pair.cap) && served.insert((pair.device, pair.nets)) {
            caps.remove(&pair.cap);
            assignments.push(pair);
        }
    }
    assignments.extend(pairs.into_iter().filter(|pair| caps.remove(&pair.cap)));
    assignments
}

/// Tie-breaker in the same thousandths of a millimetre as routing_cost.
/// A short supply/return loop is worth preserving even on a large shared rail.
pub(crate) fn local_penalty(p: &ProjectSnapshot) -> usize {
    bypasses(p)
        .iter()
        .map(|pair| ((pair.length - 8.).max(0.) * 1250.).round() as usize)
        .sum()
}

#[derive(Clone, Copy)]
struct Tap {
    at: Point,
    body: Bounds,
}

struct Branch {
    pin: usize,
    weight: f64,
    taps: Vec<Tap>,
}

// Estimate the shortest octilinear path with a small preference for direct
// exits. This also distinguishes a tap aligned on a pad from one on its body.
fn estimate(a: Point, b: Point) -> f64 {
    let (dx, dy) = ((a.x - b.x).abs(), (a.y - b.y).abs());
    let diag = dx.min(dy);
    let axis = dx.max(dy) - diag;
    axis + std::f64::consts::SQRT_2 * diag + if diag > EPS && axis > EPS { 0.3 } else { 0. }
}

fn branches(layout: &Layout, i: usize, pairs: &[Option<usize>]) -> Vec<Branch> {
    let part = &layout.parts[i];
    let mut branches = vec![];
    for &n in &part.incident {
        let net = &layout.nets[n];
        for own in net.iter().filter(|t| t.part == i) {
            let mut taps = vec![];
            let weight: f64 = match net.len() {
                2 => 1.8,
                3 => 1.25,
                4..=6 => 0.9,
                _ => 0.55,
            };
            let mut strongest = 0.;
            for &t in net
                .iter()
                .filter(|t| t.part != i && layout.parts[t.part].placed)
            {
                let other = &layout.parts[t.part];
                let affinity = if pairs[i] == Some(t.part)
                    && supply_pin(other.def, &other.def.pins[t.pin])
                    || pairs[t.part] == Some(i) && supply_pin(part.def, &part.def.pins[own.pin])
                {
                    4.
                } else if part.def.kind == "capacitor" || other.def.kind == "capacitor" {
                    0.
                } else {
                    affinity(part, other, own.pin, t.pin)
                };
                // A matched supply pin or gate supersedes the shared bus.
                if affinity > strongest {
                    strongest = affinity;
                    taps.clear();
                }
                if affinity == strongest {
                    taps.push(Tap {
                        at: layout.pin(t),
                        body: layout.bounds(t.part),
                    });
                }
            }
            if !taps.is_empty() {
                let from = layout.pin(*own);
                taps.sort_by(|a, b| distance(from, a.at).total_cmp(&distance(from, b.at)));
                branches.push(Branch {
                    pin: own.pin,
                    weight: weight.max(strongest),
                    taps,
                });
            }
        }
    }
    branches.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    branches
}

fn score(pads: &[pcb::Pad], at: Point, branches: &[Branch], limit: f64) -> f64 {
    let mut sum = 0.;
    for link in branches {
        let p = translate(at, pads[link.pin].center);
        sum += link.weight
            * link
                .taps
                .iter()
                .map(|tap| estimate(p, tap.at))
                .fold(f64::INFINITY, f64::min);
        if sum >= limit {
            break;
        }
    }
    sum
}

fn choose(
    layout: &Layout,
    i: usize,
    links: &[Branch],
    guide: Option<Channel>,
    refine: bool,
    cancel: &AtomicBool,
) -> Option<Pose> {
    let original = layout.poses[i];
    let mut result = None;
    let mut best = f64::INFINITY;
    for turn in 0..4 {
        let f = &layout.parts[i].shapes[turn];
        let mut consider = |at| {
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            let pose = Pose { at, turn };
            let mut trial = score(&f.pads, at, links, best);
            if let Some(g) = guide {
                trial += g.penalty(f, at);
            }
            if trial + EPS < best && layout.fits(i, pose) {
                best = trial;
                result = Some(pose);
            }
        };
        if let Some(g) = guide {
            g.visit(f.bounds, layout.margin, &mut consider);
        }
        consider(original.at);
        if links.is_empty() {
            continue;
        }
        let mut center = Point::default();
        let mut total = 0.;
        for link in links {
            let at = link.taps[0].at;
            let offset = f.pads[link.pin].center;
            center.x += link.weight * (at.x - offset.x);
            center.y += link.weight * (at.y - offset.y);
            total += link.weight;
        }
        center.x /= total;
        center.y /= total;
        consider(grid(center));
        if refine {
            for step in [0.5, 2.] {
                for d in [-step, step] {
                    consider(grid(Point {
                        x: original.at.x + d,
                        y: original.at.y,
                    }));
                    consider(grid(Point {
                        x: original.at.x,
                        y: original.at.y + d,
                    }));
                }
            }
        }
        // Generate a bounded set of pad-aligned positions. All taps still
        // participate in scoring, including the last pin of a shared rail.
        let gap = layout.margin;
        let low = |x: f64| (2. * x + EPS).floor() / 2.;
        let high = |x: f64| (2. * x - EPS).ceil() / 2.;
        for link in links.iter().take(8) {
            let offset = f.pads[link.pin].center;
            for tap in link.taps.iter().take(if links.len() > 4 { 1 } else { 3 }) {
                let b = tap.body;
                for x in [
                    low(b.min.x - gap - f.bounds.max.x),
                    high(b.max.x + gap - f.bounds.min.x),
                ] {
                    consider(Point {
                        x,
                        y: tap.at.y - offset.y,
                    });
                    consider(grid(Point { x, y: center.y }));
                }
                for y in [
                    low(b.min.y - gap - f.bounds.max.y),
                    high(b.max.y + gap - f.bounds.min.y),
                ] {
                    consider(Point {
                        x: tap.at.x - offset.x,
                        y,
                    });
                    consider(grid(Point { x: center.x, y }));
                }
            }
        }
    }
    result
}

// Use the full legal clearance in a tight pocket only after trying a gap
// wide enough to route a signal between two protruding pads.
fn legalize(layout: &mut Layout, i: usize, links: &[Branch], cancel: &AtomicBool) -> Option<Pose> {
    let occupied: Vec<_> = (0..layout.parts.len())
        .filter(|&j| j != i && layout.parts[j].placed)
        .map(|j| layout.bounds(j))
        .collect();
    let preferred = links
        .first()
        .map_or(layout.poses[i].at, |link| link.taps[0].at);
    for gap in [layout.margin, layout.project.board.clearance] {
        layout.margin = gap;
        for turn in 0..4 {
            if cancel.load(Ordering::Relaxed) {
                return None;
            }
            let bounds = layout.parts[i].shapes[turn].bounds;
            if let Some(at) = pcb::find_space(
                &layout.project.board,
                &[bounds],
                &occupied,
                preferred,
                gap,
                |at| !cancel.load(Ordering::Relaxed) && layout.fits(i, Pose { at, turn }),
            ) {
                return Some(Pose { at, turn });
            }
        }
    }
    None
}

pub(super) fn arrange(layout: &mut Layout, wide: bool, cancel: &AtomicBool) -> DomainResult<()> {
    let p = layout.project;
    // Leave room between footprints for one signal. A congested board
    // gets a second candidate with two traces and three clearance gaps.
    let tracks = if wide { 2. } else { 1. };
    let gap = (tracks * p.board.min_trace_width.max(0.35) + (tracks + 1.) * p.board.clearance)
        .max(layout.margin);
    let mut pairs = vec![None; layout.parts.len()];
    for pair in bypasses(p) {
        pairs[pair.cap] = Some(pair.device);
    }
    let mut active = vec![false; p.nets.len()];
    layout.margin = gap;
    let guides = channels(layout);
    let mut order = Vec::new();
    for part in &mut layout.parts {
        part.placed = part.fixed;
        if part.fixed {
            for &n in &part.incident {
                active[n] = true;
            }
        }
    }
    // Expand from connected fixed parts first. Locally constrained signals
    // carry more information than large supply buses. Place a matched bypass
    // straight after its device before another group occupies that space.
    while let Some((i, _)) = layout
        .parts
        .iter()
        .enumerate()
        .filter(|(_, part)| !part.placed)
        .max_by_key(|&(i, part)| {
            let support: usize = part
                .incident
                .iter()
                .filter(|&&n| active[n])
                .map(|&n| 1 + 12 / layout.nets[n].len())
                .sum();
            let bounds = part.shapes[0].bounds;
            let area = (bounds.max.x - bounds.min.x) * (bounds.max.y - bounds.min.y);
            (
                pairs[i].is_some_and(|j| layout.parts[j].placed),
                guides[i].is_some(),
                pairs[i].is_none(),
                support,
                part.incident.len(),
                (area * 100.).round() as usize,
                Reverse(i),
            )
        })
    {
        if cancel.load(Ordering::Relaxed) {
            return Err("Placement annulé.".into());
        }
        let links = branches(layout, i, &pairs);
        layout.margin = gap;
        let chosen = choose(layout, i, &links, guides[i], false, cancel)
            .or_else(|| legalize(layout, i, &links, cancel));
        let Some(pose) = chosen else {
            if cancel.load(Ordering::Relaxed) {
                return Err("Placement annulé.".into());
            }
            // A partial packing cannot be compared against a complete board.
            for (pose, c) in layout.poses.iter_mut().zip(&p.components) {
                *pose = Pose {
                    at: c.position,
                    turn: 0,
                };
            }
            return Ok(());
        };
        layout.poses[i] = pose;
        layout.parts[i].placed = true;
        for &n in &layout.parts[i].incident {
            active[n] = true;
        }
        order.push(i);
    }
    layout.margin = gap;
    for i in order.into_iter().rev() {
        if cancel.load(Ordering::Relaxed) {
            return Err("Placement annulé.".into());
        }
        let links = branches(layout, i, &pairs);
        if let Some(pose) = choose(layout, i, &links, guides[i], true, cancel) {
            layout.poses[i] = pose;
        }
    }
    Ok(())
}
