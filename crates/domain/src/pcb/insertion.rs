use super::*;
use std::collections::BTreeSet;

/// Local geometry is built once per orientation, then translated when testing
/// candidate positions. A body can overhang a track but its pads must stay clear.
pub struct Footprint {
    pub bounds: Bounds,
    pub pads: Vec<Pad>,
    keepout: Option<Shape>,
}
impl Footprint {
    pub fn new(d: &ComponentDefinition, angle: f64) -> Self {
        let pads: Vec<_> = d
            .pins
            .iter()
            .map(|pin| pad(d, pin, Point::default(), angle))
            .collect();
        Self {
            bounds: footprint(d, angle),
            pads,
            keepout: antenna_keepout(d, angle),
        }
    }
    pub fn clears_copper(&self, p: &ProjectSnapshot, at: Point) -> bool {
        if p.traces.is_empty() && p.vias.is_empty() {
            return true;
        }
        self.keepout
            .is_none_or(|s| clears_copper(p, s.at(at), BOTH))
            && self
                .pads
                .iter()
                .all(|pad| clears_copper(p, pad.shape.at(at), pad.layers))
    }
}

pub fn clears_copper(p: &ProjectSnapshot, shape: Shape, layers: u8) -> bool {
    p.traces.iter().all(|t| {
        layers & layer_mask(&t.layer) == 0
            || t.points
                .windows(2)
                .all(|s| shape.segment_gap(s[0], s[1]) + EPS >= t.width / 2. + p.board.clearance)
    }) && p.vias.iter().all(|v| {
        shape.segment_gap(v.position, v.position) + EPS >= v.diameter / 2. + p.board.clearance
    })
}

/// Candidate coordinates follow the actual footprint and obstacle edges. This
/// finds narrow gaps missed by a fixed scan, even for an off-centre footprint.
pub fn find_space(
    board: &Board,
    moving: &[Bounds],
    occupied: &[Bounds],
    preferred: Point,
    gap: f64,
    extra: impl Fn(Point) -> bool,
) -> Option<Point> {
    search(board, moving, occupied, preferred, gap, Slide::Free, extra)
}

#[derive(Clone, Copy, PartialEq)]
enum Slide {
    Free,
    Horizontal,
    Vertical,
}

fn search(
    board: &Board,
    moving: &[Bounds],
    occupied: &[Bounds],
    preferred: Point,
    gap: f64,
    slide: Slide,
    extra: impl Fn(Point) -> bool,
) -> Option<Point> {
    let holes = mounting_holes(board);
    let fits = |at: Point| {
        moving.iter().all(|area| {
            let area = area.at(at);
            area.inside(board, gap)
                && area.clear_of_holes(&holes, gap)
                && occupied.iter().all(|o| !area.overlaps(*o, gap))
        })
    };
    let mut blocked_by_extra = false;
    let mut valid = |at: Point| {
        fits(at) && {
            let ok = extra(at);
            blocked_by_extra |= !ok;
            ok
        }
    };
    if valid(preferred) {
        return Some(preferred);
    }
    let mut xs = vec![preferred.x];
    let mut ys = vec![preferred.y];
    for f in moving {
        xs.extend([gap - f.min.x, board.width - gap - f.max.x]);
        ys.extend([gap - f.min.y, board.height - gap - f.max.y]);
        for r in occupied
            .iter()
            .copied()
            .chain(holes.iter().map(|&h| Bounds::segment(h, h, HOLE_RADIUS)))
        {
            xs.extend([r.max.x + gap - f.min.x, r.min.x - gap - f.max.x]);
            ys.extend([r.max.y + gap - f.min.y, r.min.y - gap - f.max.y]);
        }
        if xs.len() > 8192 {
            break;
        }
    }
    let order = |coords: &mut Vec<f64>, target: f64| {
        coords.sort_by(|a, b| {
            (a - target)
                .abs()
                .total_cmp(&(b - target).abs())
                .then(a.total_cmp(b))
        });
        coords.dedup_by(|a, b| (*a - *b).abs() < EPS);
    };
    if slide == Slide::Vertical {
        xs.truncate(1);
    } else {
        order(&mut xs, preferred.x);
    }
    if slide == Slide::Horizontal {
        ys.truncate(1);
    } else {
        order(&mut ys, preferred.y);
    }
    // Enumerate the nearest pairs first, without forming the Cartesian product.
    let mut best = None;
    let mut score = f64::INFINITY;
    let mut budget = 50_000;
    for &y in &ys {
        if (y - preferred.y).abs() >= score {
            break;
        }
        for &x in &xs {
            let at = Point { x, y };
            let cost = distance(preferred, at);
            if cost >= score {
                break;
            }
            if valid(at) {
                best = Some(at);
                score = cost;
                break;
            }
            budget -= 1;
            if budget == 0 {
                return best;
            }
        }
    }
    // The edges of neighbouring bodies cannot predict all the free regions
    // between tracks. Only sample the interior if a geometric fit was vetoed
    // by the extra predicate (typically copper, or a hot-component keepout).
    if best.is_none() && blocked_by_extra {
        let mut envelope = *moving.first()?;
        for &area in &moving[1..] {
            envelope.include(area);
        }
        let left = gap - envelope.min.x;
        let top = gap - envelope.min.y;
        let width = board.width - gap - envelope.max.x - left;
        let height = board.height - gap - envelope.max.y - top;
        for cells in [2, 4, 8, 16, 32] {
            let samples = |fixed, origin, start, length| {
                if fixed {
                    return vec![origin];
                }
                (0..cells)
                    .map(|i| start + (i as f64 + 0.5) * length / cells as f64)
                    .collect()
            };
            let xs = samples(slide == Slide::Vertical, preferred.x, left, width);
            let ys = samples(slide == Slide::Horizontal, preferred.y, top, height);
            for &x in &xs {
                for &y in &ys {
                    let at = Point { x, y };
                    let cost = distance(preferred, at);
                    if cost < score && fits(at) && extra(at) {
                        score = cost;
                        best = Some(at);
                    }
                }
            }
            if best.is_some() {
                break;
            }
        }
    }
    best
}

