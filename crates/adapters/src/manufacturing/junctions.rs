use gen_domain::{Point, ProjectSnapshot, Trace, checks, pcb};
use std::collections::BTreeMap;

// KiCad stores individual segments. A short branch ending in the middle
// of a track can be reported as dangling if its matching endpoint is absent.
// Only split at existing vertices of this net and layer, preserving geometry,
// the document's trace identifiers and the original direction of each run.
#[derive(Default)]
pub(super) struct Junctions<'a>(BTreeMap<(&'a str, u8), Vec<Point>>);

fn same_nm(a: Point, b: Point) -> bool {
    let nm = |x: f64| (x * 1_000_000.).round();
    nm(a.x) == nm(b.x) && nm(a.y) == nm(b.y)
}

impl<'a> Junctions<'a> {
    pub(super) fn new(p: &'a ProjectSnapshot) -> Self {
        let mut vertices = Self::default();
        for t in &p.traces {
            vertices
                .0
                .entry((&t.net_id, pcb::layer_mask(&t.layer)))
                .or_default()
                .extend_from_slice(&t.points);
        }
        for via in &p.vias {
            for side in [pcb::FRONT, pcb::BACK] {
                vertices
                    .0
                    .entry((&via.net_id, side))
                    .or_default()
                    .push(via.position);
            }
        }
        for points in vertices.0.values_mut() {
            points.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
            points.dedup();
        }
        vertices
    }

    pub(super) fn path(&self, t: &Trace) -> Vec<Point> {
        let vertices = &self.0[&(t.net_id.as_str(), pcb::layer_mask(&t.layer))];
        let mut points = Vec::with_capacity(t.points.len());
        let Some(&first) = t.points.first() else {
            return points;
        };
        points.push(first);
        for pair in t.points.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            if same_nm(a, b) {
                continue;
            }
            let bounds = pcb::Bounds::segment(a, b, pcb::EPS);
            let start = vertices.partition_point(|v| v.x < bounds.min.x);
            let end = vertices.partition_point(|v| v.x <= bounds.max.x);
            let offset = points.len();
            points.extend(vertices[start..end].iter().copied().filter(|&v| {
                v.y >= bounds.min.y
                    && v.y <= bounds.max.y
                    && !same_nm(v, a)
                    && !same_nm(v, b)
                    && checks::point_segment_distance(v, a, b) <= pcb::EPS
            }));
            points[offset..]
                .sort_by(|&u, &v| checks::distance(u, a).total_cmp(&checks::distance(v, a)));
            points.push(b);
        }
        points.dedup_by(|a, b| same_nm(*a, *b));
        points
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gen_domain::{Via, catalog::builtin_catalog, generator};
    #[test]
    fn split_only_at_collinear_same_layer_junctions_and_plated_vias() {
        let mut p = generator::demo(&builtin_catalog());
        let at = |x, y| Point { x, y };
        let track = |id: &str, net: &str, layer: &str, points: Vec<Point>| Trace {
            id: id.into(),
            net_id: net.into(),
            layer: layer.into(),
            points,
            width: 0.8,
        };
        p.traces = vec![
            track(
                "rail",
                "vin",
                "F.Cu",
                vec![at(60., 40.), at(40., 40.), at(40., 20.)],
            ),
            track("tap", "vin", "F.Cu", vec![at(56., 40.), at(55.7, 40.3)]),
            track("tap2", "vin", "F.Cu", vec![at(40., 32.), at(45., 32.)]),
            track("rear", "vin", "B.Cu", vec![at(50., 40.), at(52., 42.)]),
            track("other", "ground", "F.Cu", vec![at(40., 25.), at(48., 25.)]),
        ];
        p.vias = vec![Via {
            id: "v".into(),
            net_id: "vin".into(),
            position: at(43., 40.),
            diameter: 0.8,
            drill: 0.4,
        }];
        let vertices = Junctions::new(&p);
        assert_eq!(
            vertices.path(&p.traces[0]),
            vec![
                at(60., 40.),
                at(56., 40.),
                at(43., 40.),
                at(40., 40.),
                at(40., 32.),
                at(40., 20.)
            ]
        );
        assert_eq!(p.traces[0].points.len(), 3);
        assert_eq!(vertices.path(&p.traces[3]), p.traces[3].points);
    }
}
