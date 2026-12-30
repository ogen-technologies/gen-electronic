use gen_domain::*;
use std::sync::atomic::AtomicBool;

/// The domain never imports filesystem, process, GPU or model-provider APIs.
pub trait ProjectRepository: Send + Sync {
    fn load(&self) -> DomainResult<Option<ProjectSnapshot>>;
    fn save(&self, project: &ProjectSnapshot) -> DomainResult<()>;
}
pub trait SimulationBackend: Send + Sync {
    fn status(&self) -> EngineStatus;
    fn run(
        &self,
        project: &ProjectSnapshot,
        settings: &SimulationSettings,
        cancel: &AtomicBool,
    ) -> DomainResult<SimulationRun>;
}
pub trait FirmwareToolchain: Send + Sync {
    fn compile(&self, project: &ProjectSnapshot, cancel: &AtomicBool) -> DomainResult<ToolResult>;
    fn flash(
        &self,
        project: &ProjectSnapshot,
        port: &str,
        cancel: &AtomicBool,
    ) -> DomainResult<ToolResult>;
}
pub trait ManufacturingBackend: Send + Sync {
    fn export_design(&self, project: &ProjectSnapshot) -> DomainResult<ExportBundle>;
    fn validate_schematic(
        &self,
        project: &ProjectSnapshot,
        cancel: &AtomicBool,
    ) -> DomainResult<ToolResult>;
    fn manufacture(
        &self,
        project: &ProjectSnapshot,
        cancel: &AtomicBool,
    ) -> DomainResult<ToolResult>;
}

/// Local inference returns data for a preview; it never applies changes itself.
/// There is intentionally no shell/file/network tool in this contract.
pub trait AssistantProvider: Send + Sync {
    fn respond(
        &self,
        request: &AssistantRequest,
        snapshot: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        cancel: &AtomicBool,
    ) -> DomainResult<AssistantAnswer>;
    fn propose(
        &self,
        request: &str,
        snapshot: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        cancel: &AtomicBool,
    ) -> DomainResult<AssistantAnswer> {
        self.respond(
            &AssistantRequest {
                prompt: request.into(),
                mode: AssistantMode::Design,
                target: AssistantTarget::CurrentProject,
                history: vec![],
                view: None,
                selected: None,
            },
            snapshot,
            catalog,
            cancel,
        )
    }
}
