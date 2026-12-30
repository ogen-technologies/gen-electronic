//! The portable document stores each PCB design once. Member names are generated
//! from ordinal numbers, never from user-controlled names or filesystem paths.
use base64::{Engine, engine::general_purpose::STANDARD};
use gen_domain::{BoardDesign, DomainResult, MachineAssembly, ProjectSnapshot, assembly, commands};
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Read, Write};
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

const MAX_CONTENT: usize = 16_000_000;
pub const MAX_FILE: usize = 11_000_000;
const MAX_BOARDS: usize = 64;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    format: String,
    version: u32,
    schema_version: u32,
    id: String,
    name: String,
    revision: u32,
    board_count: usize,
    step_parts: Vec<usize>,
    assembly: Option<MachineAssembly>,
}

pub fn encode(project: &ProjectSnapshot) -> DomainResult<String> {
    encode_bytes(project).map(|bytes| STANDARD.encode(bytes))
}

pub fn encode_bytes(project: &ProjectSnapshot) -> DomainResult<Vec<u8>> {
    commands::validate_project(project)?;
    let boards = assembly::designs(project);
    let mut assembly = project.assembly.clone();
    let mut assets = Vec::new();
    if let Some(a) = &mut assembly {
        a.designs.clear();
        for (i, part) in a.parts.iter_mut().enumerate() {
            if let Some(source) = part.step_source.take() {
                assets.push((i, source));
            }
        }
    }
    let manifest = Manifest {
        format: "gen-electronic".into(),
        version: 1,
        schema_version: project.schema_version,
        id: project.id.clone(),
        name: project.name.clone(),
        revision: project.revision,
        board_count: boards.len(),
        step_parts: assets.iter().map(|(i, _)| *i).collect(),
        assembly,
    };
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut remaining = MAX_CONTENT;
    let mut add = |name: String, data: &[u8]| -> DomainResult<()> {
        remaining = remaining
            .checked_sub(data.len())
            .ok_or("Projet décompressé supérieur à 16 Mo")?;
        archive
            .start_file(name, options)
            .map_err(|e| e.to_string())?;
        archive.write_all(data).map_err(|e| e.to_string())
    };
    add(
        "manifest.json".into(),
        &serde_json::to_vec(&manifest).map_err(|e| e.to_string())?,
    )?;
    for (i, source) in assets {
        add(format!("cad/{i}.step"), source.as_bytes())?;
    }
    for (i, mut board) in boards.into_iter().enumerate() {
        let code = std::mem::take(&mut board.firmware.source);
        add(format!("firmware/{i}.cpp"), code.as_bytes())?;
        add(
            format!("boards/{i}.json"),
            &serde_json::to_vec(&board).map_err(|e| e.to_string())?,
        )?;
    }
    let bytes = archive.finish().map_err(|e| e.to_string())?.into_inner();
    if bytes.len() > MAX_FILE {
        return Err("Archive supérieure à 11 Mo".into());
    }
    Ok(bytes)
}

pub fn decode(encoded: &str) -> DomainResult<ProjectSnapshot> {
    if encoded.len() > MAX_FILE.div_ceil(3) * 4 {
        return Err("Archive supérieure à 11 Mo".into());
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| "Encodage du projet invalide")?;
    decode_bytes(&bytes)
}

pub fn decode_bytes(bytes: &[u8]) -> DomainResult<ProjectSnapshot> {
    if bytes.len() > MAX_FILE {
        return Err("Archive supérieure à 11 Mo".into());
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("Archive .genelec illisible : {e}"))?;
    let members = archive.len();
    if members > MAX_BOARDS * 2 + 257 {
        return Err("Trop de fichiers dans le projet".into());
    }
    let mut remaining = MAX_CONTENT;
    let mut read = |name: &str| -> DomainResult<Vec<u8>> {
        let member = archive
            .by_name(name)
            .map_err(|_| format!("Fichier de projet absent : {name}"))?;
        if member.is_dir() || member.size() > remaining as u64 {
            return Err("Taille du projet invalide".into());
        }
        let mut data = Vec::new();
        member
            .take(remaining as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|e| e.to_string())?;
        remaining = remaining
            .checked_sub(data.len())
            .ok_or("Projet décompressé supérieur à 16 Mo")?;
        Ok(data)
    };
    let mut m: Manifest = serde_json::from_slice(&read("manifest.json")?)
        .map_err(|e| format!("Manifeste invalide : {e}"))?;
    if m.format != "gen-electronic"
        || m.version != 1
        || !(1..=MAX_BOARDS).contains(&m.board_count)
        || m.step_parts.len() > 256
        || members != 1 + 2 * m.board_count + m.step_parts.len()
        || (m.assembly.is_none() && m.board_count != 1)
    {
        return Err("Format ou contenu du projet .genelec non pris en charge".into());
    }
    if m.assembly
        .as_ref()
        .is_some_and(|a| a.parts.iter().any(|p| p.step_source.is_some()))
    {
        return Err("Source CAO définie deux fois".into());
    }
    for i in &m.step_parts {
        let part = m
            .assembly
            .as_mut()
            .and_then(|a| a.parts.get_mut(*i))
            .ok_or("Pièce STEP absente")?;
        if part.step_source.is_some() {
            return Err("Source CAO dupliquée".into());
        }
        part.step_source = Some(
            String::from_utf8(read(&format!("cad/{i}.step"))?)
                .map_err(|_| "Source STEP illisible")?,
        );
    }
    let mut boards = Vec::with_capacity(m.board_count);
    for i in 0..m.board_count {
        let mut board: BoardDesign = serde_json::from_slice(&read(&format!("boards/{i}.json"))?)
            .map_err(|e| format!("PCB illisible : {e}"))?;
        if !board.firmware.source.is_empty() {
            return Err("Programme de carte défini deux fois".into());
        }
        board.firmware.source = String::from_utf8(read(&format!("firmware/{i}.cpp"))?)
            .map_err(|_| "Programme illisible")?;
        boards.push(board);
    }
    let active = boards.remove(0);
    if let Some(a) = &mut m.assembly {
        if a.active != active.id || a.active_name != active.name || !a.designs.is_empty() {
            return Err("Index des cartes incohérent".into());
        }
        a.designs = boards;
    }
    let mut project = active.snapshot(m.revision);
    project.schema_version = m.schema_version;
    project.id = m.id;
    project.name = m.name;
    project.assembly = m.assembly;
    gen_domain::document::upgrade(&mut project)?;
    commands::validate_project(&project)?;
    Ok(project)
}

pub fn digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}
