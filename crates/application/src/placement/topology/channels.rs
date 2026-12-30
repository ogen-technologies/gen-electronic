//! Soft corridors for switch stages between a fixed control and load.
use super::*;

// A switch transistor can sit between two fixed parts even when a series
// resistor separates its control pin from the driver. Look through that
// resistor so adjacent channels don't all collapse onto their loads.
#[derive(Clone, Copy)]
pub(super) struct Channel {
    gate: usize,
    input: Point,
    target: Point,
    horizontal: bool,
    pitch: f64,
}

fn channel(layout: &Layout, i: usize) -> Option<Channel> {
    let part = &layout.parts[i];
    if part.fixed || !matches!(part.def.kind.as_str(), "mosfet" | "bjt") {
        return None;
    }
    let terminal = |pin: &str| {
        let pin = part.def.pins.iter().position(|p| p.id == pin)?;
        let &n = part
            .incident
            .iter()
            .find(|&&n| layout.nets[n].iter().any(|t| t.part == i && t.pin == pin))?;
        Some((pin, n))
    };
    let anchor = |n: usize| {
        let net = &layout.nets[n];
        if net.len() != 2 {
            return None;
        }
        let &t = net.iter().find(|t| layout.parts[t.part].fixed)?;
        let d = layout.parts[t.part].def;
        let pin = &d.pins[t.pin];
        (!supply_pin(d, pin)).then(|| layout.pin(t))
    };
    let (gate, control) = terminal("1")?;
    let output = anchor(terminal("2")?.1)?;
    let input = anchor(control).or_else(|| {
        layout.nets[control].iter().find_map(|t| {
            let r = &layout.parts[t.part];
            if r.def.kind != "resistor" || r.fixed {
                return None;
            }
            r.incident
                .iter()
                .find(|&&n| n != control)
                .and_then(|&n| anchor(n))
        })
    })?;
    let dx = input.x - output.x;
    let dy = input.y - output.y;
    let horizontal = dx.abs() >= dy.abs();
    let target = if horizontal {
        Point {
            x: output.x + dx / 3.,
            y: output.y,
        }
    } else {
        Point {
            x: output.x,
            y: output.y + dy / 3.,
        }
    };
    // Reserve room on the driver side for a pair of rows of gate passives.
    let long_side = |part: &Part| {
        let b = part.shapes[0].bounds;
        (b.max.x - b.min.x).max(b.max.y - b.min.y) + layout.margin
    };
    let mut passives: Vec<_> = layout.nets[control]
        .iter()
        .map(|t| &layout.parts[t.part])
        .filter(|part| matches!(part.def.kind.as_str(), "resistor" | "capacitor"))
        .map(long_side)
        .collect();
    passives.sort_by(|a, b| b.total_cmp(a));
    let pitch = long_side(part) + passives.iter().step_by(2).sum::<f64>();
    Some(Channel {
        gate,
        input,
        target,
        horizontal,
        pitch,
    })
}

// If two output banks face the same direction, leave a corridor for the
// gate components of the outer bank. This is a soft target, never a lock.
pub(super) fn channels(layout: &Layout) -> Vec<Option<Channel>> {
    let mut result: Vec<Option<Channel>> = vec![None; layout.parts.len()];
    let mut banks: Vec<_> = (0..layout.parts.len())
        .filter_map(|i| channel(layout, i).map(|g| (i, g)))
        .collect();
    banks.sort_by(|(_, a), (_, b)| {
        let length = |g: &Channel| {
            if g.horizontal {
                (g.target.x - g.input.x).abs()
            } else {
                (g.target.y - g.input.y).abs()
            }
        };
        length(b).total_cmp(&length(a))
    });
    for (i, mut g) in banks {
        for prev in result.iter().flatten() {
            if prev.horizontal != g.horizontal {
                continue;
            }
            let (a, row) = g.axes(g.target);
            let start = g.axes(g.input).0;
            let (b, other) = g.axes(prev.target);
            if (row - other).abs() <= layout.margin
                && (a - b).abs() < prev.pitch
                && (start - b).abs() > prev.pitch + g.pitch
            {
                g.target = g.point(b + (start - b).signum() * prev.pitch, row);
            }
        }
        result[i] = Some(g);
    }
    result
}

impl Channel {
    // Decompose into distances along and across the signal flow.
    fn axes(self, p: Point) -> (f64, f64) {
        if self.horizontal {
            (p.x, p.y)
        } else {
            (p.y, p.x)
        }
    }
    fn point(self, along: f64, across: f64) -> Point {
        if self.horizontal {
            Point {
                x: along,
                y: across,
            }
        } else {
            Point {
                x: across,
                y: along,
            }
        }
    }

    pub(super) fn penalty(self, f: &Footprint, at: Point) -> f64 {
        let gate = translate(at, f.pads[self.gate].center);
        let off_axis = self.axes(gate).1 - self.axes(at).1;
        1.8 * estimate(gate, self.input) + 2.5 * estimate(at, self.target) + 2. * off_axis.abs()
    }

    pub(super) fn visit(self, b: Bounds, gap: f64, mut consider: impl FnMut(Point)) {
        let (left, top) = self.axes(b.min);
        let (right, bottom) = self.axes(b.max);
        let (target, across) = self.axes(self.target);
        for step in [0., -0.5, 0.5, -1., 1.] {
            let along = (2. * (target + step * (right - left + gap))).round() / 2.;
            consider(self.point(along, across));
            if step == 0. {
                for sign in [-1., 1.] {
                    let rise = sign * (bottom - top + gap) * 0.5;
                    consider(grid(self.point(along, across + rise)));
                }
            }
        }
    }
}
