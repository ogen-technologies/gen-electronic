//! Deterministic local search. Candidate layouts stay private until their
//! actual routed copper has been compared with the unchanged placement.
mod topology;
pub(crate) use topology::local_penalty;
#[cfg(test)]
mod tests;

use gen_domain::{
    catalog::*,
    checks::distance,
    pcb::{self, Bounds, EPS, Footprint, translate},
    *,
};
use std::{
    cmp::Reverse,
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
};

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pose {
    at: Point,
    turn: usize,
}
#[derive(Clone, Copy)]
struct Terminal {
    part: usize,
    pin: usize,
}
struct Part<'a> {
    def: &'a ComponentDefinition,
    shapes: [Footprint; 4],
    fixed: bool,
    placed: bool,
    hot: bool,
    incident: Vec<usize>,
}
struct Layout<'a> {
    project: &'a ProjectSnapshot,
    poses: Vec<Pose>,
    parts: Vec<Part<'a>>,
    nets: Vec<Vec<Terminal>>,
    holes: [Point; 4],
    margin: f64,
    local_rails: bool,
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Strategy {
    Compact,
    Spaced,
    LocalRails,
    Topology,
    WideChannels,
}

fn span(b: Bounds) -> f64 {
    (b.max.x - b.min.x) + (b.max.y - b.min.y)
}
fn point_bounds(p: Point) -> Bounds {
    Bounds { min: p, max: p }
}
fn grid(p: Point) -> Point {
    Point {
        x: (p.x * 2.).round() / 2.,
        y: (p.y * 2.).round() / 2.,
    }
}

/// Short local connections get extra weight when the component roles agree.
/// A shared ground alone is never evidence of a decoupling or flyback pair.
fn affinity(a: &Part, b: &Part, pin: usize, other: usize) -> f64 {
    let (a_kind, b_kind) = (a.def.kind.as_str(), b.def.kind.as_str());
    match (a_kind, b_kind) {
        ("resistor", "mosfet") if b.def.pins[other].id == "1" => 3.,
        ("mosfet", "resistor") if a.def.pins[pin].id == "1" => 3.,
        ("diode", "motor") | ("motor", "diode")
            if a.incident.iter().filter(|n| b.incident.contains(n)).count() >= 2 =>
        {
            3.
        }
        ("capacitor", _) | (_, "capacitor")
            if a.incident.iter().filter(|n| b.incident.contains(n)).count() >= 2 =>
        {
            if a.def.pins[pin].role == "power" || b.def.pins[other].role == "power" {
                2.5
            } else {
                1.
            }
        }
        _ => 0.,
    }
}

struct Cost {
    fixed: Vec<Option<Bounds>>,
    moving: [Vec<Bounds>; 4],
    links: Vec<(usize, Point, f64)>,
    rails: Vec<(usize, Vec<Point>)>,
}

