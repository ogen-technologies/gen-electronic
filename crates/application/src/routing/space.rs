use gen_domain::{catalog::*, pcb::*, *};
use std::{collections::BTreeSet, ops::Range};

const TILE: f64 = 5.;
pub const VIA_DIAMETER: f64 = 0.8;
pub const VIA_DRILL: f64 = 0.4;

use Rule::*;
#[derive(Clone, Copy)]
enum Rule {
    Clearance,
    ViaOnly,
    ExistingRun,
}

/// Obstacles keep their exact shape and layer mask. Each bucket only indexes
/// potentially colliding shapes, expanded for both traces and through vias.
struct Obstacle {
    shape: Shape,
    bounds: Bounds,
    layers: u8,
    rule: Rule,
}
pub struct Space {
    board: Board,
    margin: f64,
    cols: usize,
    rows: usize,
    obstacles: Vec<Obstacle>,
    tiles: Vec<Vec<usize>>,
}
fn bucket(v: f64, limit: usize) -> usize {
    ((v / TILE).floor() as usize).min(limit - 1)
}

// A long diagonal only crosses a narrow strip in each tile row. Clip the
// centreline to the row expanded by r, then expand the resulting X interval.
// This is a conservative index only. The final shape test stays exact.
fn strips(
    a: Point,
    b: Point,
    r: f64,
    cols: usize,
    rows: usize,
) -> impl Iterator<Item = Range<usize>> {
    let (a, b) = if a.y <= b.y { (a, b) } else { (b, a) };
    let first = bucket(a.y - r, rows);
    let last = bucket(b.y + r, rows);
    let slope = if first != last && b.y - a.y > EPS {
        (b.x - a.x) / (b.y - a.y)
    } else {
        0.
    };
    (first..=last).map(move |row| {
        let mut x0 = a.x;
        let mut x1 = b.x;
        if slope != 0. {
            let top = row as f64 * TILE - r;
            let bottom = (row + 1) as f64 * TILE + r;
            if top > a.y {
                x0 += (top - a.y) * slope;
            }
            if bottom < b.y {
                x1 -= (b.y - bottom) * slope;
            }
        }
        let offset = row * cols;
        offset + bucket(x0.min(x1) - r, cols)..offset + bucket(x0.max(x1) + r, cols) + 1
    })
}

impl Space {
    pub fn new(p: &ProjectSnapshot, net: &Net, width: f64) -> Self {
        let cols = (p.board.width / TILE).ceil() as usize + 1;
        let rows = (p.board.height / TILE).ceil() as usize + 1;
        let mut space = Self {
            board: p.board.clone(),
            margin: p.board.clearance + width / 2.,
            cols,
            rows,
            obstacles: vec![],
            tiles: vec![vec![]; cols * rows],
        };
        let pins: BTreeSet<_> = net
            .nodes
            .iter()
            .map(|n| (n.component_id.as_str(), n.pin_id.as_str()))
            .collect();
        for c in &p.components {
            let Ok(d) = definition(p, &c.definition_id) else {
                continue;
            };
            if let Some(area) = antenna_keepout(d, c.rotation) {
                space.add(area.at(c.position), BOTH, Clearance);
            }
            for pin in &d.pins {
                let pad = pad(d, pin, c.position, c.rotation);
                let own = pins.contains(&(c.id.as_str(), pin.id.as_str()));
                // No automatic via in pad, even on the current net.
                space.add(pad.shape, pad.layers, if own { ViaOnly } else { Clearance });
            }
        }
        for pos in mounting_holes(&p.board) {
            space.add(Shape::disk(pos, HOLE_RADIUS), BOTH, Clearance);
        }
        for v in &p.vias {
            space.add(
                Shape::disk(v.position, v.diameter / 2.),
                BOTH,
                if v.net_id == net.id {
                    ViaOnly
                } else {
                    Clearance
                },
            );
        }
        for t in &p.traces {
            space.add_trace(
                t,
                if t.net_id == net.id {
                    ExistingRun
                } else {
                    Clearance
                },
            );
        }
        space
    }
    pub fn reserve_via(&mut self, v: &Via) {
        self.add(Shape::disk(v.position, v.diameter / 2.), BOTH, ViaOnly);
    }
    pub fn reserve_trace(&mut self, t: &Trace) {
        self.add_trace(t, ExistingRun);
    }
    fn add_trace(&mut self, t: &Trace, rule: Rule) {
        let layers = layer_mask(&t.layer);
        for s in t.points.windows(2) {
            self.add(
                Shape::Capsule {
                    a: s[0],
                    b: s[1],
                    radius: t.width / 2.,
                },
                layers,
                rule,
            );
        }
    }
    pub(super) fn via_spacing(&self) -> f64 {
        VIA_DIAMETER + self.board.clearance
    }
    fn add(&mut self, shape: Shape, layers: u8, rule: Rule) {
        let bounds = shape.bounds();
        let r = self.margin.max(self.board.clearance + VIA_DIAMETER / 2.);
        let index = self.obstacles.len();
        self.obstacles.push(Obstacle {
            shape,
            bounds,
            layers,
            rule,
        });
        match shape {
            Shape::Capsule { a, b, radius } => {
                for span in strips(a, b, r + radius, self.cols, self.rows) {
                    for tile in &mut self.tiles[span] {
                        tile.push(index);
                    }
                }
            }
            Shape::Rect { .. } => {
                for y in bucket(bounds.min.y - r, self.rows)..=bucket(bounds.max.y + r, self.rows) {
                    for x in
                        bucket(bounds.min.x - r, self.cols)..=bucket(bounds.max.x + r, self.cols)
                    {
                        self.tiles[y * self.cols + x].push(index);
                    }
                }
            }
        }
    }
    pub fn clear(&self, a: Point, b: Point, layer: u8) -> bool {
        let area = Bounds::segment(a, b, 0.);
        let via = layer == BOTH;
        let margin = if via {
            self.board.clearance + VIA_DIAMETER / 2.
        } else {
            self.margin
        };
        let edge = margin - self.board.clearance + copper_edge_clearance(&self.board);
        if !area.inside(&self.board, edge) {
            return false;
        }
        for span in strips(a, b, 0., self.cols, self.rows) {
            for tile in &self.tiles[span] {
                for &index in tile {
                    let o = &self.obstacles[index];
                    if o.layers & layer == 0 || !o.bounds.overlaps(area, margin) {
                        continue;
                    }
                    let blocked = match o.rule {
                        ViaOnly if !via => false,
                        ExistingRun => !via && retraces(o.shape, a, b),
                        _ => o.shape.segment_gap(a, b) + EPS < margin,
                    };
                    if blocked {
                        return false;
                    }
                }
            }
        }
        true
    }
    pub fn width(&self) -> f64 {
        self.board.width
    }
    pub fn height(&self) -> f64 {
        self.board.height
    }
}

