//! The application drives virtual time; native execution is an injected adapter.
use gen_domain::{simulation::engine::Circuit, *};
use std::sync::atomic::AtomicBool;
pub trait FirmwareRuntime: Send {
    fn advance(
        &mut self,
        circuit: &mut Circuit,
        until: f64,
        cancel: &AtomicBool,
        record: &mut dyn FnMut(&SimulationSample) -> DomainResult<()>,
    ) -> DomainResult<()>;
    fn telemetry(&self) -> FirmwareTelemetry;
}
