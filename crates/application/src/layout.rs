//! Compare physically routed candidates on immutable snapshots. Only a
//! revision-checked application may turn the result into a document edit.
use crate::{placement, routing};
use gen_domain::{checks, commands::validate_project, pcb, *};
use std::{
    cmp::Ordering,
    collections::BTreeSet,
    sync::atomic::{AtomicBool, Ordering::Relaxed},
};

struct Evaluation {
    metrics: PcbMetrics,
    local_penalty: usize,
    airwires: Vec<Airwire>,
    open_copper: Vec<OpenCopper>,
    diagnostics: Vec<Diagnostic>,
    lost: Vec<String>,
}
impl Evaluation {
    fn new(p: &ProjectSnapshot) -> Self {
        let checks::BoardCheck {
            diagnostics,
            airwires,
            open_copper,
        } = checks::board_check(p);
        let pending: BTreeSet<_> = airwires.iter().map(|w| w.net_id.clone()).collect();
        let metrics = PcbMetrics {
            errors: diagnostics.iter().filter(|d| d.severity == "error").count(),
            unrouted_nets: pending.into_iter().collect(),
            missing_connections: airwires.len(),
            airwire_length_mm: airwires
                .iter()
                .filter_map(|w| {
                    let from = catalog::pin_position(p, &w.from)?;
                    let to = catalog::pin_position(p, &w.to)?;
                    Some(checks::distance(from, to))
                })
                .fold(0., |sum, length| sum + length),
            length_mm: p
                .traces
                .iter()
                .flat_map(|t| t.points.windows(2))
                .map(|s| checks::distance(s[0], s[1]))
                .fold(0., |sum, length| sum + length),
            vias: p.vias.len(),
            bends: p
                .traces
                .iter()
                .map(|t| t.points.len().saturating_sub(2))
                .sum(),
        };
        Self {
            metrics,
            local_penalty: placement::local_penalty(p),
            airwires,
            open_copper,
            diagnostics,
            lost: Vec::new(),
        }
    }

    fn candidate(p: &ProjectSnapshot, original: &ProjectSnapshot) -> Self {
        let mut result = Self::new(p);
        result.lost = lost_connections(original, p, &result.metrics.unrouted_nets);
        result
    }
}
// A lower count of pending nets can mask the loss of a working connection
// on another net, or even within another branch of the same net. Candidates
// preserve the netlist and its pin order, so compare partitions by pin index.
fn lost_connections(
    original: &ProjectSnapshot,
    next: &ProjectSnapshot,
    pending: &[String],
) -> Vec<String> {
    let mut lost = Vec::new();
    for net in original
        .nets
        .iter()
        .filter(|n| pending.binary_search(&n.id).is_ok())
    {
        let previous = pcb::CopperGraph::new(original, net);
        if !previous.islands.iter().any(|g| g.pads.len() > 1) {
            continue;
        }
        let current = pcb::CopperGraph::new(next, net);
        let mut group = vec![0; net.nodes.len()];
        for (i, island) in current.islands.iter().enumerate() {
            for &pin in &island.pads {
                group[pin] = i
            }
        }
        if previous.islands.iter().any(|g| {
            g.pads
                .windows(2)
                .any(|pair| group[pair[0]] != group[pair[1]])
        }) {
            lost.push(net.name.clone());
        }
    }
    lost
}

fn rank(e: &Evaluation) -> (usize, usize, usize, usize, usize, usize, usize, usize) {
    let m = &e.metrics;
    (
        m.errors,
        e.lost.len(),
        m.missing_connections,
        m.unrouted_nets.len(),
        e.open_copper.len(),
        routing::routing_cost(m.length_mm, m.vias, m.bends) + e.local_penalty,
        m.vias,
        m.bends,
    )
}

pub fn commands(preview: &PcbLayoutPreview) -> Vec<ProjectCommand> {
    let mut changes: Vec<_> = preview
        .poses
        .iter()
        .map(|pose| ProjectCommand::SetComponentPose {
            id: pose.id.clone(),
            position: pose.position,
            rotation: pose.rotation,
        })
        .collect();
    if preview.mode != PcbLayoutMode::Placement {
        changes.push(ProjectCommand::ReplaceRouting {
            traces: preview.traces.clone(),
            vias: preview.vias.clone(),
        });
    }
    changes
}

fn moved(p: &ProjectSnapshot, next: &ProjectSnapshot) -> Vec<PcbPose> {
    p.components
        .iter()
        .zip(&next.components)
        .filter(|(a, b)| a.position != b.position || a.rotation != b.rotation)
        .map(|(_, b)| PcbPose {
            id: b.id.clone(),
            position: b.position,
            rotation: b.rotation,
        })
        .collect()
}