// It is fine to tap or cross an existing run on this net. Doubling back
// along it leaves two coincident spurs instead of a real continuation.
fn retraces(shape: Shape, a: Point, b: Point) -> bool {
    let Shape::Capsule { a: c, b: d, .. } = shape else {
        return false;
    };
    let (dx, dy) = (d.x - c.x, d.y - c.y);
    let len = dx.hypot(dy);
    let on_line = |p: Point| (dx * (p.y - c.y) - dy * (p.x - c.x)).abs() <= EPS * len;
    if len <= EPS || !on_line(a) || !on_line(b) {
        return false;
    }
    let project = |p: Point| ((p.x - c.x) * dx + (p.y - c.y) * dy) / len;
    let (u, v) = (project(a), project(b));
    u.min(v).max(0.) + EPS < u.max(v).min(len)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_space() -> Space {
        let board = document::empty("board".into(), "test".into(), 100., 80.);
        let net = Net {
            id: "n".into(),
            name: "N".into(),
            nodes: vec![],
        };
        Space::new(&board, &net, 0.35)
    }

    #[test]
    fn diagonal_index_matches_brute_force_clearance_on_both_faces() {
        let mut s = empty_space();
        let mut seed = 7501u32;
        let mut sample = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) as f64 / (1 << 24) as f64
        };
        let mut point = || Point {
            x: 100. * sample(),
            y: 80. * sample(),
        };
        for layer in [FRONT, BACK, BOTH] {
            s.add(
                Shape::Capsule {
                    a: point(),
                    b: point(),
                    radius: 0.4,
                },
                layer,
                Clearance,
            );
            s.add(Shape::rect(point(), 1.5, 6., 30.), layer, Clearance);
            s.add(Shape::disk(point(), 0.55), layer, Clearance);
        }
        for _ in 0..2_000 {
            let (a, b) = (point(), point());
            for layer in [FRONT, BACK, BOTH] {
                let (b, gap) = if layer == BOTH {
                    (a, s.board.clearance + VIA_DIAMETER / 2.)
                } else {
                    (b, s.margin)
                };
                let edge = gap - s.board.clearance + copper_edge_clearance(&s.board);
                let exact = Bounds::segment(a, b, 0.).inside(&s.board, edge)
                    && s.obstacles
                        .iter()
                        .all(|o| o.layers & layer == 0 || o.shape.segment_gap(a, b) + EPS >= gap);
                assert_eq!(s.clear(a, b, layer), exact, "{a:?} {b:?} {layer}");
                assert_eq!(s.clear(b, a, layer), exact, "{b:?} {a:?} {layer}");
            }
        }
    }

    #[test]
    fn outline_margin_includes_the_copper_radius_on_both_faces() {
        let s = empty_space();
        for (face, radius) in [(FRONT, 0.175), (BACK, 0.175), (BOTH, VIA_DIAMETER / 2.)] {
            let at = Point {
                x: 25.,
                y: 0.5 + radius,
            };
            assert!(s.clear(at, at, face));
            let near = Point {
                y: at.y - 0.001,
                ..at
            };
            assert!(!s.clear(near, near, face));
        }
    }

    #[test]
    fn a_reserved_run_can_be_tapped_but_not_retraced() {
        let mut s = empty_space();
        let a = Point { x: 10., y: 20. };
        let b = Point { x: 60., y: 20. };
        let middle = Point { x: 35., y: 20. };
        s.reserve_trace(&Trace {
            id: "branch".into(),
            net_id: "n".into(),
            width: 0.35,
            layer: "F.Cu".into(),
            points: vec![a, b],
        });
        assert!(!s.clear(middle, a, FRONT));
        assert!(!s.clear(a, b, FRONT));
        assert!(s.clear(a, b, BACK));
        assert!(s.clear(middle, Point { y: 27., ..middle }, FRONT));
        assert!(s.clear(b, Point { x: 65., ..b }, FRONT));
    }

    #[test]
    fn via_checks_both_faces_and_keeps_drills_off_own_pads() {
        let mut s = empty_space();
        let pad = Point { x: 50., y: 40. };
        s.add(Shape::rect(pad, 1., 2., 0.), FRONT, ViaOnly);
        assert!(s.clear(pad, pad, FRONT));
        assert!(!s.clear(pad, pad, BOTH));
        let edge = Point { x: 51.15, ..pad };
        assert!(s.clear(edge, edge, BOTH));
        s.add(Shape::disk(edge, 0.5), BACK, Clearance);
        assert!(s.clear(edge, edge, FRONT));
        assert!(!s.clear(edge, edge, BACK));
        assert!(!s.clear(edge, edge, BOTH));
    }
}
