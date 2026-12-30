//! Allocate the search budget across nets. Negotiate a blocked connection
//! against the copper introduced by this run, never against the input board.
use super::{Budget, Identifiers, power_net, route_net, routing_cost};
use gen_domain::{checks::distance, pcb::*, *};
use std::{
    cmp::Reverse,
    collections::BTreeSet,
    sync::atomic::{AtomicBool, Ordering},
};

struct Assessment {
    pending: BTreeSet<usize>,
    open: BTreeSet<usize>,
    missing: usize,
    tips: usize,
    cost: usize,
}

impl Assessment {
    fn new(p: &ProjectSnapshot) -> Self {
        let mut pending = BTreeSet::new();
        let mut open = BTreeSet::new();
        let (mut missing, mut tips) = (0, 0);
        for (i, net) in p.nets.iter().enumerate() {
            let graph = CopperGraph::new(p, net);
            let groups = graph.islands.iter().filter(|g| !g.pads.is_empty()).count();
            if groups > 1 {
                pending.insert(i);
                missing += groups - 1;
            }
            for group in graph.islands.iter().filter(|g| !g.open_ends.is_empty()) {
                open.insert(i);
                tips += group.open_ends.len();
            }
        }
        let length = p
            .traces
            .iter()
            .flat_map(|t| t.points.windows(2))
            .map(|s| distance(s[0], s[1]))
            .sum();
        let bends = p
            .traces
            .iter()
            .map(|t| t.points.len().saturating_sub(2))
            .sum();
        Self {
            pending,
            open,
            missing,
            tips,
            cost: routing_cost(length, p.vias.len(), bends),
        }
    }

    fn rank(&self) -> (usize, usize, usize, usize) {
        (self.missing, self.pending.len(), self.tips, self.cost)
    }
}

struct Priority {
    smd: bool,
    power: bool,
    pins: usize,
    span: u64,
}

impl Priority {
    fn new(p: &ProjectSnapshot, n: &Net) -> Self {
        let mut smd = false;
        let area = n
            .nodes
            .iter()
            .filter_map(|r| node_pad(p, r))
            .map(|pad| {
                smd |= pad.layers == FRONT;
                pad.shape.bounds()
            })
            .reduce(|mut b, c| {
                b.include(c);
                b
            });
        let span = area.map_or(0., |b| b.max.x - b.min.x + b.max.y - b.min.y);
        Self {
            smd,
            power: power_net(p, n),
            pins: n.nodes.len(),
            span: (span * 100.).round() as u64,
        }
    }
}

/// A difficult pin must not spend the entire pass before other nets even
/// attempt a direct path. Unused expansions stay available to the next net.
fn run_order(
    next: &mut ProjectSnapshot,
    input: &ProjectSnapshot,
    order: &[usize],
    budget: &mut Budget,
    refine: bool,
) {
    let mut ids = Identifiers::new(next);
    for (j, &i) in order.iter().enumerate() {
        if budget.stopped() {
            break;
        }
        let n = &input.nets[i];
        let reserve = ((order.len() - j - 1) * 1_000).min(budget.remaining / 2);
        let limit = if order.len() > 12 {
            (24_000 + n.nodes.len() * 3_000).min(budget.remaining - reserve)
        } else {
            budget.remaining
        };
        let mut local = Budget {
            cancel: budget.cancel,
            remaining: limit,
        };
        route_net(next, n, &mut ids, &mut local, refine);
        budget.remaining -= limit - local.remaining;
    }
}

pub(super) fn plan(p: &ProjectSnapshot, cancel: &AtomicBool) -> DomainResult<ProjectSnapshot> {
    let priorities: Vec<_> = p.nets.iter().map(|n| Priority::new(p, n)).collect();
    let mut order: Vec<_> = (0..priorities.len()).collect();
    let links: usize = priorities.iter().map(|n| n.pins.saturating_sub(1)).sum();
    let crowded = links >= 64;
    let limit = (160_000 + links.saturating_sub(32) * 2_000).min(600_000);
    let mut best = p.clone();
    let mut assessment = Assessment::new(&best);
    let mut remaining = limit * 2 + 30_000;
    if cancel.load(Ordering::Relaxed) {
        return Err("Routage annulé.".into());
    }
    if assessment.missing == 0 {
        return Ok(best);
    }
    for round in 0..if crowded { 5 } else { 3 } {
        if cancel.load(Ordering::Relaxed) {
            return Err("Routage annulé.".into());
        }
        let polish = assessment.missing == 0 && assessment.tips == 0;
        if polish && (round > 1 || best.vias.len() < p.vias.len() + 2) {
            break;
        }
        let previous = order.clone();
        let pending = |i: &usize| assessment.pending.contains(i) || assessment.open.contains(i);
        match (crowded, round) {
            // Reserve corridors for wide traces. On a dense board finish short
            // power branches before long signal crossings seal off their pads.
            (true, 0) => order.sort_by_key(|&i| {
                let n = &priorities[i];
                (Reverse(n.power), Reverse(n.smd), n.span, i)
            }),
            (false, 0) => order.sort_by_key(|&i| {
                let n = &priorities[i];
                (Reverse(n.smd), Reverse(n.power), n.pins)
            }),
            // Prefer local multi-terminal trees before two-point links.
            (true, 1) => order.sort_by_key(|&i| {
                let n = &priorities[i];
                (n.pins == 2, n.pins, n.span, i)
            }),
            (false, 1) if polish => order.sort_by_key(|&i| priorities[i].pins),
            (false, 1) => order.sort_by_key(|i| !pending(i)),
            // Promote blocked signals *after* the shared rails. Reusing the
            // previous order here leaves the largest trees until last.
            (true, 2) => order.sort_by_key(|&i| {
                let n = &priorities[i];
                (n.pins < 10, !pending(&i), Reverse(n.smd), n.span, i)
            }),
            (_, 3) => order.sort_by_key(|&i| {
                let n = &priorities[i];
                (Reverse(n.smd), n.pins < 10, n.span, i)
            }),
            _ => order.sort_by_key(|&i| {
                let n = &priorities[i];
                (!pending(&i), n.pins, n.span, i)
            }),
        }
        if round > 0 && previous == order && assessment.missing == 0 {
            break;
        }
        let allowance = remaining.min(if polish { 18_000 + links * 600 } else { limit });
        let mut budget = Budget {
            cancel,
            remaining: allowance,
        };
        let mut next = p.clone();
        run_order(&mut next, p, &order, &mut budget, round != 0);
        remaining -= allowance - budget.remaining;
        let trial = Assessment::new(&next);
        if trial.rank() < assessment.rank() {
            best = next;
            assessment = trial;
        }
        if remaining == 0 {
            break;
        }
    }
    if assessment.missing > 0 {
        let mut budget = Budget {
            cancel,
            remaining: limit,
        };
        recover(p, &mut best, &mut assessment, &mut budget);
    }
    if cancel.load(Ordering::Relaxed) {
        return Err("Routage annulé.".into());
    }
    Ok(best)
}

