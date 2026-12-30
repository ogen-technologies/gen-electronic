use super::*;
use std::collections::{BTreeMap, BTreeSet};

/// Indices are local to the net for pads, and global for tracks and vias.
#[derive(Default, Debug)]
pub struct Island {
    pub pads: Vec<usize>,
    pub traces: Vec<usize>,
    pub vias: Vec<usize>,
    pub open_ends: Vec<CopperEnd>,
}

/// A pre-existing stub or the unused face of a via. These are preferred
/// connection sites, never extra schematic terminals to be wired together.
#[derive(Clone, Copy, Debug)]
pub struct CopperEnd {
    pub at: Point,
    pub layer: u8,
    pub source: EndSource,
}
#[derive(Clone, Copy, Debug)]
pub enum EndSource {
    Trace(usize),
    Via(usize),
}

fn on_track(at: Point, t: &Trace) -> bool {
    t.points
        .windows(2)
        .any(|s| point_segment_distance(at, s[0], s[1]) <= t.width / 2. + EPS)
}

fn on_via(at: Point, v: &Via) -> bool {
    distance(at, v.position) <= v.diameter / 2. + EPS
}

fn endpoints(t: &Trace) -> [Point; 2] {
    [
        t.points.first().copied().unwrap_or_default(),
        t.points.last().copied().unwrap_or_default(),
    ]
}

fn mark_ends(covered: &mut [bool; 2], t: &Trace, test: impl Fn(Point) -> bool) {
    for (flag, at) in covered.iter_mut().zip(endpoints(t)) {
        *flag = *flag || test(at);
    }
}

pub struct CopperGraph {
    net_id: String,
    pub pads: Vec<Pad>,
    pub islands: Vec<Island>,
}

struct Groups(Vec<usize>);
impl Groups {
    fn root(&mut self, mut i: usize) -> usize {
        while self.0[i] != i {
            self.0[i] = self.0[self.0[i]];
            i = self.0[i];
        }
        i
    }
    fn join(&mut self, a: usize, b: usize) {
        let (a, b) = (self.root(a), self.root(b));
        self.0[b] = a;
    }
}

fn traces_touch(a: &Trace, b: &Trace) -> bool {
    a.layer == b.layer
        && a.points.windows(2).any(|s| {
            let area = Bounds::segment(s[0], s[1], a.width / 2.);
            b.points.windows(2).any(|t| {
                area.overlaps(Bounds::segment(t[0], t[1], b.width / 2.), 2. * EPS)
                    && segment_distance(s[0], s[1], t[0], t[1]) <= (a.width + b.width) / 2. + EPS
            })
        })
}
fn vias_touch(a: &Via, b: &Via) -> bool {
    distance(a.position, b.position) <= (a.diameter + b.diameter) / 2. + EPS
}

