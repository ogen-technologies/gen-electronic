//! Versioned project loading is shared by filesystem, imports and native hosts.
use crate::*;
pub fn decode(bytes: &[u8]) -> DomainResult<ProjectSnapshot> {
    if bytes.len() > 16_000_000 {
        return Err("Projet limité à 16 Mo.".into());
    }
    let mut project: ProjectSnapshot =
        serde_json::from_slice(bytes).map_err(|e| format!("Projet illisible : {e}"))?;
    upgrade(&mut project)?;
    crate::commands::validate_project(&project)?;
    Ok(project)
}
pub fn upgrade(project: &mut ProjectSnapshot) -> DomainResult<()> {
    match project.schema_version {
        1 => {
            if !project.vias.is_empty()
                || !project.schematic.is_empty()
                || !project.thermal_links.is_empty()
                || project.simulation_recipe.is_some()
                || project.world.is_some()
            {
                return Err("Un projet v1 ne doit pas contenir d’extensions v2.".into());
            }
            project.schema_version = 2;
            initialize_symbols(project);
        }
        2 | 3 | 4 => {}
        _ => {
            return Err(format!(
                "Format v{} non pris en charge.",
                project.schema_version
            ));
        }
    }
    if project.schema_version < 4
        && (project.simulation_recipe.is_some() || project.world.is_some())
    {
        project.schema_version = 3;
    }
    crate::assembly::seat_mounted_boards(project, None);
    Ok(())
}
pub fn initialize_symbols(project: &mut ProjectSnapshot) {
    project.schematic = project
        .components
        .iter()
        .map(|c| {
            (
                c.id.clone(),
                SymbolPlacement {
                    position: c.position,
                    rotation: c.rotation,
                },
            )
        })
        .collect();
}

pub fn fingerprint(p: &crate::ProjectSnapshot) -> String {
    use sha2::{Digest, Sha256};
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(p).expect("validated project"))
    )
}

pub fn empty(id: String, name: String, width: f64, height: f64) -> ProjectSnapshot {
    ProjectSnapshot {
        assembly: None,
        schema_version: 2,
        id,
        name,
        revision: 0,
        board: Board {
            thermal_stack: Some(ThermalStack::default()),
            width,
            height,
            thickness: 1.6,
            layers: 2,
            clearance: 0.25,
            min_trace_width: 0.25,
        },
        components: vec![],
        nets: vec![],
        traces: vec![],
        vias: vec![],
        schematic: Default::default(),
        thermal_links: vec![],
        definitions: vec![],
        firmware: FirmwareSource {
            target: "esp32".into(),
            filename: "main.cpp".into(),
            source: String::new(),
        },
        simulation_settings: SimulationSettings::default(),
        simulation_recipe: None,
        world: None,
    }
}
