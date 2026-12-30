//! Shared local reference positions for PCB drawing, 3D and KiCad. A missing
//! reference belongs on the fabrication drawing only, never on a solder pad.
use crate::{
    catalog::mounting_holes,
    pcb::{self, Bounds},
    *,
};
use std::collections::BTreeMap;

pub fn silkscreen(p: &ProjectSnapshot) -> DomainResult<BTreeMap<String, Point>> {
    references(&p.board, &p.components, &p.definitions, &p.vias)
}

pub fn silkscreens(p: &ProjectSnapshot) -> BTreeMap<String, BTreeMap<String, Point>> {
    let mut result = BTreeMap::new();
    if let Some(a) = &p.assembly {
        for d in &a.designs {
            if d.components.len() <= 512 && d.vias.len() <= 2000 {
                result.insert(
                    d.id.clone(),
                    references(&d.board, &d.components, &d.definitions, &d.vias)
                        .unwrap_or_default(),
                );
            }
        }
    }
    if p.components.len() <= 512 && p.vias.len() <= 2000 {
        let board_id = p
            .assembly
            .as_ref()
            .map_or_else(|| "main".to_owned(), |a| a.active.clone());
        result.insert(board_id, silkscreen(p).unwrap_or_default());
    }
    result
}

/// Keep the dimensioned package outline on the fabrication drawing. A printed
/// rectangle through an exposed pad is not a usable silkscreen. Reference text
/// gets the nearest readable free space, in board coordinates, outside bodies.
fn references(
    board: &Board,
    components: &[ComponentInstance],
    definitions: &[ComponentDefinition],
    vias: &[Via],
) -> DomainResult<BTreeMap<String, Point>> {
    let mut occupied = vec![];
    let mut targets = vec![];
    for c in components {
        let d = definitions
            .iter()
            .find(|d| d.id == c.definition_id)
            .ok_or_else(|| format!("Définition inconnue : {}", c.definition_id))?;
        let area = pcb::footprint(d, c.rotation).at(c.position);
        targets.push((c, area));
        occupied.push(area);
    }
    for v in vias {
        occupied.push(Bounds::segment(v.position, v.position, v.diameter / 2.));
    }
    let holes = mounting_holes(board);
    let mut marks = BTreeMap::new();
    targets.sort_by_key(|(c, _)| std::cmp::Reverse(c.reference.len()));
    for (c, b) in targets {
        // Conservative extents for KiCad's 1 mm stroke font, including its
        // ascenders. Prefer the long edges over a distant or ambiguous label.
        let dx = 0.6 * c.reference.chars().count() as f64 + 0.2;
        let dy = 0.85;
        let x = (b.min.x + b.max.x) / 2.;
        let y = (b.min.y + b.max.y) / 2.;
        let mut options = vec![];
        for gap in [0.45, 1.35, 2.25] {
            for shift in [0.0_f64, 1.5, -1.5, 3., -3.] {
                if shift.abs() <= (b.max.x - b.min.x) / 2. {
                    for cy in [b.min.y - gap - dy, b.max.y + gap + dy] {
                        options.push(Point {
                            x: x + shift,
                            y: cy,
                        });
                    }
                }
                if shift.abs() <= (b.max.y - b.min.y) / 2. {
                    for cx in [b.max.x + gap + dx, b.min.x - gap - dx] {
                        options.push(Point {
                            x: cx,
                            y: y + shift,
                        });
                    }
                }
            }
        }
        options.sort_by(|&a, &b| {
            checks::distance(a, c.position).total_cmp(&checks::distance(b, c.position))
        });
        for pos in options {
            let r = Bounds {
                min: Point {
                    x: pos.x - dx,
                    y: pos.y - dy,
                },
                max: Point {
                    x: pos.x + dx,
                    y: pos.y + dy,
                },
            };
            if r.inside(board, 0.35)
                && r.clear_of_holes(&holes, 0.35)
                && occupied.iter().all(|other| !r.overlaps(*other, 0.3))
            {
                occupied.push(r);
                marks.insert(
                    c.id.clone(),
                    pcb::rotate(
                        Point {
                            x: pos.x - c.position.x,
                            y: pos.y - c.position.y,
                        },
                        -c.rotation,
                    ),
                );
                break;
            }
        }
    }
    Ok(marks)
}