/// Contact sets for one batch of copper. The first slots represent the
/// existing islands (individual pads for a fresh graph). Appending a batch
/// never retests contacts between two pieces of preserved copper.
struct Contacts<'a> {
    tr: usize,
    vi: usize,
    groups: Groups,
    traces: Vec<(usize, &'a Trace)>,
    vias: Vec<(usize, &'a Via)>,
    areas: Vec<Bounds>,
    covered: Vec<[bool; 2]>,
    faces: Vec<u8>,
}
impl<'a> Contacts<'a> {
    fn new(tr: usize, traces: Vec<(usize, &'a Trace)>, vias: Vec<(usize, &'a Via)>) -> Self {
        let vi = tr + traces.len();
        let mut groups = Groups((0..vi + vias.len()).collect());
        let areas: Vec<_> = traces.iter().map(|(_, t)| Bounds::trace(t)).collect();
        let mut covered = vec![[false; 2]; traces.len()];
        let mut faces = vec![0u8; vias.len()];
        for (i, (_, a)) in traces.iter().enumerate() {
            for (j, (_, b)) in traces.iter().take(i).enumerate() {
                if areas[i].overlaps(areas[j], 3. * EPS) && traces_touch(a, b) {
                    groups.join(tr + i, tr + j);
                    mark_ends(&mut covered[i], a, |pt| on_track(pt, b));
                    mark_ends(&mut covered[j], b, |pt| on_track(pt, a));
                }
            }
            for (j, (_, v)) in vias.iter().enumerate() {
                if trace_touches_via(a, v) {
                    groups.join(tr + i, vi + j);
                    mark_ends(&mut covered[i], a, |pt| on_via(pt, v));
                    faces[j] |= layer_mask(&a.layer);
                }
            }
        }
        for (i, (_, a)) in vias.iter().enumerate() {
            for (j, (_, b)) in vias.iter().take(i).enumerate() {
                if vias_touch(a, b) {
                    groups.join(vi + i, vi + j);
                }
            }
        }
        Self {
            tr,
            vi,
            groups,
            traces,
            vias,
            areas,
            covered,
            faces,
        }
    }

    fn attach_pad(&mut self, i: usize, pad: Pad) {
        let area = pad.shape.bounds();
        for (j, (_, t)) in self.traces.iter().enumerate() {
            if area.overlaps(self.areas[j], 3. * EPS) && touches_trace(pad, t) {
                self.groups.join(i, self.tr + j);
                mark_ends(&mut self.covered[j], t, |pt| {
                    pad.shape.segment_gap(pt, pt) <= EPS
                });
            }
        }
        for (j, (_, v)) in self.vias.iter().enumerate() {
            if touches_via(pad, v) {
                self.groups.join(i, self.vi + j);
                self.faces[j] |= pad.layers;
            }
        }
    }

    fn attach_trace(&mut self, i: usize, old: &Trace) {
        let area = Bounds::trace(old);
        for (j, (_, t)) in self.traces.iter().enumerate() {
            if area.overlaps(self.areas[j], 3. * EPS) && traces_touch(old, t) {
                self.groups.join(i, self.tr + j);
                mark_ends(&mut self.covered[j], t, |pt| on_track(pt, old));
            }
        }
        for (j, (_, v)) in self.vias.iter().enumerate() {
            if trace_touches_via(old, v) {
                self.groups.join(i, self.vi + j);
                self.faces[j] |= layer_mask(&old.layer);
            }
        }
    }

    fn attach_via(&mut self, i: usize, old: &Via) {
        for (j, (_, t)) in self.traces.iter().enumerate() {
            if trace_touches_via(t, old) {
                self.groups.join(i, self.tr + j);
                mark_ends(&mut self.covered[j], t, |pt| on_via(pt, old));
            }
        }
        for (j, (_, v)) in self.vias.iter().enumerate() {
            if vias_touch(old, v) {
                self.groups.join(i, self.vi + j);
            }
        }
    }

    fn record_trace(&self, island: &mut Island, i: usize) {
        let (index, trace) = self.traces[i];
        island.traces.push(index);
        for (end, at) in endpoints(trace).into_iter().enumerate() {
            if self.covered[i][end] || trace.points.len() < 2 {
                continue;
            }
            // Only a return after the first real segment is a loop. Repeated
            // vertices at a free end must not close that end by themselves.
            let segments = trace.points.windows(2).filter(|s| s[0] != s[1]);
            let returns = |s: &[Point]| point_segment_distance(at, s[0], s[1]) <= EPS;
            let loops = if end == 0 {
                segments.skip(1).any(returns)
            } else {
                segments.rev().skip(1).any(returns)
            };
            if !loops {
                island.open_ends.push(CopperEnd {
                    at,
                    layer: layer_mask(&trace.layer),
                    source: EndSource::Trace(index),
                });
            }
        }
    }

    fn record_via(&self, island: &mut Island, i: usize) {
        let (index, via) = self.vias[i];
        island.vias.push(index);
        if matches!(self.faces[i], FRONT | BACK) {
            island.open_ends.push(CopperEnd {
                at: via.position,
                layer: BOTH ^ self.faces[i],
                source: EndSource::Via(index),
            });
        }
    }
}

impl CopperGraph {
    pub fn new(p: &ProjectSnapshot, net: &Net) -> Self {
        let pads: Vec<_> = net.nodes.iter().filter_map(|n| node_pad(p, n)).collect();
        let traces = p
            .traces
            .iter()
            .enumerate()
            .filter(|(_, t)| t.net_id == net.id && has_copper(t))
            .collect();
        let vias = p
            .vias
            .iter()
            .enumerate()
            .filter(|(_, v)| v.net_id == net.id)
            .collect();
        let mut contacts = Contacts::new(pads.len(), traces, vias);
        for (i, pad) in pads.iter().copied().enumerate() {
            let area = pad.shape.bounds();
            for (j, other) in pads.iter().take(i).enumerate() {
                if area.overlaps(other.shape.bounds(), 2. * EPS)
                    && pad.shape.gap(other.shape) <= EPS
                {
                    contacts.groups.join(i, j);
                }
            }
            contacts.attach_pad(i, pad);
        }
        let mut islands: BTreeMap<usize, Island> = BTreeMap::new();
        for i in 0..pads.len() {
            islands
                .entry(contacts.groups.root(i))
                .or_default()
                .pads
                .push(i);
        }
        for i in 0..contacts.traces.len() {
            let root = contacts.groups.root(contacts.tr + i);
            contacts.record_trace(islands.entry(root).or_default(), i);
        }
        for i in 0..contacts.vias.len() {
            let root = contacts.groups.root(contacts.vi + i);
            contacts.record_via(islands.entry(root).or_default(), i);
        }
        Self {
            net_id: net.id.clone(),
            pads,
            islands: islands.into_values().collect(),
        }
    }
    pub fn connected(&self, n: &Net) -> bool {
        self.net_id == n.id
            && self.pads.len() == n.nodes.len()
            && self.islands.iter().any(|g| g.pads.len() == n.nodes.len())
    }
    /// Prim on the already connected copper islands. Isolated bits of copper
    /// are not extra electrical terminals.
    pub fn bridges(&self) -> Vec<(usize, usize)> {
        let groups: Vec<_> = self.islands.iter().filter(|g| !g.pads.is_empty()).collect();
        let mut out = vec![];
        if groups.len() <= 1 {
            return out;
        }
        let mut visited = vec![false; groups.len()];
        let mut best = vec![(f64::INFINITY, 0, 0); groups.len()];
        let mut current = 0;
        for _ in 1..groups.len() {
            visited[current] = true;
            for (j, g) in groups.iter().enumerate().filter(|(j, _)| !visited[*j]) {
                for &a in &groups[current].pads {
                    for &b in &g.pads {
                        let d = distance(self.pads[a].center, self.pads[b].center);
                        if d < best[j].0 {
                            best[j] = (d, a, b);
                        }
                    }
                }
            }
            current = (0..groups.len())
                .filter(|&j| !visited[j])
                .min_by(|&a, &b| best[a].0.total_cmp(&best[b].0))
                .unwrap();
            let (_, a, b) = best[current];
            out.push((a, b));
        }
        out
    }
    pub fn airwires(&self, n: &Net) -> Vec<Airwire> {
        self.bridges()
            .into_iter()
            .map(|(a, b)| Airwire {
                net_id: n.id.clone(),
                from: n.nodes[a].clone(),
                to: n.nodes[b].clone(),
            })
            .collect()
    }

    /// The router appends one continuous, single-net path at a time. Merge all
    /// islands it touches, including a third branch crossed on the same side.
    /// Pre-existing copper is immutable and does not need another full scan.
    pub fn append_path(
        &mut self,
        p: &ProjectSnapshot,
        trace_start: usize,
        via_start: usize,
    ) -> bool {
        let Some(traces) = p.traces.get(trace_start..) else {
            return false;
        };
        let Some(vias) = p.vias.get(via_start..) else {
            return false;
        };
        if (traces.is_empty() && vias.is_empty())
            || traces
                .iter()
                .any(|t| t.net_id != self.net_id || !has_copper(t))
            || vias.iter().any(|v| v.net_id != self.net_id)
        {
            return false;
        }
        let mut contacts = Contacts::new(
            self.islands.len(),
            (trace_start..).zip(traces).collect(),
            (via_start..).zip(vias).collect(),
        );
        for (i, island) in self.islands.iter().enumerate() {
            for &j in &island.pads {
                contacts.attach_pad(i, self.pads[j]);
            }
            for &j in &island.traces {
                contacts.attach_trace(i, &p.traces[j]);
            }
            for &j in &island.vias {
                contacts.attach_via(i, &p.vias[j]);
            }
        }
        // Separate traces on opposite faces need a real link. Two repair
        // paths may reconnect via a third, preserved island without pads.
        let root = contacts.groups.root(contacts.tr);
        if (contacts.tr + 1..contacts.vi + vias.len()).any(|i| contacts.groups.root(i) != root) {
            return false;
        }
        let hit: Vec<_> = (0..self.islands.len())
            .map(|i| contacts.groups.root(i) == root)
            .collect();
        if self
            .islands
            .iter()
            .zip(&hit)
            .filter(|(g, touched)| **touched && !g.pads.is_empty())
            .count()
            < 2
        {
            return false;
        }
        let mut joined = Island::default();
        let mut flags = hit.into_iter();
        self.islands.retain_mut(|island| {
            if !flags.next().unwrap() {
                return true;
            }
            joined.pads.append(&mut island.pads);
            joined.traces.append(&mut island.traces);
            joined.vias.append(&mut island.vias);
            joined.open_ends.append(&mut island.open_ends);
            false
        });
        joined.open_ends.retain(|end| {
            !traces.iter().any(|t| {
                layer_mask(&t.layer) == end.layer
                    && match end.source {
                        EndSource::Trace(_) => on_track(end.at, t),
                        EndSource::Via(i) => trace_touches_via(t, &p.vias[i]),
                    }
            }) && !vias.iter().any(|v| on_via(end.at, v))
        });
        for i in 0..traces.len() {
            contacts.record_trace(&mut joined, i);
        }
        for i in 0..vias.len() {
            contacts.record_via(&mut joined, i);
        }
        self.islands.push(joined);
        true
    }
}

pub fn within_capacity(p: &ProjectSnapshot) -> bool {
    p.components.len() <= 512
        && p.vias.len() <= 2000
        && p.traces
            .iter()
            .map(|t| t.points.len().saturating_sub(1))
            .sum::<usize>()
            <= 2000
}

pub fn airwires(p: &ProjectSnapshot) -> Vec<Airwire> {
    if !within_capacity(p) {
        return vec![];
    }
    p.nets
        .iter()
        .flat_map(|n| CopperGraph::new(p, n).airwires(n))
        .collect()
}

pub fn copper_anchors(p: &ProjectSnapshot) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    if p.traces.is_empty() && p.vias.is_empty() {
        return ids;
    }
    for n in &p.nets {
        for node in &n.nodes {
            if ids.contains(&node.component_id) {
                continue;
            }
            if let Some(pad) = node_pad(p, node) {
                if p.traces
                    .iter()
                    .any(|t| t.net_id == n.id && touches_trace(pad, t))
                    || p.vias
                        .iter()
                        .any(|v| v.net_id == n.id && touches_via(pad, v))
                {
                    ids.insert(node.component_id.clone());
                }
            }
        }
    }
    ids
}

