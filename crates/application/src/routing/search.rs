use super::{Endpoint, space::Space};
use gen_domain::{
    Point,
    checks::distance,
    pcb::{BACK, BOTH, EPS, FRONT},
};
use std::{
    cmp::Reverse,
    collections::BinaryHeap,
    sync::atomic::{AtomicBool, Ordering},
};
#[cfg(test)]
mod tests;

pub type Path = Vec<(Point, u8)>;

pub struct Budget<'a> {
    pub cancel: &'a AtomicBool,
    pub remaining: usize,
}
impl Budget<'_> {
    pub fn stopped(&self) -> bool {
        self.remaining == 0 || self.cancel.load(Ordering::Relaxed)
    }
}

fn append(path: &mut Path, p: Point, layer: u8) {
    if path
        .last()
        .is_some_and(|&(q, l)| l == layer && distance(q, p) < EPS)
    {
        return;
    }
    while path.len() >= 2 {
        let (a, la) = path[path.len() - 2];
        let (b, lb) = path[path.len() - 1];
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        if la != layer
            || lb != layer
            || (dx * (p.y - b.y) - dy * (p.x - b.x)).abs()
                > EPS * distance(a, b).min(distance(b, p))
        {
            break;
        }
        path.pop();
        if distance(a, p) < EPS {
            return;
        }
    }
    path.push((p, layer));
}

// Snap points at the ends of a grid path can introduce very short reversals
// and elbows. Replace a run only by a clear, no-longer octilinear path on
// that face. Bypass redundant via pairs or fan out on the opposite face
// of a through-hole terminal. Keep every remaining via at its tested site.
fn smooth(space: &Space, path: Path, start_layers: u8, end_layers: u8) -> Path {
    let mut result = vec![path[0]];
    let mut first = 0;
    while first + 1 < path.len() {
        let (a, layer) = path[first];
        let last = (first + 31).min(path.len() - 1);
        let mut next = first + 1;
        for i in (first + 2..=last).rev() {
            let (b, face) = path[i];
            let side = if face == layer || i == path.len() - 1 && end_layers == BOTH {
                layer
            } else if first == 0 && start_layers == BOTH {
                face
            } else {
                continue;
            };
            if let Some(mid) = elbow(space, a, b, side, false) {
                if i == first + 2 && mid != a && path[first + 1].1 == layer && layer == face {
                    let old = path[first + 1].0;
                    if distance(a, mid) + distance(mid, b) + EPS
                        >= distance(a, old) + distance(old, b)
                    {
                        continue;
                    }
                }
                if first == 0 {
                    result[0].1 = side;
                }
                append(&mut result, mid, side);
                append(&mut result, b, side);
                next = i;
                break;
            }
        }
        if next == first + 1 {
            append(&mut result, path[next].0, path[next].1);
        }
        first = next;
    }
    chamfer(space, result)
}

// Two orthogonal segments can be rounded into two 45° turns. Trim at most
// half the length on either side, leaving adjacent corners independent.
fn chamfer(space: &Space, path: Path) -> Path {
    let mut result = vec![path[0]];
    for window in path.windows(3) {
        let [(a, la), (b, lb), (c, lc)] = [window[0], window[1], window[2]];
        let (u, v) = (distance(a, b), distance(b, c));
        let dot = (a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y);
        if la == lb && lb == lc && dot.abs() <= EPS * u.min(v) && u.min(v) >= 0.5 {
            let cut = (0.5 * u.min(v)).min(1.);
            let along = |to: Point, length: f64| Point {
                x: b.x + (to.x - b.x) * cut / length,
                y: b.y + (to.y - b.y) * cut / length,
            };
            let (left, right) = (along(a, u), along(c, v));
            if space.clear(left, right, lb) {
                append(&mut result, left, lb);
                append(&mut result, right, lb);
                continue;
            }
        }
        append(&mut result, b, lb);
    }
    let &(end, side) = path.last().unwrap();
    append(&mut result, end, side);
    result
}

fn diagonal_elbows(a: Point, b: Point) -> [Point; 2] {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = dx.abs().min(dy.abs());
    let (x, y) = (len * dx.signum(), len * dy.signum());
    [
        Point {
            x: a.x + x,
            y: a.y + y,
        },
        Point {
            x: b.x - x,
            y: b.y - y,
        },
    ]
}

