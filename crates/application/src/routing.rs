//! Deterministic two-layer routing. Existing copper is part of the graph and
//! the obstacle map. Retries may only discard tracks created by this run.
mod planner;
mod repair;
mod search;
mod space;
use gen_domain::{
    catalog::*,
    checks::{distance, point_segment_distance},
    commands::validate_project,
    pcb::*,
    *,
};
use search::{Budget, Path};
use space::{Space, VIA_DIAMETER, VIA_DRILL};
use std::{collections::BTreeSet, sync::atomic::AtomicBool};

#[derive(Clone, Copy)]
struct Endpoint {
    at: Point,
    layers: u8,
}

impl From<&CopperEnd> for Endpoint {
    fn from(end: &CopperEnd) -> Self {
        Self {
            at: end.at,
            layers: end.layer,
        }
    }
}

struct Connection {
    repairs: u8,
    lower: f64,
    a: Endpoint,
    b: Endpoint,
}

impl Connection {
    fn order(&self, other: &Self) -> std::cmp::Ordering {
        other
            .repairs
            .cmp(&self.repairs)
            .then(self.lower.total_cmp(&other.lower))
    }
}

fn power_net(p: &ProjectSnapshot, net: &Net) -> bool {
    net.nodes.iter().any(|r| {
        let Some(c) = p.components.iter().find(|c| c.id == r.component_id) else {
            return false;
        };
        let Ok(d) = definition(p, &c.definition_id) else {
            return false;
        };
        matches!(
            d.kind.as_str(),
            "source" | "source_ac" | "current_source" | "battery" | "motor" | "fuse" | "ptc"
        ) || (d.kind == "mosfet" && r.pin_id != "1")
            || d.pins
                .iter()
                .any(|pin| pin.id == r.pin_id && pin.role == "power")
    }) || matches!(
        net.name.to_ascii_uppercase().as_str(),
        "VIN" | "GND" | "0" | "VPROT" | "DRAIN"
    )
}

fn width(p: &ProjectSnapshot, n: &Net) -> f64 {
    p.board
        .min_trace_width
        .max(if power_net(p, n) { 0.8 } else { 0.35 })
}

fn projection(p: Point, a: Point, b: Point) -> Point {
    let (x, y) = (b.x - a.x, b.y - a.y);
    let len = x * x + y * y;
    if len < EPS {
        return a;
    }
    let t = (((p.x - a.x) * x + (p.y - a.y) * y) / len).clamp(0., 1.);
    Point {
        x: a.x + t * x,
        y: a.y + t * y,
    }
}

