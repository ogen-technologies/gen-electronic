//! Shared PCB geometry in millimetres. Coordinates use the footprint origin,
//! including for asymmetric packages. Only drilled pads bridge copper layers.
use crate::{
    catalog::*,
    checks::{distance, point_segment_distance, segment_distance},
    *,
};

mod connectivity;
pub use connectivity::*;
mod insertion;
pub use insertion::*;
mod silkscreen;
pub use silkscreen::*;

pub const FRONT: u8 = 1;
pub const BACK: u8 = 2;
pub const BOTH: u8 = FRONT | BACK;
pub const HOLE_RADIUS: f64 = 1.6;
pub const EPS: f64 = 1e-7;

/// Minimum from actual copper to the milled outline, including the radius
/// of a trace or via. Keep the KiCad project and the editor on the same rule.
pub fn copper_edge_clearance(board: &Board) -> f64 {
    board.clearance.max(0.5)
}

pub fn layer_mask(layer: &str) -> u8 {
    if layer == "B.Cu" { BACK } else { FRONT }
}

// The Pico is a physical-only module. A project retaining an older profile
// gives new insertions a versioned ID (see catalog::insertion_profile).
fn pico(d: &ComponentDefinition) -> bool {
    d.id == "raspberry-pi-pico" || d.id.starts_with("raspberry-pi-pico-profile-")
}

pub fn locked(c: &ComponentInstance, d: &ComponentDefinition) -> bool {
    c.placement_locked.unwrap_or(
        matches!(
            d.kind.as_str(),
            "connector"
                | "mcu"
                | "source"
                | "source_ac"
                | "current_source"
                | "battery"
                | "regulator"
                | "buck"
                | "solar_panel"
                | "solar_charger"
        ) || pico(d),
    )
}

pub fn translate(p: Point, by: Point) -> Point {
    Point {
        x: p.x + by.x,
        y: p.y + by.y,
    }
}

pub fn rotate(p: Point, degrees: f64) -> Point {
    let (sin, cos) = degrees.to_radians().sin_cos();
    Point {
        x: p.x * cos - p.y * sin,
        y: p.x * sin + p.y * cos,
    }
}

pub use crate::models::Bounds;
impl Bounds {
    pub fn trace(t: &Trace) -> Self {
        let radius = t.width / 2.;
        let a = t.points.first().copied().unwrap_or_default();
        let mut b = Self::segment(a, a, radius);
        for &p in t.points.iter().skip(1) {
            b.include(Self::segment(p, p, radius));
        }
        b
    }

    pub fn segment(a: Point, b: Point, radius: f64) -> Self {
        Self {
            min: Point {
                x: a.x.min(b.x) - radius,
                y: a.y.min(b.y) - radius,
            },
            max: Point {
                x: a.x.max(b.x) + radius,
                y: a.y.max(b.y) + radius,
            },
        }
    }
    pub fn include(&mut self, other: Self) {
        self.min.x = self.min.x.min(other.min.x);
        self.min.y = self.min.y.min(other.min.y);
        self.max.x = self.max.x.max(other.max.x);
        self.max.y = self.max.y.max(other.max.y);
    }
    pub fn at(self, offset: Point) -> Self {
        Self {
            min: translate(self.min, offset),
            max: translate(self.max, offset),
        }
    }
    pub fn overlaps(self, other: Self, gap: f64) -> bool {
        self.min.x < other.max.x + gap - EPS
            && self.min.y < other.max.y + gap - EPS
            && self.max.x + gap - EPS > other.min.x
            && self.max.y + gap - EPS > other.min.y
    }
    pub fn inside(self, b: &Board, margin: f64) -> bool {
        self.min.x >= margin - EPS
            && self.min.y >= margin - EPS
            && self.max.x <= b.width - margin + EPS
            && self.max.y <= b.height - margin + EPS
    }
    pub fn clear_of_holes(self, holes: &[Point], margin: f64) -> bool {
        holes.iter().all(|h| {
            let closest = Point {
                x: h.x.clamp(self.min.x, self.max.x),
                y: h.y.clamp(self.min.y, self.max.y),
            };
            distance(*h, closest) + EPS >= HOLE_RADIUS + margin
        })
    }
}

