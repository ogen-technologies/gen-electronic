use super::*;
use gen_domain::{Net, ProjectSnapshot, Trace, document};

fn point(x: f64, y: f64) -> Point {
    Point { x, y }
}

fn board(runs: &[(Point, Point)]) -> ProjectSnapshot {
    let mut p = document::empty("pcb".into(), "test".into(), 80., 40.);
    for (i, &(a, b)) in runs.iter().enumerate() {
        p.traces.push(Trace {
            id: format!("track-{i}"),
            net_id: "guard".into(),
            layer: "F.Cu".into(),
            width: 0.25,
            points: vec![a, b],
        });
    }
    p
}

fn space(p: &ProjectSnapshot) -> Space {
    Space::new(
        p,
        &Net {
            id: "signal".into(),
            name: "S".into(),
            nodes: vec![],
        },
        0.35,
    )
}

fn assert_legal(space: &Space, path: &Path) {
    let mut drilled = vec![];
    for segment in path.windows(2) {
        let ((a, layer), (b, next)) = (segment[0], segment[1]);
        if layer != next {
            assert_eq!(a, b);
            assert!(space.clear(a, a, BOTH));
            assert!(
                drilled
                    .iter()
                    .all(|&p| distance(p, a) + EPS >= space.via_spacing())
            );
            drilled.push(a);
            continue;
        }
        let (x, y) = ((a.x - b.x).abs(), (a.y - b.y).abs());
        assert!(
            x.max(y) > EPS && (x.min(y) < EPS || (x - y).abs() < EPS),
            "{path:?}"
        );
        assert!(space.clear(a, b, layer));
    }
}

#[test]
fn smooth_bypasses_redundant_vias_but_respects_surface_mount_faces() {
    let a = point(12., 20.);
    let b = point(54., 20.);
    for (side, other) in [(FRONT, BACK), (BACK, FRONT)] {
        let mut p = board(&[(point(32., 0.5), point(32., 39.5))]);
        if side == BACK {
            p.traces[0].layer = "B.Cu".into();
        }
        let barrier = space(&p);
        let path = vec![
            (a, side),
            (point(22., 20.), side),
            (point(22., 20.), other),
            (point(43., 20.), other),
            (point(43., 20.), side),
            (b, side),
        ];
        assert_legal(&barrier, &path);
        for (start, end, count) in [
            (side, side, 2),
            (BOTH, side, 1),
            (side, BOTH, 1),
            (BOTH, BOTH, 0),
        ] {
            let result = smooth(&barrier, path.clone(), start, end);
            assert_legal(&barrier, &result);
            assert_eq!(result[0].0, a);
            assert_eq!(result.last().unwrap().0, b);
            assert_ne!(result[0].1 & start, 0);
            assert_ne!(result.last().unwrap().1 & end, 0);
            assert_eq!(
                result.windows(2).filter(|s| s[0].1 != s[1].1).count(),
                count,
                "{result:?}"
            );
        }
        let open = space(&board(&[]));
        assert_eq!(smooth(&open, path, side, side), vec![(a, side), (b, side)]);
    }
}

#[test]
fn off_grid_roundoff_does_not_create_zero_length_segments_or_move_vias() {
    let mut p = board(&[
        (point(27., 0.5), point(27., 39.5)),
        (point(47., 0.5), point(47., 39.5)),
    ]);
    p.traces[1].layer = "B.Cu".into();
    let space = space(&p);
    for offset in [0., 1e-10, -1e-10, 0.001, 0.127, 0.249_999_99] {
        for left in [FRONT, BACK, BOTH] {
            for right in [FRONT, BACK, BOTH] {
                let a = Endpoint {
                    at: point(10. + offset, 18. + offset),
                    layers: left,
                };
                let b = Endpoint {
                    at: point(65. - offset, 18. - offset),
                    layers: right,
                };
                let mut budget = Budget {
                    cancel: &AtomicBool::new(false),
                    remaining: 25_000,
                };
                let mut path =
                    find(&space, a, b, &mut budget, true, false).expect("two legal crossings");
                if distance(path[0].0, b.at) < EPS {
                    path.reverse();
                }
                assert_legal(&space, &path);
                assert!(distance(path[0].0, a.at) < EPS);
                assert!(distance(path.last().unwrap().0, b.at) < EPS);
                assert_ne!(path[0].1 & left, 0);
                assert_ne!(path.last().unwrap().1 & right, 0);
                for segment in path.windows(2) {
                    if segment[0].1 == segment[1].1 {
                        assert!(distance(segment[0].0, segment[1].0) > 1e-6, "{path:?}");
                    }
                }
            }
        }
    }
}