// Clearance checks on a speculative path identify exactly which generated
// nets would have to move. A via occupies both faces, a trace only its own.
fn copper<'a>(
    p: &'a ProjectSnapshot,
    nt: usize,
    nv: usize,
) -> impl Iterator<Item = (&'a str, u8, Shape)> {
    p.traces[nt..]
        .iter()
        .flat_map(|t| {
            t.points.windows(2).map(move |s| {
                (
                    t.net_id.as_str(),
                    layer_mask(&t.layer),
                    Shape::Capsule {
                        a: s[0],
                        b: s[1],
                        radius: t.width / 2.,
                    },
                )
            })
        })
        .chain(p.vias[nv..].iter().map(|v| {
            (
                v.net_id.as_str(),
                BOTH,
                Shape::disk(v.position, v.diameter / 2.),
            )
        }))
}

/// Preserve large trees on the first negotiation. Cutting one branch of a
/// supply to fix a signal can otherwise require rebuilding dozens of taps.
/// Discard the transaction if rerouting displaced nets loses more links.
fn recover(
    p: &ProjectSnapshot,
    best: &mut ProjectSnapshot,
    assessment: &mut Assessment,
    budget: &mut Budget,
) {
    let (nt, nv) = (p.traces.len(), p.vias.len());
    let rails: BTreeSet<_> = p
        .nets
        .iter()
        .filter(|n| n.nodes.len() >= 10)
        .map(|n| n.id.as_str())
        .collect();
    for i in assessment.pending.clone().into_iter().take(16) {
        if budget.stopped() {
            break;
        }
        if !assessment.pending.contains(&i) {
            continue;
        }
        let n = &p.nets[i];
        for (displace, protect) in [(false, false), (true, true), (true, false)] {
            if budget.stopped() {
                return;
            }
            if protect && rails.iter().all(|id| *id == n.id) {
                continue;
            }
            let mut next = if displace { p.clone() } else { best.clone() };
            let protected = |id: &str| protect && id != n.id && rails.contains(id);
            if protect {
                next.traces.extend(
                    best.traces[nt..]
                        .iter()
                        .filter(|t| protected(&t.net_id))
                        .cloned(),
                );
                next.vias.extend(
                    best.vias[nv..]
                        .iter()
                        .filter(|v| protected(&v.net_id))
                        .cloned(),
                );
            }
            let mut ids = Identifiers::new(best);
            let cap = budget.remaining.min(45_000 + n.nodes.len() * 1_000);
            let mut local = Budget {
                cancel: budget.cancel,
                remaining: cap,
            };
            let before = (next.traces.len(), next.vias.len());
            route_net(&mut next, n, &mut ids, &mut local, true);
            budget.remaining -= cap - local.remaining;
            if before == (next.traces.len(), next.vias.len()) {
                continue;
            }
            if displace {
                let mut blocked = BTreeSet::new();
                for (_, layer, proposed) in copper(&next, before.0, before.1) {
                    if budget.stopped() {
                        return;
                    }
                    let area = proposed.bounds();
                    for (id, face, shape) in copper(best, nt, nv) {
                        if id != n.id
                            && layer & face != 0
                            && area.overlaps(shape.bounds(), p.board.clearance)
                            && proposed.gap(shape) + EPS < p.board.clearance
                        {
                            blocked.insert(id);
                        }
                    }
                }
                let keep = |id: &str| id != n.id && !protected(id) && !blocked.contains(id);
                next.traces.extend(
                    best.traces[nt..]
                        .iter()
                        .filter(|t| keep(&t.net_id))
                        .cloned(),
                );
                next.vias
                    .extend(best.vias[nv..].iter().filter(|v| keep(&v.net_id)).cloned());
                if !within_capacity(&next) {
                    continue;
                }
                let mut retry: Vec<_> = (0..p.nets.len())
                    .filter(|&j| blocked.contains(p.nets[j].id.as_str()))
                    .collect();
                retry.sort_by_key(|&j| p.nets[j].nodes.len());
                run_order(&mut next, p, &retry, budget, true);
            }
            let trial = Assessment::new(&next);
            if trial.rank() < assessment.rank() {
                *best = next;
                *assessment = trial;
                if !assessment.pending.contains(&i) {
                    break;
                }
            }
        }
    }
}
