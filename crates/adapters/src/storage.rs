use gen_application::ports::ProjectRepository;
use gen_domain::{commands::validate_project, *};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::PathBuf,
};

pub struct JsonProjectRepository {
    pub path: PathBuf,
}
impl ProjectRepository for JsonProjectRepository {
    fn load(&self) -> DomainResult<Option<ProjectSnapshot>> {
        if !self.path.exists() {
            return Ok(None);
        }
        let file = File::open(&self.path).map_err(|e| e.to_string())?;
        let mut bytes = vec![];
        file.take(16_000_001)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > 16_000_000 {
            return Err("Projet limité à 16 Mo.".into());
        }
        Ok(Some(gen_domain::document::decode(&bytes)?))
    }
    fn save(&self, p: &ProjectSnapshot) -> DomainResult<()> {
        validate_project(p)?;
        let bytes = serde_json::to_vec_pretty(p).map_err(|e| e.to_string())?;
        atomic_write(&self.path, &bytes)
    }
}

pub fn atomic_write(path: &std::path::Path, bytes: &[u8]) -> DomainResult<()> {
    if bytes.len() > 16_000_000 {
        return Err("Fichier limité à 16 Mo.".into());
    }
    let parent = path.parent().ok_or("Dossier du projet invalide")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut staging = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    staging.write_all(bytes).map_err(|e| e.to_string())?;
    staging.as_file().sync_all().map_err(|e| e.to_string())?;
    staging.persist(path).map_err(|e| e.error.to_string())?;
    #[cfg(unix)]
    File::open(parent)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}
