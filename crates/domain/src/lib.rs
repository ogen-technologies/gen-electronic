pub mod assembly;
pub mod catalog;
pub mod checks;
pub mod commands;
pub mod devices;
pub mod document;
pub mod generator;
pub mod models;
pub mod pcb;
pub mod probes;
pub mod qualification;
pub mod selection;
pub mod simulation;
pub mod spice;
pub mod symbols;
pub mod world;

pub use models::*;
pub type DomainResult<T> = Result<T, String>;

pub mod package;
pub mod peripherals;
mod peripherals_bus;
pub mod physics;
pub mod plant;
pub mod thermal;
pub mod upgrades;