/// Both possible 45° departures, then the two orthogonal elbows. This also
/// handles escape from off-grid pads without a short arbitrary-angle segment.
fn elbow(space: &Space, a: Point, b: Point, layer: u8, orthogonal: bool) -> Option<Point> {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = dx.abs().min(dy.abs());
    if len < EPS || (dx.abs() - dy.abs()).abs() < EPS {
        return space.clear(a, b, layer).then_some(a);
    }
    let [first, second] = diagonal_elbows(a, b);
    [
        first,
        second,
        Point { x: a.x, y: b.y },
        Point { x: b.x, y: a.y },
    ]
    .into_iter()
    .take(if orthogonal { 4 } else { 2 })
    .find(|&m| space.clear(a, m, layer) && space.clear(m, b, layer))
}

pub fn direct(space: &Space, start: Endpoint, end: Endpoint) -> Option<Path> {
    // Removing a via can leave two intact traces aligned on opposite
    // faces. Restore only that hole, even if it is off the search grid.
    if start.layers & end.layers == 0
        && distance(start.at, end.at) <= EPS
        && space.clear(start.at, start.at, BOTH)
    {
        return Some(vec![(start.at, start.layers), (start.at, end.layers)]);
    }
    for layer in [FRONT, BACK] {
        if start.layers & end.layers & layer != 0 {
            if let Some(mid) = elbow(space, start.at, end.at, layer, false) {
                let mut path = vec![(start.at, layer)];
                append(&mut path, mid, layer);
                append(&mut path, end.at, layer);
                return (path.len() >= 2).then_some(path);
            }
        }
    }
    // Distribute either the diagonal or the straight span around a blockage
    // without increasing the octile length or using an extra via.
    let (a, b) = (start.at, end.at);
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let diagonal = dx.abs().min(dy.abs());
    let sx = dx.signum() * diagonal;
    let sy = dy.signum() * diagonal;
    for (x, y) in [(sx, sy), (dx - sx, dy - sy)] {
        if (x.abs() + y.abs()).min((dx - x).abs() + (dy - y).abs()) < 0.5 {
            continue;
        }
        for t in [0.5, 0.25, 0.75] {
            let m = Point {
                x: a.x + t * x,
                y: a.y + t * y,
            };
            let n = Point {
                x: b.x - (1. - t) * x,
                y: b.y - (1. - t) * y,
            };
            for side in [FRONT, BACK] {
                if start.layers & end.layers & side != 0
                    && space.clear(a, m, side)
                    && space.clear(n, b, side)
                    && space.clear(m, n, side)
                {
                    return Some(vec![(a, side), (m, side), (n, side), (b, side)]);
                }
            }
        }
    }
    None
}

// Disjoint faces require at least one via. Place it on an exact octile
// route when possible, without introducing grid snaps at either end.
fn switch_face(space: &Space, start: Endpoint, end: Endpoint) -> Option<Path> {
    let (a, b) = (start.at, end.at);
    let (front, back) = (start.layers, end.layers);
    for corner in diagonal_elbows(a, b) {
        for (u, v, first) in [(a, corner, true), (corner, b, false)] {
            if distance(u, v) < EPS {
                continue;
            }
            let fixed_clear = if first {
                space.clear(corner, b, back)
            } else {
                space.clear(a, corner, front)
            };
            if !fixed_clear {
                continue;
            }
            for t in [if first { 1. } else { 0. }, 0.5, 0.25, 0.75] {
                let at = Point {
                    x: u.x + t * (v.x - u.x),
                    y: u.y + t * (v.y - u.y),
                };
                if distance(at, a) < EPS
                    || distance(at, b) < EPS
                    || !space.clear(at, at, BOTH)
                    || !space.clear(u, at, front)
                    || !space.clear(at, v, back)
                {
                    continue;
                }
                let mut path = vec![(a, front)];
                if !first {
                    append(&mut path, corner, front);
                }
                append(&mut path, at, front);
                append(&mut path, at, back);
                if first {
                    append(&mut path, corner, back);
                }
                append(&mut path, b, back);
                return Some(path);
            }
        }
    }
    None
}