/// A circular pad is a zero-length capsule. Rectangular pads are transformed
/// into their local frame instead of using an inflated circumscribed circle.
#[derive(Clone, Copy, Debug)]
pub enum Shape {
    Capsule {
        a: Point,
        b: Point,
        radius: f64,
    },
    Rect {
        center: Point,
        half: Point,
        sin: f64,
        cos: f64,
    },
}
impl Shape {
    pub fn disk(at: Point, radius: f64) -> Self {
        Self::Capsule {
            a: at,
            b: at,
            radius,
        }
    }
    pub fn rect(center: Point, width: f64, height: f64, angle: f64) -> Self {
        let (sin, cos) = angle.to_radians().sin_cos();
        Self::Rect {
            center,
            half: Point {
                x: width / 2.,
                y: height / 2.,
            },
            sin,
            cos,
        }
    }
    pub fn bounds(self) -> Bounds {
        match self {
            Self::Capsule { a, b, radius } => Bounds::segment(a, b, radius),
            Self::Rect {
                center,
                half,
                sin,
                cos,
            } => {
                let x = half.x * cos.abs() + half.y * sin.abs();
                let y = half.y * cos.abs() + half.x * sin.abs();
                Bounds {
                    min: Point {
                        x: center.x - x,
                        y: center.y - y,
                    },
                    max: Point {
                        x: center.x + x,
                        y: center.y + y,
                    },
                }
            }
        }
    }
    pub fn at(self, by: Point) -> Self {
        match self {
            Self::Capsule { a, b, radius } => Self::Capsule {
                a: translate(a, by),
                b: translate(b, by),
                radius,
            },
            Self::Rect {
                center,
                half,
                sin,
                cos,
            } => Self::Rect {
                center: translate(center, by),
                half,
                sin,
                cos,
            },
        }
    }
    pub fn segment_gap(self, a: Point, b: Point) -> f64 {
        match self {
            Self::Capsule { a: c, b: d, radius } => {
                if c == d {
                    point_segment_distance(c, a, b) - radius
                } else {
                    segment_distance(a, b, c, d) - radius
                }
            }
            Self::Rect {
                center,
                half,
                sin,
                cos,
            } => {
                let local = |p: Point| {
                    let x = p.x - center.x;
                    let y = p.y - center.y;
                    Point {
                        x: x * cos + y * sin,
                        y: y * cos - x * sin,
                    }
                };
                let (a, b) = (local(a), local(b));
                let gap = |p: Point| {
                    ((p.x.abs() - half.x).max(0.).powi(2) + (p.y.abs() - half.y).max(0.).powi(2))
                        .sqrt()
                };
                let mut best = gap(a).min(gap(b));
                if best == 0. || a == b {
                    return best;
                }
                // Segment / box slab test, followed by the four vertex distances.
                let (mut lo, mut hi) = (0.0_f64, 1.0_f64);
                for (u, v, r) in [(a.x, b.x, half.x), (a.y, b.y, half.y)] {
                    let diff = v - u;
                    if diff.abs() < EPS {
                        if u.abs() > r {
                            hi = -1.;
                            break;
                        }
                    } else {
                        let (x, y) = ((-r - u) / diff, (r - u) / diff);
                        lo = lo.max(x.min(y));
                        hi = hi.min(x.max(y));
                    }
                }
                if lo <= hi {
                    return 0.;
                }
                for x in [-half.x, half.x] {
                    for y in [-half.y, half.y] {
                        best = best.min(point_segment_distance(Point { x, y }, a, b));
                    }
                }
                best
            }
        }
    }
    pub fn gap(self, other: Self) -> f64 {
        match (self, other) {
            (Self::Capsule { a, b, radius }, s) | (s, Self::Capsule { a, b, radius }) => {
                s.segment_gap(a, b) - radius
            }
            (
                Self::Rect {
                    center,
                    half,
                    sin,
                    cos,
                },
                Self::Rect { center: c, .. },
            ) => {
                if self.segment_gap(c, c) == 0. {
                    return 0.;
                }
                let at = |x, y| Point {
                    x: center.x + x * cos - y * sin,
                    y: center.y + x * sin + y * cos,
                };
                let mut best = f64::INFINITY;
                for s in [-1., 1.] {
                    best = best
                        .min(other.segment_gap(at(-half.x, s * half.y), at(half.x, s * half.y)));
                    best = best
                        .min(other.segment_gap(at(s * half.x, -half.y), at(s * half.x, half.y)));
                }
                best
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Pad {
    pub center: Point,
    pub shape: Shape,
    pub layers: u8,
    pub drill: Option<f64>,
}

pub fn pad(d: &ComponentDefinition, pin: &PinDefinition, origin: Point, angle: f64) -> Pad {
    let g = pad_geometry(d, pin);
    let center = translate(origin, rotate(Point { x: pin.x, y: pin.y }, angle));
    let shape = if g.shape == "rect" {
        Shape::rect(center, g.width, g.height, angle)
    } else {
        let radius = g.width.min(g.height) * 0.5;
        let delta = rotate(
            Point {
                x: g.width * 0.5 - radius,
                y: g.height * 0.5 - radius,
            },
            angle,
        );
        Shape::Capsule {
            a: Point {
                x: center.x - delta.x,
                y: center.y - delta.y,
            },
            b: translate(center, delta),
            radius,
        }
    };
    Pad {
        center,
        shape,
        drill: g.drill,
        layers: if g.drill.is_some() { BOTH } else { FRONT },
    }
}

pub fn node_pad(p: &ProjectSnapshot, node: &PinRef) -> Option<Pad> {
    let c = p.components.iter().find(|c| c.id == node.component_id)?;
    let d = definition(p, &c.definition_id).ok()?;
    let pin = d.pins.iter().find(|pin| pin.id == node.pin_id)?;
    Some(pad(d, pin, c.position, c.rotation))
}

/// The DevKitC's pin origin is the centre of its PCB, not of its antenna.
pub fn body(d: &ComponentDefinition, angle: f64) -> Shape {
    let mut top = -d.depth * 0.5;
    let bottom = d.depth * 0.5;
    if let Some(package) = d.package.as_ref().filter(|v| v.family == "devkitc-v4") {
        let mm = |key: &str| {
            package
                .data
                .iter()
                .find(|v| v.quantity == key && v.unit == "mm")
                .map(|v| v.nominal)
        };
        if let (Some(depth), Some(offset)) = (mm("Longueur du PCB"), mm("Déport de l’antenne")) {
            top = top.min(-depth / 2. - offset);
        }
    }
    Shape::rect(
        rotate(
            Point {
                x: 0.,
                y: (top + bottom) / 2.,
            },
            angle,
        ),
        d.width,
        bottom - top,
        angle,
    )
}

/// Projection of the 18 × 10 mm antenna carrier drawn in the DevKitC model,
/// relative to the pin origin. This keeps both copper faces free immediately
/// under the model. It does not certify RF clearance on a carrier board.
pub fn antenna_keepout(d: &ComponentDefinition, angle: f64) -> Option<Shape> {
    if d.package.as_ref()?.family != "devkitc-v4" {
        return None;
    }
    let center = Point {
        x: 0.,
        y: body(d, 0.).bounds().min.y + 5.,
    };
    Some(Shape::rect(rotate(center, angle), 18., 10., angle))
}

/// KiCad rotates the footprint's local F.CrtYd rectangle as one object.
/// A pad protruding beyond a body is part of that reserved assembly space.
pub fn courtyard(d: &ComponentDefinition, angle: f64) -> Shape {
    let mut area = body(d, 0.).bounds();
    for pin in &d.pins {
        area.include(pad(d, pin, Point::default(), 0.).shape.bounds());
    }
    let center = Point {
        x: (area.min.x + area.max.x) / 2.,
        y: (area.min.y + area.max.y) / 2.,
    };
    Shape::rect(
        rotate(center, angle),
        area.max.x - area.min.x,
        area.max.y - area.min.y,
        angle,
    )
}

pub fn footprint(d: &ComponentDefinition, angle: f64) -> Bounds {
    courtyard(d, angle).bounds()
}

// A chain of repeated vertices vanishes when exported to individual
// segments. Treating it as a copper disk can bridge an otherwise open net.
fn has_copper(trace: &Trace) -> bool {
    trace.points.windows(2).any(|s| s[0] != s[1])
}

pub fn touches_trace(pad: Pad, trace: &Trace) -> bool {
    pad.layers & layer_mask(&trace.layer) != 0
        && has_copper(trace)
        && trace
            .points
            .windows(2)
            .any(|s| pad.shape.segment_gap(s[0], s[1]) <= trace.width / 2. + EPS)
}

pub fn touches_via(pad: Pad, via: &Via) -> bool {
    pad.shape.segment_gap(via.position, via.position) <= via.diameter / 2. + EPS
}

pub fn trace_touches_via(trace: &Trace, via: &Via) -> bool {
    has_copper(trace)
        && trace.points.windows(2).any(|s| {
            point_segment_distance(via.position, s[0], s[1])
                <= (via.diameter + trace.width) / 2. + EPS
        })
}

/// Electrical or physical changes invalidate a computation. A new schematic
/// symbol pose can reuse it, but always needs a new revision-checked ticket.
pub fn layout_key(p: &ProjectSnapshot) -> DomainResult<String> {
    use sha2::{Digest, Sha256};
    let bytes = serde_json::to_vec(&(
        &p.board,
        &p.definitions,
        &p.components,
        &p.nets,
        &p.traces,
        &p.vias,
    ))
    .map_err(|e| e.to_string())?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}