pub fn occupied(p: &ProjectSnapshot, exclude: &BTreeSet<String>) -> Vec<Bounds> {
    p.components
        .iter()
        .filter(|c| !exclude.contains(&c.id))
        .filter_map(|c| {
            Some(footprint(definition(p, &c.definition_id).ok()?, c.rotation).at(c.position))
        })
        .collect()
}

// On new insertions only, aim the model's mating face outwards. Screw
// terminals and the DevKitC face local +Y, while the Pico USB faces -Y.
// Vertical headers can also sit along an edge. Battery holders are top-fed.
fn edge_insertion(
    p: &ProjectSnapshot,
    d: &ComponentDefinition,
    taken: &[Bounds],
    center: Point,
) -> Option<(Point, f64)> {
    let turns = if pico(d) {
        2
    } else if matches!(d.kind.as_str(), "source" | "source_ac" | "current_source")
        || d.package.as_ref().is_some_and(|p| p.family == "devkitc-v4")
        || d.kind == "connector"
            && !d.id.starts_with("holder-")
            && !d.id.starts_with("connector-battery-9v")
    {
        0
    } else {
        return None;
    };
    for gap in [p.board.clearance + 1., p.board.clearance] {
        for turn in 0..4 {
            let angle = f64::from(turn) * 90.;
            let f = Footprint::new(d, angle);
            let mut at = center;
            let side = (turn + turns) % 4;
            let slide = if side % 2 == 0 {
                Slide::Horizontal
            } else {
                Slide::Vertical
            };
            match side {
                0 => at.y = p.board.height - gap - f.bounds.max.y,
                1 => at.x = gap - f.bounds.min.x,
                2 => at.y = gap - f.bounds.min.y,
                _ => at.x = p.board.width - gap - f.bounds.max.x,
            }
            if let Some(pos) = search(&p.board, &[f.bounds], taken, at, gap, slide, |pos| {
                f.clears_copper(p, pos)
            }) {
                return Some((pos, angle));
            }
        }
    }
    None
}

pub fn insertion(
    p: &ProjectSnapshot,
    d: &ComponentDefinition,
    exclude: &BTreeSet<String>,
) -> DomainResult<(Point, f64)> {
    let taken = occupied(p, exclude);
    let at = Point {
        x: p.board.width / 2.,
        y: p.board.height / 2.,
    };
    if let Some(placement) = edge_insertion(p, d, &taken, at) {
        return Ok(placement);
    }
    for margin in [1.0, 0.] {
        for angle in [0., 90., 180., 270.] {
            let f = Footprint::new(d, angle);
            if let Some(pos) = find_space(
                &p.board,
                &[f.bounds],
                &taken,
                at,
                p.board.clearance + margin,
                |pos| f.clears_copper(p, pos),
            ) {
                return Ok((pos, angle));
            }
        }
    }
    Err(format!(
        "Aucun emplacement libre pour {}. Agrandissez la carte ou déplacez des composants.",
        d.name
    ))
}

pub fn duplicate_offset(
    p: &ProjectSnapshot,
    parts: &[ComponentInstance],
    preferred: Point,
) -> DomainResult<Point> {
    let taken = occupied(p, &BTreeSet::new());
    let mut shapes = Vec::new();
    let mut moving = Vec::new();
    for c in parts {
        let f = Footprint::new(definition(p, &c.definition_id)?, c.rotation);
        moving.push(f.bounds.at(c.position));
        shapes.push(f);
    }
    find_space(
        &p.board,
        &moving,
        &taken,
        preferred,
        p.board.clearance,
        |delta| {
            shapes
                .iter()
                .zip(parts)
                .all(|(f, c)| f.clears_copper(p, translate(c.position, delta)))
        },
    )
    .ok_or(
        "Aucun espace libre pour dupliquer ce groupe en conservant ses positions relatives.".into(),
    )
}

/// Templates describe a schematic independently of their physical scale.
/// Keep valid positions intact. Reserve large, fixed footprints first.
pub fn fit_template(p: &mut ProjectSnapshot) -> DomainResult<()> {
    let mut order = Vec::new();
    for (i, c) in p.components.iter().enumerate() {
        let d = definition(p, &c.definition_id)?;
        let b = footprint(d, c.rotation);
        order.push((i, locked(c, d), (b.max.x - b.min.x) * (b.max.y - b.min.y)));
    }
    order.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.total_cmp(&a.2)));
    let mut taken = Vec::new();
    for (i, _, _) in order {
        let c = &p.components[i];
        let d = definition(p, &c.definition_id)?;
        let mut placement = None;
        for angle in [c.rotation, (c.rotation + 90.) % 360.] {
            let b = footprint(d, angle);
            if let Some(pos) = find_space(
                &p.board,
                &[b],
                &taken,
                c.position,
                p.board.clearance + 0.5,
                |_| true,
            ) {
                placement = Some((pos, angle, b.at(pos)));
                break;
            }
        }
        let (position, rotation, bounds) = placement.ok_or_else(|| {
            format!(
                "Pas de place pour {}. Augmentez les dimensions du gabarit.",
                c.reference
            )
        })?;
        p.components[i].position = position;
        p.components[i].rotation = rotation;
        taken.push(bounds);
    }
    Ok(())
}