impl<'a> Layout<'a> {
    fn new(p: &'a ProjectSnapshot, strategy: Strategy) -> DomainResult<Self> {
        let margin = match strategy {
            Strategy::Compact => 0.5,
            Strategy::Spaced => 1.5,
            Strategy::LocalRails => 0.75,
            Strategy::Topology | Strategy::WideChannels => 0.5,
        };
        let anchored = pcb::copper_anchors(p);
        let mut parts = Vec::new();
        let mut indices = BTreeMap::new();
        let mut poses = Vec::new();
        for (i, c) in p.components.iter().enumerate() {
            indices.insert(c.id.as_str(), i);
            let d = definition(p, &c.definition_id)?;
            parts.push(Part {
                def: d,
                shapes: std::array::from_fn(|t| {
                    Footprint::new(d, (c.rotation + 90. * t as f64).rem_euclid(360.))
                }),
                fixed: pcb::locked(c, d) || anchored.contains(&c.id),
                placed: true,
                hot: value(c, "ratedPower", 0.) >= 10.,
                incident: vec![],
            });
            poses.push(Pose {
                at: c.position,
                turn: 0,
            });
        }
        let mut nets = Vec::new();
        for net in &p.nets {
            let mut pins = Vec::new();
            for node in &net.nodes {
                let i = *indices
                    .get(node.component_id.as_str())
                    .ok_or("Composant du réseau absent.")?;
                let part = &mut parts[i];
                let pin = part
                    .def
                    .pins
                    .iter()
                    .position(|pin| pin.id == node.pin_id)
                    .ok_or("Pastille absente.")?;
                if part.incident.last() != Some(&nets.len()) {
                    part.incident.push(nets.len());
                }
                pins.push(Terminal { part: i, pin });
            }
            nets.push(pins);
        }
        Ok(Self {
            project: p,
            poses,
            parts,
            nets,
            holes: mounting_holes(&p.board),
            margin: margin + p.board.clearance,
            local_rails: strategy == Strategy::LocalRails,
        })
    }
    fn pin(&self, t: Terminal) -> Point {
        let pose = self.poses[t.part];
        translate(
            pose.at,
            self.parts[t.part].shapes[pose.turn].pads[t.pin].center,
        )
    }
    fn bounds(&self, i: usize) -> Bounds {
        let pose = self.poses[i];
        self.parts[i].shapes[pose.turn].bounds.at(pose.at)
    }
    fn fits(&self, i: usize, pose: Pose) -> bool {
        let part = &self.parts[i];
        let f = &part.shapes[pose.turn];
        let area = f.bounds.at(pose.at);
        area.inside(&self.project.board, self.margin)
            && area.clear_of_holes(&self.holes, self.margin)
            && self.parts.iter().enumerate().all(|(j, other)| {
                i == j
                    || !other.placed
                    || !area.overlaps(
                        self.bounds(j),
                        self.margin + if part.hot && other.hot { 4. } else { 0. },
                    )
            })
            && f.clears_copper(self.project, pose.at)
    }
    // Cache the fixed half-perimeter envelope and all four rotated sets of
    // pad offsets before scoring locations, including on high fan-out rails.
    fn cost(&self, i: usize) -> Cost {
        let part = &self.parts[i];
        let mut result = Cost {
            fixed: vec![],
            moving: std::array::from_fn(|_| vec![]),
            links: vec![],
            rails: vec![],
        };
        for &n in &part.incident {
            let net = &self.nets[n];
            let mut fixed: Option<Bounds> = None;
            let mut moving = Vec::new();
            for &t in net {
                if t.part == i {
                    moving.push(t.pin);
                    continue;
                }
                let pos = self.pin(t);
                fixed
                    .get_or_insert(point_bounds(pos))
                    .include(point_bounds(pos));
            }
            result.fixed.push(fixed);
            for (turn, shapes) in result.moving.iter_mut().enumerate() {
                let pads = &part.shapes[turn].pads;
                let mut b = point_bounds(pads[moving[0]].center);
                for &pin in &moving[1..] {
                    b.include(point_bounds(pads[pin].center));
                }
                shapes.push(b);
            }
            for &pin in &moving {
                let mut nearest = None;
                let mut best = f64::INFINITY;
                for &t in net.iter().filter(|t| t.part != i) {
                    let pos = self.pin(t);
                    let d = distance(pos, self.poses[i].at);
                    if d < best {
                        best = d;
                        nearest = Some(pos);
                    }
                    let weight = affinity(part, &self.parts[t.part], pin, t.pin);
                    if weight > 0. {
                        result.links.push((pin, pos, weight));
                    }
                }
                if self.local_rails && net.len() > 3 && nearest.is_some() {
                    // A shared rail can have many branching points inside
                    // its bounding box. Charge for the nearest tap at each
                    // candidate position, not the one closest to the old pose.
                    let taps = net
                        .iter()
                        .filter(|t| t.part != i)
                        .map(|t| self.pin(*t))
                        .collect();
                    result.rails.push((pin, taps));
                } else if let Some(pos) = nearest {
                    result
                        .links
                        .push((pin, pos, if net.len() <= 3 { 0.4 } else { 0.18 }));
                }
            }
        }
        result
    }
    fn score(&self, i: usize, cost: &Cost, pose: Pose) -> f64 {
        let mut sum = 0.;
        for (fixed, moving) in cost.fixed.iter().zip(&cost.moving[pose.turn]) {
            let mut b = moving.at(pose.at);
            if let Some(f) = fixed {
                b.include(*f);
            }
            sum += span(b);
        }
        let pads = &self.parts[i].shapes[pose.turn].pads;
        for &(pin, to, w) in &cost.links {
            sum += distance(translate(pads[pin].center, pose.at), to) * w;
        }
        for (pin, taps) in &cost.rails {
            let at = translate(pads[*pin].center, pose.at);
            sum += 1.25
                * taps
                    .iter()
                    .map(|pos| distance(at, *pos))
                    .fold(f64::INFINITY, f64::min);
        }
        sum
    }
    fn improve(&mut self, i: usize, step: f64, global: bool) {
        let base = self.poses[i];
        let legal = self.fits(i, base);
        if legal && self.parts[i].incident.is_empty() {
            return;
        }
        let cost = self.cost(i);
        let mut best = base;
        let mut score = if legal {
            self.score(i, &cost, base)
        } else {
            f64::INFINITY
        };
        let mut positions = vec![base.at];
        for dx in [-step, 0., step] {
            for dy in [-step, 0., step] {
                positions.push(grid(translate(base.at, Point { x: dx, y: dy })));
            }
        }
        if global {
            let mut xs = vec![];
            let mut ys = vec![];
            for &n in &self.parts[i].incident {
                for &t in self.nets[n].iter().filter(|t| t.part != i) {
                    let pos = self.pin(t);
                    xs.push(pos.x);
                    ys.push(pos.y);
                }
            }
            if !xs.is_empty() {
                xs.sort_by(f64::total_cmp);
                ys.sort_by(f64::total_cmp);
                let k = xs.len() / 2;
                let b = self.bounds(i);
                for dx in [-1., 0., 1.] {
                    for dy in [-1., 0., 1.] {
                        positions.push(grid(Point {
                            x: xs[k] + dx * (b.max.x - b.min.x + self.margin),
                            y: ys[k] + dy * (b.max.y - b.min.y + self.margin),
                        }));
                    }
                }
            }
        }
        for turn in 0..4 {
            let mut consider = |at: Point| {
                let pose = Pose { at, turn };
                let trial = self.score(i, &cost, pose);
                if trial + EPS < score && self.fits(i, pose) {
                    score = trial;
                    best = pose;
                }
            };
            for &at in &positions {
                consider(at);
            }
            if global {
                let bounds = self.parts[i].shapes[turn].bounds;
                for &n in &self.parts[i].incident {
                    for &t in self.nets[n].iter().filter(|t| t.part != i).take(16) {
                        let other = self.bounds(t.part);
                        let gap = self.margin + 0.25;
                        let pin = self.pin(t);
                        for x in [
                            other.min.x - bounds.max.x - gap,
                            other.max.x - bounds.min.x + gap,
                        ] {
                            consider(grid(Point { x, y: pin.y }));
                        }
                        for y in [
                            other.min.y - bounds.max.y - gap,
                            other.max.y - bounds.min.y + gap,
                        ] {
                            consider(grid(Point { x: pin.x, y }));
                        }
                    }
                }
            }
        }
        if !score.is_finite() && global {
            let occupied: Vec<_> = (0..self.parts.len())
                .filter(|&j| i != j)
                .map(|j| self.bounds(j))
                .collect();
            for turn in 0..4 {
                let bounds = self.parts[i].shapes[turn].bounds;
                if let Some(at) = pcb::find_space(
                    &self.project.board,
                    &[bounds],
                    &occupied,
                    base.at,
                    self.margin,
                    |at| self.fits(i, Pose { at, turn }),
                ) {
                    best = Pose { at, turn };
                    break;
                }
            }
        }
        self.poses[i] = best;
    }
    fn try_swaps(&mut self, order: &[usize], cancel: &AtomicBool) -> DomainResult<()> {
        for (index, &a) in order.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                return Err("Placement annulé.".into());
            }
            for &b in &order[..index] {
                if self.parts[a].incident.is_empty() || self.parts[b].incident.is_empty() {
                    continue;
                }
                let (i, j) = (self.poses[a], self.poses[b]);
                self.poses[a].at = j.at;
                self.poses[b].at = i.at;
                let legal = self.fits(a, self.poses[a]) && self.fits(b, self.poses[b]);
                let swapped = if legal {
                    self.score(a, &self.cost(a), self.poses[a])
                        + self.score(b, &self.cost(b), self.poses[b])
                } else {
                    f64::INFINITY
                };
                self.poses[a] = i;
                self.poses[b] = j;
                if legal
                    && swapped + EPS
                        < self.score(a, &self.cost(a), i) + self.score(b, &self.cost(b), j)
                {
                    self.poses[a].at = j.at;
                    self.poses[b].at = i.at;
                }
            }
        }
        Ok(())
    }
}