pub fn find(
    space: &Space,
    start: Endpoint,
    end: Endpoint,
    budget: &mut Budget,
    refine: bool,
    repair: bool,
) -> Option<Path> {
    if budget.stopped() {
        return None;
    }
    if let Some(path) = direct(space, start, end) {
        return Some(path);
    }
    if start.layers & end.layers == 0
        && let Some(path) = switch_face(space, start, end)
    {
        return Some(path);
    }
    // Local windows bound the cost on large boards. A short fine-grid retry
    // opens tight SMD exits, and a wider window permits long detours.
    let (start, end) = if end.layers != BOTH && start.layers == BOTH {
        (end, start)
    } else {
        (start, end)
    };
    // On a long span the reverse search may run out of nodes before
    // reaching a constrained pin. Retry from that end on the 1 mm grid
    // during refinement. A clipped track can require an even wider detour
    // around preserved copper. Its last pass trades grid density for reach,
    // still testing the entire segment against exact obstacles.
    let long = distance(start.at, end.at) >= 64.;
    let passes = if repair {
        5 + usize::from(long)
    } else {
        3 + usize::from(refine && long)
    };
    for (step, margin, limit, reverse) in [
        (0.5, 28., 7_000, false),
        (1., 48., 10_000, true),
        (0.25, 12., 8_000, false),
        (1., 64., 18_000, false),
        (0.5, 48., 18_000, true),
        (2., 72., 10_000, false),
    ]
    .into_iter()
    .take(passes)
    {
        if budget.stopped() {
            break;
        }
        if !refine && step == 0.25 && start.layers == BOTH && end.layers == BOTH {
            continue;
        }
        let grid = Grid::new(space, start.at, end.at, step, margin);
        let (a, b) = if reverse { (end, start) } else { (start, end) };
        if let Some(path) = grid.astar(space, a, b, budget, limit) {
            let path = smooth(space, path, a.layers, b.layers);
            if path.len() >= 2 {
                return Some(path);
            }
        }
    }
    None
}

struct Grid {
    x0: f64,
    y0: f64,
    cols: i32,
    rows: i32,
    step: f64,
}
const DIRS: [(i32, i32); 8] = [
    (1, 0),
    (1, 1),
    (0, 1),
    (-1, 1),
    (-1, 0),
    (-1, -1),
    (0, -1),
    (1, -1),
];
const NONE: u8 = 8;
#[derive(Clone, Copy)]
struct Step {
    cell: usize,
    dir: u8,
    cost: u32,
    prev: usize,
    previous_via: usize,
}

// Keep the full set of approach costs only for reached cells. Index 0 is
// the shared, immutable "unvisited" value, so a large routing window needs
// just one u32 per cell and face outside the actual search frontier.
struct Visit {
    best: u32,
    costs: [u32; 9],
    tested: u16,
    blocked: u16,
}
impl Visit {
    const EMPTY: Self = Self {
        best: u32::MAX,
        costs: [u32::MAX; 9],
        tested: 0,
        blocked: 0,
    };
    fn record(visits: &mut Vec<Self>, index: &mut u32, dir: u8, cost: u32) {
        if *index == 0 {
            *index = visits.len() as u32;
            visits.push(Self::EMPTY);
        }
        let visit = &mut visits[*index as usize];
        visit.best = visit.best.min(cost);
        visit.costs[dir as usize] = cost;
    }
}

