mod assistant_calculations;
mod assistant_circuit;
pub mod assistant_prompt;
mod assistant_repair;
mod assistant_validation;
#[cfg(test)]
mod assistant_validation_tests;
pub mod cad;
pub mod ecad_validation;
pub mod firmware;
pub mod laboratory;
pub mod local_assistant;
pub mod machine;
pub mod machine_trace;
pub mod manufacturing;
pub mod ngspice;
pub mod plant;
pub mod project_file;
pub mod routing_exchange;
pub mod schematic;
pub mod sexpr;
pub mod storage;
pub mod structural;
pub mod tools;

pub mod esp32;
pub mod managed_toolchain;

mod assistant_edits;
mod assistant_quantities;