pub fn preview(
    p: &ProjectSnapshot,
    mode: PcbLayoutMode,
    copper: CopperPolicy,
    cancel: &AtomicBool,
) -> DomainResult<PcbLayoutPreview> {
    validate_project(p)?;
    if cancel.load(Relaxed) {
        return Err("Optimisation annulée.".into());
    }
    if !pcb::within_capacity(p) {
        return Err("Aperçu limité à 512 composants, 2 000 segments et 2 000 vias.".into());
    }
    if mode == PcbLayoutMode::Placement && copper == CopperPolicy::Reroute {
        return Err("Le recalcul intégral nécessite le routage.".into());
    }
    let mut warnings = Vec::new();
    if mode == PcbLayoutMode::Placement && p.components.len() > 256 {
        return Err("Le placement interactif accepte jusqu’à 256 composants.".into());
    }
    let before = Evaluation::new(p).metrics;
    let mut base = p.clone();
    if copper == CopperPolicy::Reroute {
        if !p.traces.is_empty() || !p.vias.is_empty() {
            warnings.push(format!(
                "Ce recalcul remplacera {} pistes et {} vias après validation.",
                p.traces.len(),
                p.vias.len()
            ));
        }
        base.traces.clear();
        base.vias.clear();
    }
    let mut best = routing::route(&base, cancel)?;
    let mut evaluation = Evaluation::candidate(&best, p);
    if mode != PcbLayoutMode::Routing && p.components.len() > 256 {
        warnings.push("Au-delà de 256 composants, seul le routage a été calculé.".into());
    } else if mode != PcbLayoutMode::Routing {
        use placement::Strategy::*;
        for strategy in [Compact, Topology, WideChannels, Spaced, LocalRails] {
            if strategy == WideChannels
                && evaluation.metrics.errors == 0
                && evaluation.airwires.is_empty()
                && evaluation.open_copper.is_empty()
            {
                continue;
            }
            if matches!(strategy, Spaced | LocalRails) && p.components.len() > 48 {
                break;
            }
            if strategy == LocalRails && !p.nets.iter().any(|n| n.nodes.len() > 3) {
                continue;
            }
            let candidate = placement::candidate(&base, strategy, cancel)?;
            if candidate.components == base.components || candidate.components == best.components {
                continue;
            }
            let routed = routing::route(&candidate, cancel)?;
            let trial = Evaluation::candidate(&routed, p);
            let ordering = rank(&trial)
                .cmp(&rank(&evaluation))
                .then_with(|| moved(p, &routed).len().cmp(&moved(p, &best).len()));
            if ordering == Ordering::Less {
                best = routed;
                evaluation = trial;
            }
        }
    }
    if cancel.load(Relaxed) {
        return Err("Optimisation annulée.".into());
    }
    if mode == PcbLayoutMode::Placement {
        best.traces.clone_from(&p.traces);
        best.vias.clone_from(&p.vias);
        evaluation = Evaluation::candidate(&best, p);
    }
    let poses = moved(p, &best);
    let unchanged = poses.is_empty() && best.traces == p.traces && best.vias == p.vias;
    let regressed = !evaluation.lost.is_empty()
        || evaluation.metrics.unrouted_nets.len() > before.unrouted_nets.len()
        || evaluation.metrics.missing_connections > before.missing_connections;
    warnings.extend(
        evaluation
            .diagnostics
            .iter()
            .filter(|d| {
                matches!(
                    d.code.as_str(),
                    "drc.antenna"
                        | "drc.dangling"
                        | "drc.floating-copper"
                        | "drc.via-isolated"
                        | "drc.via-in-pad"
                )
            })
            .map(|d| d.message.clone()),
    );
    if evaluation.metrics.errors != 0 {
        warnings.push("Corrigez les erreurs signalées avant d’appliquer cet aperçu.".into());
    } else if regressed {
        warnings.push(format!(
            "Le recalcul interromprait des liaisons existantes ({}). La proposition est bloquée.",
            evaluation.lost.join(", ")
        ));
    } else if !evaluation.airwires.is_empty() && mode != PcbLayoutMode::Placement {
        warnings.push(format!("Routage partiel. {} liaison(s) restent à réaliser. Vérifiez l’espace disponible et les verrouillages.",evaluation.airwires.len()));
    } else if unchanged {
        warnings.push("Aucune modification utile avec les contraintes actuelles.".into());
    }
    let applicable = !unchanged && evaluation.metrics.errors == 0 && !regressed;
    Ok(PcbLayoutPreview {
        id: String::new(),
        revision: p.revision,
        board_id: p
            .assembly
            .as_ref()
            .map_or_else(|| "main".to_string(), |a| a.active.clone()),
        mode,
        copper,
        before,
        after: evaluation.metrics,
        poses,
        silkscreen: pcb::silkscreen(&best)?,
        traces: best.traces,
        vias: best.vias,
        airwires: evaluation.airwires,
        open_copper: evaluation.open_copper,
        diagnostics: evaluation.diagnostics,
        warnings,
        applicable,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equal_counts_do_not_allow_losing_a_connected_branch() {
        let mut p = generator::demo(&catalog::builtin_catalog());
        let signal = p.nets.iter().find(|n| n.id == "gate-net").unwrap().clone();
        let endpoints: Vec<_> = signal
            .nodes
            .iter()
            .map(|n| pcb::node_pad(&p, n).unwrap().center)
            .collect();
        p.traces.push(Trace {
            id: "partial".into(),
            net_id: signal.id.clone(),
            layer: "F.Cu".into(),
            width: 0.35,
            points: endpoints[..2].to_vec(),
        });
        let mut changed = p.clone();
        changed.traces[0].points = endpoints[1..].to_vec();
        let before = Evaluation::new(&p);
        let after = Evaluation::candidate(&changed, &p);
        assert_eq!(
            before.metrics.missing_connections,
            after.metrics.missing_connections
        );
        assert_eq!(before.metrics.unrouted_nets, after.metrics.unrouted_nets);
        assert_eq!(after.lost, vec![signal.name]);
        changed.traces[0].points = endpoints;
        assert!(Evaluation::candidate(&changed, &p).lost.is_empty());
    }
}