/// Trim only copper incident to a departing pad. On a multi-terminal net a
/// branch to another component may share the same trace object. Split the
/// remaining runs, preserving their points, layer, width and first ID.
pub fn detach(p: &mut ProjectSnapshot, departing: impl Fn(&PinRef) -> bool, remove: bool) {
    if p.traces.is_empty() && p.vias.is_empty() {
        return;
    }
    let mut deleted = BTreeSet::new();
    let mut pads: BTreeMap<String, Vec<Pad>> = BTreeMap::new();
    for n in &p.nets {
        let leaving: Vec<_> = n.nodes.iter().filter(|node| departing(node)).collect();
        if leaving.is_empty() {
            continue;
        }
        if remove && n.nodes.len() - leaving.len() < 2 {
            deleted.insert(n.id.clone());
        } else {
            pads.insert(
                n.id.clone(),
                leaving
                    .into_iter()
                    .filter_map(|node| node_pad(p, node))
                    .collect(),
            );
        }
    }
    let mut used: BTreeSet<_> = p.traces.iter().map(|t| t.id.clone()).collect();
    let mut serial = 0;
    let mut traces = Vec::new();
    for trace in std::mem::take(&mut p.traces) {
        if deleted.contains(&trace.net_id) {
            continue;
        }
        let Some(ends) = pads.get(&trace.net_id) else {
            traces.push(trace);
            continue;
        };
        let blocked = |s: &[Point]| {
            ends.iter().any(|pad| {
                pad.layers & layer_mask(&trace.layer) != 0
                    && pad.shape.segment_gap(s[0], s[1]) <= trace.width / 2. + EPS
            })
        };
        let mut start = 0;
        let mut first = true;
        for end in 1..=trace.points.len() {
            if end < trace.points.len() && !blocked(&trace.points[end - 1..=end]) {
                continue;
            }
            if end - start >= 2 {
                let id = if first {
                    first = false;
                    trace.id.clone()
                } else {
                    loop {
                        serial += 1;
                        let id = format!("split-{serial}");
                        if used.insert(id.clone()) {
                            break id;
                        }
                    }
                };
                traces.push(Trace {
                    id,
                    points: trace.points[start..end].to_vec(),
                    net_id: trace.net_id.clone(),
                    layer: trace.layer.clone(),
                    width: trace.width,
                });
            }
            start = end;
        }
    }
    p.traces = traces;
    p.vias.retain(|v| {
        !deleted.contains(&v.net_id)
            && !pads
                .get(&v.net_id)
                .is_some_and(|ends| ends.iter().any(|&pad| touches_via(pad, v)))
    });
}
