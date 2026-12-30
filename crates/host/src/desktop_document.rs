use gen_adapters::{project_file, storage::atomic_write};
use gen_domain::{DomainResult, ProjectSnapshot, document};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Binding {
    path: PathBuf,
    digest: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Recovery {
    pub project: ProjectSnapshot,
    pub saved: String,
    pub binding: Option<Binding>,
}

fn bounded(path: &Path, limit: usize) -> DomainResult<Vec<u8>> {
    if !path.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Un fichier de projet ordinaire est attendu".into());
    }
    let f = File::open(path).map_err(|e| e.to_string())?;
    if !f.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Un fichier de projet ordinaire est attendu".into());
    }
    let mut bytes = Vec::new();
    f.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > limit {
        return Err("Fichier de projet trop volumineux".into());
    }
    Ok(bytes)
}

impl Recovery {
    pub fn load(path: &Path) -> DomainResult<Option<Self>> {
        if !path.try_exists().map_err(|e| e.to_string())? {
            return Ok(None);
        }
        let bytes = bounded(path, 16_000_000)?;
        let json: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        let mut entry: Self = if json.get("saved").is_some() {
            serde_json::from_value(json).map_err(|e| e.to_string())?
        } else {
            Self {
                project: document::decode(&bytes)?,
                saved: String::new(),
                binding: None,
            }
        };
        document::upgrade(&mut entry.project)?;
        gen_domain::commands::validate_project(&entry.project)?;
        Ok(Some(entry))
    }
}

fn archive_path(path: &Path) -> bool {
    path.is_absolute()
        && path
            .extension()
            .and_then(|v| v.to_str())
            .is_some_and(|v| v.eq_ignore_ascii_case("genelec"))
}

impl Binding {
    pub fn open(path: &Path) -> DomainResult<(ProjectSnapshot, Option<Self>)> {
        if archive_path(path) {
            let bytes = bounded(path, project_file::MAX_FILE)?;
            let project = project_file::decode_bytes(&bytes)?;
            return Ok((project, Some(Self::new(path, &bytes))));
        }
        if path.is_absolute()
            && path
                .extension()
                .and_then(|v| v.to_str())
                .is_some_and(|v| v.eq_ignore_ascii_case("json"))
        {
            return Ok((document::decode(&bounded(path, 16_000_000)?)?, None));
        }
        Err("Choisissez un fichier .genelec ou .json".into())
    }
    fn new(path: &Path, bytes: &[u8]) -> Self {
        Self {
            path: path.to_owned(),
            digest: project_file::digest(bytes),
        }
    }
    pub fn save(
        project: &ProjectSnapshot,
        selected: Option<&Path>,
        previous: Option<&Self>,
    ) -> DomainResult<Self> {
        let path = selected
            .or_else(|| previous.map(|b| b.path.as_path()))
            .ok_or("Choisissez un nom de fichier")?;
        if !archive_path(path) {
            return Err("Une destination .genelec est requise".into());
        }
        if let Some(bound) = previous.filter(|_| selected.is_none()) {
            let same = bounded(path, project_file::MAX_FILE)
                .is_ok_and(|b| project_file::digest(&b) == bound.digest);
            if !same {
                return Err("Le fichier sur disque a changé. Utilisez Enregistrer sous pour choisir la destination.".into());
            }
        }
        let bytes = project_file::encode_bytes(project)?;
        atomic_write(path, &bytes)?;
        Ok(Self::new(path, &bytes))
    }
}
