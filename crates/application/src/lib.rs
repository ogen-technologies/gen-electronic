pub mod assembly_circuit;
pub mod assistant;
pub mod laboratory;
pub mod layout;
pub mod placement;
pub mod ports;
pub mod routing;
pub mod studies;
use gen_domain::{
    checks,
    commands::{apply_batch, validate_project},
    *,
};

#[derive(Clone)]
pub struct Session {
    pub project: ProjectSnapshot,
    undo: Vec<std::sync::Arc<ProjectSnapshot>>,
    redo: Vec<std::sync::Arc<ProjectSnapshot>>,
    saved: String,
}

fn fingerprint(p: &ProjectSnapshot) -> String {
    let mut p = p.clone();
    p.revision = 0;
    gen_domain::document::fingerprint(&p)
}

impl Session {
    pub fn new(project: ProjectSnapshot) -> DomainResult<Self> {
        validate_project(&project)?;
        let saved = fingerprint(&project);
        Ok(Self {
            project,
            undo: vec![],
            redo: vec![],
            saved,
        })
    }
    pub fn snapshot_for(&self, board: Option<&str>) -> DomainResult<ProjectSnapshot> {
        let mut project = self.project.clone();
        if let Some(id) = board {
            let active = project
                .assembly
                .as_ref()
                .map_or("main", |a| a.active.as_str());
            if id != active {
                gen_domain::assembly::activate(&mut project, id)?;
            }
        }
        Ok(project)
    }
    pub fn view_board(&self, board: Option<&str>) -> DomainResult<SessionView> {
        Ok(self.describe(self.snapshot_for(board)?))
    }
    pub fn view(&self) -> SessionView {
        self.describe(self.project.clone())
    }
    fn describe(&self, project: ProjectSnapshot) -> SessionView {
        let schematic_wires = symbols::wires(&project);
        let checks::BoardCheck {
            diagnostics,
            airwires,
            open_copper,
        } = checks::board_check(&project);
        SessionView {
            airwires,
            open_copper,
            silkscreens: pcb::silkscreens(&project),
            schematic_bounds: symbols::drawing_bounds(&project, &schematic_wires),
            schematic_wires,
            placement_locks: project
                .components
                .iter()
                .filter(|c| {
                    catalog::definition(&project, &c.definition_id).is_ok_and(|d| pcb::locked(c, d))
                })
                .map(|c| c.id.clone())
                .collect(),
            copper_anchors: if pcb::within_capacity(&project) {
                pcb::copper_anchors(&project).into_iter().collect()
            } else {
                vec![]
            },
            qualification: gen_domain::qualification::for_project(&project),
            diagnostics,
            can_undo: !self.undo.is_empty(),
            can_redo: !self.redo.is_empty(),
            dirty: fingerprint(&self.project) != self.saved,
            symbols: project
                .definitions
                .iter()
                .map(|d| (d.id.clone(), gen_domain::symbols::definition(d)))
                .collect(),
            project,
        }
    }
    fn remember(&mut self) {
        self.undo.push(std::sync::Arc::new(self.project.clone()));
        if self.undo.len() > 100 {
            self.undo.remove(0);
        }
        self.redo.clear();
    }
    pub fn execute(
        &mut self,
        b: &CommandBatch,
        cat: &[ComponentDefinition],
    ) -> DomainResult<SessionView> {
        self.execute_on(None, b, cat)
    }
    pub fn execute_on(
        &mut self,
        board: Option<&str>,
        b: &CommandBatch,
        cat: &[ComponentDefinition],
    ) -> DomainResult<SessionView> {
        let next = if board.is_some() {
            apply_batch(&self.snapshot_for(board)?, b, cat)?
        } else {
            apply_batch(&self.project, b, cat)?
        };
        self.remember();
        self.project = next;
        Ok(self.view())
    }
    pub fn replace(&mut self, mut next: ProjectSnapshot) -> DomainResult<SessionView> {
        validate_project(&next)?;
        next.revision = self
            .project
            .revision
            .checked_add(1)
            .ok_or("Révision maximale")?;
        self.remember();
        self.project = next;
        Ok(self.view())
    }
    pub fn undo(&mut self) -> DomainResult<SessionView> {
        let mut previous = (*self.undo.pop().ok_or("Aucune action à annuler")?).clone();
        previous.revision = self
            .project
            .revision
            .checked_add(1)
            .ok_or("Révision maximale")?;
        self.redo.push(std::sync::Arc::new(self.project.clone()));
        self.project = previous;
        Ok(self.view())
    }
    pub fn redo(&mut self) -> DomainResult<SessionView> {
        let mut next = (*self.redo.pop().ok_or("Aucune action à rétablir")?).clone();
        next.revision = self
            .project
            .revision
            .checked_add(1)
            .ok_or("Révision maximale")?;
        self.undo.push(std::sync::Arc::new(self.project.clone()));
        self.project = next;
        Ok(self.view())
    }
    pub fn open(&mut self, mut project: ProjectSnapshot) -> DomainResult<()> {
        project.revision = self
            .project
            .revision
            .checked_add(1)
            .ok_or("Révision maximale")?;
        *self = Self::new(project)?;
        Ok(())
    }
    pub fn create_project(
        &mut self,
        request: CreateProjectRequest,
        catalog: &[ComponentDefinition],
    ) -> DomainResult<SessionView> {
        if request.expected_revision != self.project.revision {
            return Err("Le projet a changé. Relancez la création.".into());
        }
        if request.id == self.project.id || request.id.trim().is_empty() || request.id.len() > 80 {
            return Err("Identifiant de nouveau projet invalide.".into());
        }
        let project = match request.start {
            ProjectStart::Blank {
                name,
                board_width,
                board_height,
            } => document::empty(request.id, name.trim().into(), board_width, board_height),
            ProjectStart::Example { mut intent } => {
                intent.name = intent.name.trim().into();
                let mut project = generator::generate(&intent, catalog)?;
                project.id = request.id;
                project
            }
        };
        self.open(project)?;
        // A new document has no saved version, including when its board is empty.
        self.saved.clear();
        Ok(self.view())
    }
    pub fn saved_fingerprint(&self) -> &str {
        &self.saved
    }
    pub fn restore_fingerprint(&mut self, saved: String) {
        self.saved = saved;
    }
    pub fn mark_saved(&mut self) {
        self.saved = fingerprint(&self.project);
    }
}

pub mod firmware_runtime;