pub fn wire_length(p: &ProjectSnapshot) -> f64 {
    p.nets
        .iter()
        .map(|n| {
            let mut b: Option<Bounds> = None;
            for pt in n.nodes.iter().filter_map(|r| pin_position(p, r)) {
                b.get_or_insert(point_bounds(pt)).include(point_bounds(pt));
            }
            b.map_or(0., span)
        })
        .sum()
}

pub(crate) fn candidate(
    p: &ProjectSnapshot,
    strategy: Strategy,
    cancel: &AtomicBool,
) -> DomainResult<ProjectSnapshot> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Optimisation annulée.".into());
    }
    let mut layout = Layout::new(p, strategy)?;
    if matches!(strategy, Strategy::Topology | Strategy::WideChannels) {
        topology::arrange(&mut layout, strategy == Strategy::WideChannels, cancel)?;
    } else {
        let mut order: Vec<_> = (0..p.components.len())
            .filter(|&i| !layout.parts[i].fixed)
            .collect();
        order.sort_by_key(|&i| (Reverse(layout.parts[i].incident.len()), i));
        if strategy == Strategy::Spaced {
            order.reverse();
        }
        let coarse = (p.board.width.max(p.board.height) / 6.).max(8.);
        for (pass, step) in [coarse, 8., 4., 2., 1., 0.5].into_iter().enumerate() {
            for &i in &order {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Optimisation annulée.".into());
                }
                layout.improve(i, step, pass == 0 || (pass == 2 && order.len() <= 48));
            }
            if pass == 1 && order.len() <= 48 {
                layout.try_swaps(&order, cancel)?;
            }
        }
    }
    if cancel.load(Ordering::Relaxed) {
        return Err("Optimisation annulée.".into());
    }
    let mut next = p.clone();
    for (c, pose) in next.components.iter_mut().zip(layout.poses) {
        c.position = pose.at;
        c.rotation = (c.rotation + 90. * pose.turn as f64).rem_euclid(360.);
    }
    Ok(next)
}

pub fn propose(
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
    cancel: &AtomicBool,
) -> DomainResult<ChangeProposal> {
    let preview =
        crate::layout::preview(p, PcbLayoutMode::Placement, CopperPolicy::Preserve, cancel)?;
    if preview.poses.is_empty() {
        return Err("Aucune amélioration réalisable avec les points fixes actuels.".into());
    }
    let commands = crate::layout::commands(&preview);
    let next = commands::apply_batch(
        p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: commands.clone(),
        },
        catalog,
    )?;
    let mut proposal = crate::assistant::preview(
        p,
        AssistantAnswer {
            summary: format!(
                "Placement sur grille de 0,5 mm et alignement des pastilles · {} composants déplacés ou tournés.\nLongueur estimée des réseaux (HPWL) : {:.1} → {:.1} mm. Le placement respecte les verrouillages et le cuivre existant.",
                preview.poses.len(),
                wire_length(p),
                wire_length(&next)
            ),
            commands,
        },
        catalog,
        "placement",
    )?;
    proposal.warnings.extend(preview.warnings);
    Ok(proposal)
}
