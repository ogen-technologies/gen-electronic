use super::{Budget, Connection, Endpoint, Path, Space, search};
use gen_domain::{
    ProjectSnapshot,
    checks::distance,
    pcb::{CopperGraph, EPS},
};

/// A moved component can leave a chain of tracks whose ends were clipped.
/// Only reuse it between two pad groups and count the entire existing
/// length in the detour limit. Reject branches and changes of face.
pub(super) fn through_fragment(
    project: &ProjectSnapshot,
    graph: &CopperGraph,
    options: &[Connection],
    space: &Space,
    budget: &Budget,
) -> Option<[Path; 2]> {
    let mut best = None;
    let mut cost = f64::INFINITY;
    for group in graph
        .islands
        .iter()
        .filter(|g| g.pads.is_empty() && g.vias.is_empty() && !g.traces.is_empty())
        .take(16)
    {
        let [first, last] = group.open_ends.as_slice() else {
            continue;
        };
        let existing: f64 = group
            .traces
            .iter()
            .flat_map(|&t| project.traces[t].points.windows(2))
            .map(|w| distance(w[0], w[1]))
            .sum();
        for candidate in options.iter().take(128) {
            if budget.stopped() {
                return None;
            }
            let (a, b) = (candidate.a, candidate.b);
            // Bound the *complete* length, including the original fragment,
            // relative to the direct span between the two islands.
            let limit = 1.25 * distance(a.at, b.at) + 3.;
            for (entry, exit) in [(first, last), (last, first)] {
                if a.layers & entry.layer == 0 || b.layers & exit.layer == 0 {
                    continue;
                }
                let lower = distance(a.at, entry.at) + distance(exit.at, b.at);
                if lower + existing > limit || lower >= cost {
                    continue;
                }
                let Some(left) = search::direct(space, a, Endpoint::from(entry)) else {
                    continue;
                };
                let Some(right) = search::direct(space, Endpoint::from(exit), b) else {
                    continue;
                };
                let extra: f64 = [&left, &right]
                    .into_iter()
                    .flat_map(|path| path.windows(2))
                    .map(|w| distance(w[0].0, w[1].0))
                    .sum();
                if extra + existing > limit || extra + EPS >= cost {
                    continue;
                }
                cost = extra;
                best = Some([left, right]);
            }
        }
    }
    best
}