impl Grid {
    fn new(space: &Space, a: Point, b: Point, mut step: f64, margin: f64) -> Self {
        loop {
            let x0 = ((a.x.min(b.x) - margin).max(0.) / step).floor() as i32;
            let y0 = ((a.y.min(b.y) - margin).max(0.) / step).floor() as i32;
            let cols = ((a.x.max(b.x) + margin).min(space.width()) / step).ceil() as i32 - x0 + 1;
            let rows = ((a.y.max(b.y) + margin).min(space.height()) / step).ceil() as i32 - y0 + 1;
            if cols * rows <= 400_000 {
                return Self {
                    x0: x0 as f64 * step,
                    y0: y0 as f64 * step,
                    cols,
                    rows,
                    step,
                };
            }
            step *= 2.;
        }
    }
    fn pos(&self, cell: usize) -> Point {
        let index = (cell / 2) as i32;
        Point {
            x: self.x0 + (index % self.cols) as f64 * self.step,
            y: self.y0 + (index / self.cols) as f64 * self.step,
        }
    }
    fn layer(cell: usize) -> u8 {
        1 << (cell & 1)
    }
    fn cost_to(&self, cell: usize, goal: Endpoint, via_penalty: u32) -> u32 {
        let a = self.pos(cell);
        let x = (a.x - goal.at.x).abs();
        let y = (a.y - goal.at.y).abs();
        // Slightly weighted octile distance for bounded interactive searches.
        // A single-face target cannot be reached without the layer change.
        let travel = ((16. * x.max(y) + 6.4 * x.min(y)) / self.step) as u32;
        if Self::layer(cell) & goal.layers == 0 {
            travel + via_penalty
        } else {
            travel
        }
    }
    fn landings(&self, space: &Space, endpoint: Endpoint) -> Vec<(usize, Point)> {
        let at = endpoint.at;
        let x = ((at.x - self.x0) / self.step).round() as i32;
        let y = ((at.y - self.y0) / self.step).round() as i32;
        let mut ends = vec![];
        for layer in [FRONT, BACK] {
            if layer & endpoint.layers == 0 {
                continue;
            }
            // Reaching the nearest snap does not imply the signal can
            // leave it. Allow other clear exits from an off-grid pad.
            for (dx, dy) in [(0, 0)].into_iter().chain(DIRS) {
                let (x, y) = (x + dx, y + dy);
                if x < 0 || y < 0 || x >= self.cols || y >= self.rows {
                    continue;
                }
                let cell = (y * self.cols + x) as usize * 2 + (layer - 1) as usize;
                let snap = self.pos(cell);
                if let Some(mid) = elbow(space, at, snap, layer, true) {
                    ends.push((cell, mid));
                    if distance(at, snap) < EPS {
                        break;
                    }
                }
            }
        }
        ends
    }
    fn neighbor(&self, cell: usize, heading: u8) -> Option<usize> {
        if heading == NONE {
            return Some(cell ^ 1);
        }
        let (x, y) = ((cell / 2) as i32 % self.cols, (cell / 2) as i32 / self.cols);
        let (dx, dy) = DIRS[heading as usize];
        if x + dx < 0 || y + dy < 0 || x + dx >= self.cols || y + dy >= self.rows {
            return None;
        }
        Some((cell as i32 + 2 * (dx + dy * self.cols)) as usize)
    }

    fn legal_move(&self, space: &Space, at: Point, layer: u8, next: usize) -> bool {
        if layer == Self::layer(next) {
            space.clear(at, self.pos(next), layer)
        } else {
            space.clear(at, at, BOTH) && space.clear(at, at, Self::layer(next))
        }
    }

