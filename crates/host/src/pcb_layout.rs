//! Previews live only in the current runtime. The renderer can select a
//! ticket, never supply replacement copper or poses through the apply API.
use super::{Runtime, board_key};
use gen_application::layout;
use gen_domain::*;
use std::{
    collections::{BTreeMap, VecDeque},
    sync::atomic::{AtomicBool, Ordering},
};

struct Entry {
    project: String,
    key: String,
    preview: PcbLayoutPreview,
}
#[derive(Default)]
pub(super) struct Cache {
    sequence: u64,
    recent: VecDeque<Entry>,
}

impl Runtime {
    pub(super) fn preview_pcb(
        &self,
        p: &ProjectSnapshot,
        request: PcbLayoutRequest,
        cancel: &AtomicBool,
    ) -> DomainResult<PcbLayoutPreview> {
        if request.expected_revision != p.revision {
            return Err("Le projet a changé. Actualisez l’aperçu.".into());
        }
        let board = board_key(p);
        let key = pcb::layout_key(p)?;
        let cached = self
            .layouts
            .lock()
            .map_err(|_| "Aperçus indisponibles")?
            .recent
            .iter()
            .rev()
            .find(|e| {
                e.project == p.id
                    && e.key == key
                    && e.preview.board_id == board
                    && e.preview.mode == request.mode
                    && e.preview.copper == request.copper
            })
            .map(|e| e.preview.clone());
        let mut preview = match cached {
            Some(mut value) => {
                value.revision = p.revision;
                value
            }
            None => layout::preview(p, request.mode, request.copper, cancel)?,
        };
        let state = self.state.lock().map_err(|_| "Session indisponible")?;
        if cancel.load(Ordering::Relaxed)
            || state.session.project.revision != p.revision
            || state.session.project.id != p.id
        {
            return Err("Aperçu annulé ou périmé.".into());
        }
        let mut cache = self.layouts.lock().map_err(|_| "Aperçus indisponibles")?;
        cache.sequence += 1;
        preview.id = format!("pcb-{}-{}", p.revision, cache.sequence);
        if cache.recent.len() >= 4 {
            cache.recent.pop_front();
        }
        cache.recent.push_back(Entry {
            project: p.id.clone(),
            key,
            preview: preview.clone(),
        });
        Ok(preview)
    }

    pub(super) fn apply_pcb(
        &self,
        board: Option<&str>,
        request: ApplyPcbLayout,
    ) -> DomainResult<SessionView> {
        let mut state = self.state.lock().map_err(|_| "Session indisponible")?;
        let source = &state.session.project;
        let batch = {
            let cache = self.layouts.lock().map_err(|_| "Aperçus indisponibles")?;
            let entry = cache
                .recent
                .iter()
                .find(|e| e.preview.id == request.preview_id)
                .ok_or("Aperçu expiré. Relancez le calcul.")?;
            let preview = &entry.preview;
            if entry.project != source.id
                || request.expected_revision != source.revision
                || preview.revision != source.revision
            {
                return Err("Le projet a changé. Relancez l’aperçu.".into());
            }
            if board.map_or_else(|| board_key(source), str::to_owned) != preview.board_id {
                return Err("Cet aperçu appartient à une autre carte.".into());
            }
            if !preview.applicable {
                return Err("Cette proposition ne peut pas être appliquée.".into());
            }
            CommandBatch {
                expected_revision: preview.revision,
                commands: layout::commands(preview),
            }
        };
        let mut next = state.session.clone();
        let view = next.execute_on(board, &batch, &state.catalog)?;
        if view.diagnostics.iter().any(|d| d.severity == "error") {
            return Err("Les contrôles ont rejeté l’implantation. La carte est inchangée.".into());
        }
        self.persist(&next, &state.binding)?;
        state.session = next;
        Ok(view)
    }
}

pub(super) fn impact(before: &ProjectSnapshot, after: &ProjectSnapshot) -> CopperImpact {
    let traces: BTreeMap<_, _> = after.traces.iter().map(|t| (&t.id, t)).collect();
    let vias: BTreeMap<_, _> = after.vias.iter().map(|v| (&v.id, v)).collect();
    CopperImpact {
        traces: before
            .traces
            .iter()
            .filter(|t| traces.get(&t.id).is_none_or(|next| next.points != t.points))
            .count(),
        vias: before
            .vias
            .iter()
            .filter(|v| !vias.contains_key(&v.id))
            .count(),
    }
}