/// Connect any two pad-bearing islands. A branch can land on a pad, a via or
/// the interior of a track. Keep several alternatives for obstructed exits.
fn connections(
    p: &ProjectSnapshot,
    graph: &CopperGraph,
    bridge: Option<(usize, usize)>,
    budget: &Budget,
) -> Vec<Connection> {
    let mut candidates = Vec::new();
    let groups: Vec<_> = graph
        .islands
        .iter()
        .filter(|g| !g.pads.is_empty())
        .collect();
    let terminal = |index: usize| {
        let pad = graph.pads[index];
        Endpoint {
            at: pad.center,
            layers: pad.layers,
        }
    };
    let mut consider = |a: Endpoint, b: Endpoint, repairs| {
        let d = distance(a.at, b.at) + if a.layers & b.layers == 0 { 6. } else { 0. };
        candidates.push(Connection {
            repairs,
            lower: d,
            a,
            b,
        });
        if candidates.len() >= 2048 {
            candidates.sort_by(Connection::order);
            candidates.truncate(128);
        }
    };
    for (i, g) in groups.iter().enumerate() {
        for &a in &g.pads {
            if budget.stopped() {
                return vec![];
            }
            let target = match bridge {
                Some((i, j)) if i == a => Some(j),
                Some((i, j)) if j == a => Some(i),
                Some(_) => continue,
                None => None,
            };
            let from = terminal(a);
            for (j, h) in groups.iter().enumerate() {
                if i == j || target.is_some_and(|pin| !h.pads.contains(&pin)) {
                    continue;
                }
                if i < j {
                    if let Some(b) = target {
                        consider(from, terminal(b), 0);
                    } else {
                        for &b in &h.pads {
                            consider(from, terminal(b), 0);
                        }
                    }
                }
                // Avoid leaving a spur when a pin has moved. An existing
                // free end can also land directly on another free end.
                for end in &h.open_ends {
                    consider(from, end.into(), 1);
                    if i < j && (bridge.is_some() || a == g.pads[0]) {
                        for start in &g.open_ends {
                            consider(start.into(), end.into(), 2);
                        }
                    }
                }
                for &v in &h.vias {
                    consider(
                        from,
                        Endpoint {
                            at: p.vias[v].position,
                            layers: BOTH,
                        },
                        0,
                    );
                }
                for &t in &h.traces {
                    let trace = &p.traces[t];
                    if let Some(s) = trace.points.windows(2).min_by(|s, t| {
                        point_segment_distance(from.at, s[0], s[1])
                            .total_cmp(&point_segment_distance(from.at, t[0], t[1]))
                    }) {
                        consider(
                            from,
                            Endpoint {
                                at: projection(from.at, s[0], s[1]),
                                layers: layer_mask(&trace.layer),
                            },
                            0,
                        );
                    }
                }
            }
        }
    }
    candidates.sort_by(Connection::order);
    candidates.dedup_by(|a, b| {
        a.a.at == b.a.at && a.b.at == b.b.at && a.a.layers == b.a.layers && a.b.layers == b.b.layers
    });
    candidates
}

struct Identifiers {
    used: BTreeSet<String>,
    next: usize,
}
impl Identifiers {
    fn new(p: &ProjectSnapshot) -> Self {
        Self {
            used: p
                .traces
                .iter()
                .map(|t| t.id.clone())
                .chain(p.vias.iter().map(|v| v.id.clone()))
                .collect(),
            next: 0,
        }
    }
    fn fresh(&mut self, stem: &str) -> String {
        loop {
            self.next += 1;
            let name = format!("{stem}-{}", self.next);
            if self.used.insert(name.clone()) {
                return name;
            }
        }
    }
}

fn add_path(
    p: &mut ProjectSnapshot,
    net: &Net,
    width: f64,
    path: Path,
    ids: &mut Identifiers,
) -> bool {
    let mut layer = path[0].1;
    let mut points = vec![];
    let mut vias = Vec::new();
    let mut traces = Vec::new();
    let add = |points: &mut Vec<Point>, layer, ids: &mut Identifiers, traces: &mut Vec<Trace>| {
        if points.len() >= 2 {
            traces.push(Trace {
                id: ids.fresh("route"),
                net_id: net.id.clone(),
                layer: if layer == FRONT { "F.Cu" } else { "B.Cu" }.into(),
                width,
                points: std::mem::take(points),
            });
        } else {
            points.clear();
        }
    };
    for (at, side) in path {
        if side != layer {
            if vias
                .iter()
                .any(|v: &Via| distance(v.position, at) + EPS < VIA_DIAMETER + p.board.clearance)
            {
                return false;
            }
            vias.push(Via {
                id: ids.fresh("auto-via"),
                net_id: net.id.clone(),
                position: at,
                diameter: VIA_DIAMETER,
                drill: VIA_DRILL,
            });
            add(&mut points, layer, ids, &mut traces);
            layer = side;
        }
        points.push(at);
    }
    add(&mut points, layer, ids, &mut traces);
    if (traces.is_empty() && vias.is_empty()) || traces.iter().any(|t| t.points.len() > 1000) {
        return false;
    }
    p.traces.extend(traces);
    p.vias.extend(vias);
    true
}