    // If the destination is inside a small sealed copper island, searching
    // the whole board from the outside wastes the budget for other nets.
    // Flood from the far end, ignoring turn penalties and future drill
    // spacing. Only exhausting this superset proves disconnection.
    fn isolated(
        &self,
        space: &Space,
        ends: &[(usize, Point)],
        slots: &mut [u32],
        budget: &mut Budget,
    ) -> bool {
        const MARK: u32 = u32::MAX;
        if ends.iter().any(|&(cell, _)| slots[cell] != 0) {
            return false;
        }
        let mut pending = Vec::with_capacity(128);
        for &(cell, _) in ends {
            pending.push(cell);
            slots[cell] = MARK;
        }
        let mut i = 0;
        let isolated = 'probe: loop {
            if i >= pending.len() {
                break true;
            }
            if i >= 128 || budget.stopped() {
                break false;
            }
            budget.remaining -= 1;
            let cell = pending[i];
            i += 1;
            let at = self.pos(cell);
            for heading in 0..=NONE {
                let Some(next) = self.neighbor(cell, heading) else {
                    continue;
                };
                if slots[next] == MARK || !self.legal_move(space, at, Self::layer(cell), next) {
                    continue;
                }
                if slots[next] != 0 {
                    break 'probe false;
                }
                slots[next] = MARK;
                pending.push(next);
            }
        };
        for cell in pending {
            slots[cell] = 0;
        }
        isolated
    }
    fn astar(
        mut self,
        space: &Space,
        start: Endpoint,
        end: Endpoint,
        budget: &mut Budget,
        limit: usize,
    ) -> Option<Path> {
        let mut starts = self.landings(space, start);
        let mut ends = self.landings(space, end);
        // A legal fan-out can be narrower than the pitch of the finest
        // grid. Translate the lattice onto the trapped endpoint rather
        // than reducing the clearance or growing the search area.
        if starts.is_empty() || ends.is_empty() {
            let anchor = if starts.is_empty() { start.at } else { end.at };
            self.x0 = anchor.x - ((anchor.x - self.x0) / self.step).round() * self.step;
            self.y0 = anchor.y - ((anchor.y - self.y0) / self.step).round() * self.step;
            starts = self.landings(space, start);
            ends = self.landings(space, end);
        }
        if starts.is_empty() || ends.is_empty() {
            return None;
        }
        let mut records = Vec::new();
        let mut heap = BinaryHeap::new();
        let mut slots = vec![0u32; (self.cols * self.rows) as usize * 2];
        let mut visits = vec![Visit::EMPTY];
        let via_penalty = (60. / self.step).round() as u32;
        let bend_penalty = (3. / self.step).round().max(1.) as u32;
        for &(cell, mid) in &starts {
            let cost = ((distance(start.at, mid) + distance(mid, self.pos(cell))) * 10. / self.step)
                .round() as u32;
            Visit::record(&mut visits, &mut slots[cell], NONE, cost);
            let h = self.cost_to(cell, end, via_penalty);
            heap.push(Reverse((cost + h, h, records.len())));
            records.push(Step {
                cell,
                dir: NONE,
                cost,
                prev: usize::MAX,
                previous_via: usize::MAX,
            });
        }
        let mut expanded = 0;
        while let Some(Reverse((_, _, index))) = heap.pop() {
            let Step {
                cell,
                dir,
                cost,
                prev,
                previous_via,
            } = records[index];
            let state = slots[cell] as usize;
            if visits[state].costs[dir as usize] != cost {
                continue;
            }
            if let Some(&(_, mid)) = ends.iter().find(|&&(target, _)| target == cell) {
                let mut chain = Vec::new();
                let mut i = index;
                while i != usize::MAX {
                    chain.push(records[i].cell);
                    i = records[i].prev;
                }
                let first = *chain.last()?;
                let mut path = vec![(start.at, Self::layer(first))];
                append(
                    &mut path,
                    starts.iter().find(|&&(k, _)| k == first)?.1,
                    Self::layer(first),
                );
                for k in chain.into_iter().rev() {
                    append(&mut path, self.pos(k), Self::layer(k));
                }
                append(&mut path, mid, Self::layer(cell));
                append(&mut path, end.at, Self::layer(cell));
                return (path.len() >= 2).then_some(path);
            }
            if expanded == 256 && self.isolated(space, &ends, &mut slots, budget) {
                return None;
            }
            if expanded >= limit || budget.stopped() {
                return None;
            }
            expanded += 1;
            budget.remaining -= 1;
            let at = self.pos(cell);
            let layer = Self::layer(cell);
            let via = dir == NONE && prev != usize::MAX;
            'headings: for heading in 0..=NONE {
                let Some(next) = self.neighbor(cell, heading) else {
                    continue;
                };
                let charge = if heading == NONE {
                    if via {
                        continue;
                    }
                    via_penalty
                } else {
                    let turn = if dir == NONE {
                        0
                    } else {
                        let n = heading.abs_diff(dir);
                        n.min(8 - n)
                    };
                    if turn >= 3 {
                        continue;
                    }
                    let len = if heading % 2 != 0 { 14 } else { 10 };
                    len + u32::from(turn) * bend_penalty
                };
                let score = cost + charge;
                // Keep alternative approach directions when their bend cost
                // can still win, without a ninefold dense grid allocation.
                let arrival = &visits[slots[next] as usize];
                if score > arrival.best.saturating_add(bend_penalty)
                    || arrival.costs[heading as usize] <= score
                {
                    continue;
                }
                let flags = &mut visits[state];
                let mask = 1 << heading;
                if flags.tested & mask == 0 {
                    let clear = self.legal_move(space, at, layer, next);
                    flags.tested |= mask;
                    if !clear {
                        flags.blocked |= mask;
                    }
                }
                if flags.blocked & mask != 0 {
                    continue;
                }
                // This path's vias are not in Space yet. A clash here is
                // path-specific and must never mark the grid cell blocked.
                if heading == NONE {
                    let mut i = previous_via;
                    while i != usize::MAX {
                        if distance(at, self.pos(records[i].cell)) + EPS < space.via_spacing() {
                            continue 'headings;
                        }
                        i = records[i].previous_via;
                    }
                }
                Visit::record(&mut visits, &mut slots[next], heading, score);
                let h = self.cost_to(next, end, via_penalty);
                heap.push(Reverse((score + h, h, records.len())));
                records.push(Step {
                    cell: next,
                    dir: heading,
                    cost: score,
                    prev: index,
                    previous_via: if via { index } else { previous_via },
                });
            }
        }
        None
    }
}
