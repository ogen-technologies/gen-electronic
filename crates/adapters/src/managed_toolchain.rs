//! A pinned build-only classic ESP32 SDK, installed in application data, never system directories.
use crate::{storage::atomic_write, tools};
use gen_domain::*;
use serde::Deserialize;
use serde_json::json;
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
static INSTALL: Mutex<()> = Mutex::new(());
#[cfg(not(windows))]
const LOCK: &str = include_str!("../../../data/native/toolchain.lock.json");
#[cfg(windows)]
const LOCK: &str = include_str!("../../../data/native/toolchain.windows.lock.json");
#[derive(Deserialize)]
struct Lock {
    archives: Vec<Archive>,
}
#[derive(Deserialize)]
struct Archive {
    name: String,
    version: String,
    url: String,
    checksum: String,
    size: u64,
    destination: String,
    format: String,
}
pub fn progress(
    root: &Path,
    phase: &str,
    detail: &str,
    completed: usize,
    total: usize,
) -> DomainResult<()> {
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    atomic_write(
        &root.join("progress.json"),
        &serde_json::to_vec(
            &json!({"phase":phase,"detail":detail,"completed":completed,"total":total}),
        )
        .map_err(|e| e.to_string())?,
    )
}
pub fn status(root: &Path) -> serde_json::Value {
    fs::read(root.join("progress.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(
            || json!({"phase":"idle","detail":"Prêt à programmer","completed":0,"total":0}),
        )
}
fn checked(
    id: &str,
    args: &[OsString],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
) -> DomainResult<String> {
    let result = tools::run(id, args, cwd, &[], timeout, cancel)?;
    if !result.success {
        return Err(format!(
            "Préparation {id} échouée{} : {}",
            if result.timed_out {
                " (délai dépassé)"
            } else {
                ""
            },
            result.output
        ));
    }
    Ok(result.output)
}
pub fn prepare(root: &Path, cancel: &AtomicBool) -> DomainResult<PathBuf> {
    if !cfg!(all(
        any(target_os = "linux", windows),
        target_arch = "x86_64"
    )) {
        return Err(
            "La préparation automatique ESP32 est disponible sur Ubuntu et Windows x86_64".into(),
        );
    }
    let _guard = loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("Préparation annulée".into());
        }
        match INSTALL.try_lock() {
            Ok(g) => break g,
            Err(std::sync::TryLockError::WouldBlock) => {
                std::thread::sleep(Duration::from_millis(30))
            }
            Err(_) => return Err("Préparation indisponible".into()),
        }
    };
    let cli=tools::executable("arduino").ok_or("Le moteur Arduino embarqué est absent de cette installation. Réinstallez le paquet Gen Electronic complet.")?;
    let data = root.join("sdk");
    let downloads = root.join("downloads");
    fs::create_dir_all(&data)
        .and_then(|_| fs::create_dir_all(&downloads))
        .map_err(|e| e.to_string())?;
    let lock: Lock = serde_json::from_str(LOCK).map_err(|e| e.to_string())?;
    for (i, archive) in lock.archives.iter().enumerate() {
        let destination = data.join(&archive.destination);
        let marker = destination.join(".gen-installed");
        if fs::read_to_string(&marker).ok().as_deref() == Some(&archive.checksum) {
            continue;
        }
        progress(
            root,
            "download",
            &format!(
                "Préparation {} {} ({}/{})",
                archive.name,
                archive.version,
                i + 1,
                lock.archives.len()
            ),
            i,
            lock.archives.len(),
        )?;
        let cached = downloads.join(&archive.checksum);
        let valid = |path: &Path| -> bool {
            use sha2::{Digest, Sha256};
            if !fs::metadata(path).is_ok_and(|m| m.len() == archive.size) {
                return false;
            }
            let Ok(mut f) = fs::File::open(path) else {
                return false;
            };
            let mut hash = Sha256::new();
            if std::io::copy(&mut f, &mut hash).is_err() {
                return false;
            }
            format!("{:x}", hash.finalize()) == archive.checksum
        };
        let kit = std::env::var_os("GEN_SDK_ARCHIVES")
            .map(PathBuf::from)
            .unwrap_or_else(|| tools::native_dir().join("sdk-archives"))
            .join(&archive.checksum);
        let file = if kit.is_file() && valid(&kit) {
            kit
        } else {
            cached
        };
        if !valid(&file) {
            let partial = file.with_extension("partial");
            checked(
                "curl",
                &[
                    "--fail".into(),
                    "--silent".into(),
                    "--show-error".into(),
                    "--location".into(),
                    "--proto".into(),
                    "=https".into(),
                    "--proto-redir".into(),
                    "=https".into(),
                    "--max-redirs".into(),
                    "5".into(),
                    "--connect-timeout".into(),
                    "15".into(),
                    "--retry".into(),
                    "2".into(),
                    "--max-filesize".into(),
                    archive.size.to_string().into(),
                    "--output".into(),
                    partial.as_os_str().to_owned(),
                    archive.url.clone().into(),
                ],
                root,
                Duration::from_secs(600),
                cancel,
            )?;
            if !valid(&partial) {
                let _ = fs::remove_file(&partial);
                return Err(format!(
                    "L’intégrité de {} n’est pas conforme au verrou du SDK. Relancez la préparation.",
                    archive.name
                ));
            }
            fs::rename(partial, &file).map_err(|e| e.to_string())?;
        }
        progress(
            root,
            "extract",
            &format!("Installation locale de {}", archive.name),
            i,
            lock.archives.len(),
        )?;
        let stage = tools::work_dir(root, "extract", i as u32)?;
        let result = if cfg!(windows) {
            checked(
                "tar",
                &[
                    "-xf".into(),
                    file.as_os_str().to_owned(),
                    "-C".into(),
                    stage.as_os_str().to_owned(),
                ],
                root,
                Duration::from_secs(300),
                cancel,
            )
        } else if archive.format == "zip" {
            checked(
                "unzip",
                &[
                    "-q".into(),
                    file.as_os_str().to_owned(),
                    "-d".into(),
                    stage.as_os_str().to_owned(),
                ],
                root,
                Duration::from_secs(180),
                cancel,
            )
        } else {
            checked(
                "tar",
                &[
                    "-xf".into(),
                    file.as_os_str().to_owned(),
                    "--no-same-owner".into(),
                    "--no-same-permissions".into(),
                    "-C".into(),
                    stage.as_os_str().to_owned(),
                ],
                root,
                Duration::from_secs(180),
                cancel,
            )
        };
        if let Err(e) = result {
            let _ = fs::remove_dir_all(&stage);
            return Err(e);
        }
        let children = fs::read_dir(&stage)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        let unpacked = if children.len() == 1 && children[0].path().is_dir() {
            children[0].path()
        } else {
            stage.clone()
        };
        fs::create_dir_all(destination.parent().ok_or("Destination SDK invalide")?)
            .map_err(|e| e.to_string())?;
        if destination.exists() {
            fs::remove_dir_all(&destination).map_err(|e| e.to_string())?;
        }
        fs::rename(&unpacked, &destination).map_err(|e| e.to_string())?;
        if stage.exists() {
            let _ = fs::remove_dir_all(stage);
        }
        atomic_write(&marker, archive.checksum.as_bytes())?;
    }
    fs::write(
        data.join("package_index.json"),
        if cfg!(windows) {
            include_str!("../../../data/native/package_index.windows.json")
        } else {
            include_str!("../../../data/native/package_index.json")
        },
    )
    .and_then(|_| {
        fs::write(
            data.join("package_esp32_index.json"),
            if cfg!(windows) {
                include_str!("../../../data/native/package_esp32_index.windows.json")
            } else {
                include_str!("../../../data/native/package_esp32_index.json")
            },
        )
    })
    .and_then(|_| fs::write(data.join("library_index.json"), "{\"libraries\":[]}"))
    .map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("user")).map_err(|e| e.to_string())?;
    // JSON is valid YAML; quoting remains correct for spaces and Unicode in the data path.
    atomic_write(&root.join("arduino-cli.yaml"),&serde_json::to_vec(&json!({"directories":{"data":data,"downloads":downloads,"user":root.join("user")},"board_manager":{"additional_urls":[]},"metrics":{"enabled":false},"updater":{"enable_notification":false}})).map_err(|e|e.to_string())?)?;
    progress(
        root,
        "ready",
        "Outils C++ prêts, utilisables hors ligne",
        lock.archives.len(),
        lock.archives.len(),
    )?;
    Ok(cli)
}