#[test]
fn narrow_off_grid_exit_survives_a_detour_beyond_the_guards() {
    // Both guards leave 0.25 mm each side of the 0.35 mm signal.
    // Its only legal centre line falls between the 0.25 mm grid rows.
    let p = board(&[
        (point(10., 9.575), point(28., 9.575)),
        (point(10., 10.675), point(28., 10.675)),
        (point(32., 7.), point(32., 14.)),
    ]);
    let space = space(&p);
    let start = Endpoint {
        at: point(13., 10.125),
        layers: FRONT,
    };
    let end = Endpoint {
        at: point(42., 10.125),
        layers: FRONT,
    };
    let cancel = AtomicBool::new(false);
    let route = || {
        find(
            &space,
            start,
            end,
            &mut Budget {
                cancel: &cancel,
                remaining: 7_000,
            },
            true,
            false,
        )
    };
    let path = route().expect("off-grid escape");
    assert_legal(&space, &path);
    assert!(path.iter().all(|&(_, l)| l == FRONT), "{path:?}");
    assert_eq!(Some(path), route());
    cancel.store(true, Ordering::Relaxed);
    assert!(route().is_none());
}

#[test]
fn opposite_faces_can_meet_on_the_same_off_grid_line() {
    let space = space(&board(&[]));
    let start = Endpoint {
        at: point(12.17, 10.17),
        layers: FRONT,
    };
    let end = Endpoint {
        at: point(30.17, 10.17),
        layers: BACK,
    };
    let mut budget = Budget {
        cancel: &AtomicBool::new(false),
        remaining: 100,
    };
    let path = find(&space, start, end, &mut budget, true, false).unwrap();
    assert_legal(&space, &path);
    assert_eq!(path.len(), 4, "{path:?}");
    assert!(path.iter().all(|(p, _)| p.y == start.at.y));
    assert_eq!(budget.remaining, 100);
}

#[test]
fn a_sealed_terminal_does_not_consume_the_budget_for_later_nets() {
    let a = point(30.3, 10.3);
    let b = point(31.7, 10.3);
    let c = point(31.7, 11.7);
    let d = point(30.3, 11.7);
    let space = space(&board(&[(a, b), (b, c), (c, d), (d, a)]));
    let start = Endpoint {
        at: point(10., 11.),
        layers: FRONT,
    };
    let end = Endpoint {
        at: point(31., 11.),
        layers: FRONT,
    };
    assert!(space.clear(end.at, end.at, FRONT));
    assert!(!space.clear(end.at, end.at, BOTH));
    let mut budget = Budget {
        cancel: &AtomicBool::new(false),
        remaining: 2_000,
    };
    assert!(find(&space, start, end, &mut budget, true, false).is_none());
    assert!(budget.remaining >= 1_000, "{}", budget.remaining);
}

#[test]
fn a_front_barrier_requires_two_separated_vias_and_a_clear_back_run() {
    let space = space(&board(&[(point(32., 0.5), point(32., 39.5))]));
    let start = Endpoint {
        at: point(15., 20.),
        layers: FRONT,
    };
    let end = Endpoint {
        at: point(48., 20.),
        layers: FRONT,
    };
    let mut budget = Budget {
        cancel: &AtomicBool::new(false),
        remaining: 7_000,
    };
    let path = find(&space, start, end, &mut budget, true, false).unwrap();
    assert_legal(&space, &path);
    let vias: Vec<_> = path
        .windows(2)
        .filter_map(|s| (s[0].1 != s[1].1).then_some(s[0].0))
        .collect();
    assert_eq!(vias.len(), 2, "{path:?}");
    assert!(distance(vias[0], vias[1]) >= space.via_spacing() - EPS);
}

#[test]
fn chamfer_only_the_clear_part_of_an_obstructed_corner() {
    let space = space(&board(&[(point(12., 12.), point(12., 14.))]));
    let path = smooth(
        &space,
        vec![
            (point(10., 10.), FRONT),
            (point(15., 10.), FRONT),
            (point(15., 15.), FRONT),
        ],
        FRONT,
        FRONT,
    );
    assert_legal(&space, &path);
    assert_eq!(path.len(), 4);
    for turn in path.windows(3) {
        let (a, b, c) = (turn[0].0, turn[1].0, turn[2].0);
        assert!((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) > 0.);
    }
}