fn route_net(
    p: &mut ProjectSnapshot,
    n: &Net,
    ids: &mut Identifiers,
    budget: &mut Budget,
    refine: bool,
) {
    let width = width(p, n);
    let mut graph = CopperGraph::new(p, n);
    if graph.connected(n) || budget.stopped() {
        return;
    }
    let mut attempts = 0;
    let mut space = Space::new(p, n, width);
    // On large rails start with a minimum spanning tree and refine the two
    // endpoints of each bridge against the growing tracks and vias. Retry
    // globally for any branches that were obstructed on their first pass.
    let mut bridges = if n.nodes.len() >= 32 {
        graph.bridges()
    } else {
        vec![]
    }
    .into_iter();
    while !graph.connected(n) && !budget.stopped() && attempts < n.nodes.len() + 12 {
        let pair = bridges.next();
        let mut advanced = false;
        let mut result = None;
        let mut cost = f64::INFINITY;
        let mut closed = 0;
        let options = connections(p, &graph, pair, budget);
        if let Some(paths) = repair::through_fragment(p, &graph, &options, &space, budget) {
            let (nt, nv) = (p.traces.len(), p.vias.len());
            // Both paths meet the same existing track on opposite ends.
            if paths
                .into_iter()
                .all(|path| add_path(p, n, width, path, ids))
                && within_capacity(p)
                && graph.append_path(p, nt, nv)
            {
                for trace in &p.traces[nt..] {
                    space.reserve_trace(trace);
                }
                for via in &p.vias[nv..] {
                    space.reserve_via(via);
                }
                continue;
            }
            p.traces.truncate(nt);
            p.vias.truncate(nv);
        }
        for Connection {
            lower,
            repairs,
            a,
            b,
        } in options
        {
            if repairs < closed || lower + EPS >= cost {
                break;
            }
            if budget.stopped() || attempts >= n.nodes.len() + 12 {
                break;
            }
            if ![a, b].iter().all(|e| {
                Bounds::segment(e.at, e.at, width / 2.)
                    .inside(&p.board, copper_edge_clearance(&p.board))
            }) {
                continue;
            }
            let path = if result.is_none() {
                attempts += 1;
                search::find(&space, a, b, budget, refine, repairs > 0)
            } else {
                search::direct(&space, a, b)
            };
            if let Some(path) = path {
                let score = path
                    .windows(2)
                    .map(|s| {
                        if s[0].1 == s[1].1 {
                            distance(s[0].0, s[1].0)
                        } else {
                            6.
                        }
                    })
                    .sum::<f64>()
                    + 0.3 * path.len().saturating_sub(2) as f64;
                if score + EPS < cost {
                    cost = score;
                    closed = repairs;
                    result = Some(path);
                }
            }
        }
        if let Some(path) = result {
            let (nt, nv) = (p.traces.len(), p.vias.len());
            advanced = add_path(p, n, width, path, ids)
                && within_capacity(p)
                && graph.append_path(p, nt, nv);
            if advanced {
                for trace in &p.traces[nt..] {
                    space.reserve_trace(trace);
                }
                for via in &p.vias[nv..] {
                    space.reserve_via(via)
                }
            }
            if !advanced {
                p.traces.truncate(nt);
                p.vias.truncate(nv);
            }
        }
        if !advanced && pair.is_none() {
            break;
        }
    }
}

pub fn route(p: &ProjectSnapshot, cancel: &AtomicBool) -> DomainResult<ProjectSnapshot> {
    validate_project(p)?;
    if !within_capacity(p) {
        return Err("Le routeur interactif accepte 512 composants, 2 000 segments et 2 000 vias au maximum.".into());
    }
    let best = planner::plan(p, cancel)?;
    validate_project(&best)?;
    Ok(best)
}

/// Tie-break complete layouts and alternative routing orders using identical
/// penalties. 6 mm per via and 0.3 mm per bend are search preferences only.
/// The UI always reports unweighted lengths in millimetres.
pub(super) fn routing_cost(length: f64, vias: usize, bends: usize) -> usize {
    (length * 1000.).round() as usize + vias * 6000 + bends * 300
}
