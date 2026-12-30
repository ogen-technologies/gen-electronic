use gen_domain::*;
use std::{
    ffi::OsString,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

pub fn native_dir() -> PathBuf {
    std::env::var_os("GEN_NATIVE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            if !cfg!(debug_assertions) {
                return std::env::current_exe()
                    .unwrap_or_default()
                    .with_file_name("native");
            }
            let adjacent = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|p| p.join("native")));
            adjacent.filter(|p| p.is_dir()).unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tooling/native/runtime")
            })
        })
}
fn native_exe(path: PathBuf) -> PathBuf {
    if cfg!(windows) && path.extension().is_none() {
        path.with_extension("exe")
    } else {
        path
    }
}
pub fn executable(id: &str) -> Option<PathBuf> {
    if id == "solid" {
        let p = native_exe(native_dir().join("cad/gen-solid"));
        return p.is_file().then_some(p);
    }
    let (env, default) = match id {
        "arduino" => ("GEN_ARDUINO_CLI", "arduino-cli"),
        "bridge" => ("GEN_ESP32_BRIDGE", "gen-esp32-bridge"),
        "curl" => ("GEN_CURL", "curl"),
        "tar" => ("GEN_TAR", "tar"),
        "unzip" => ("GEN_UNZIP", "unzip"),
        "sha256" => ("GEN_SHA256SUM", "sha256sum"),
        "build-sandbox" => ("GEN_BUILD_SANDBOX", "gen-build-sandbox"),
        "bwrap" => ("GEN_BWRAP", "bwrap"),
        "gmsh" => ("GEN_GMSH", "gmsh"),
        "ccx" => ("GEN_CCX", "ccx"),
        "ngspice" => ("GEN_NGSPICE", "ngspice"),
        "kicad" => ("GEN_KICAD_CLI", "kicad-cli"),
        "idf" => ("GEN_IDF_PY", "idf.py"),
        "esptool" => ("GEN_ESPTOOL", "esptool"),
        "qemu" => ("GEN_QEMU_ESP32", "qemu-system-xtensa"),
        "freerouting" => ("GEN_FREEROUTING", "freerouting"),
        "llama" => ("GEN_LLAMA_SERVER", "llama-server"),
        _ => return None,
    };
    if let Some(p) = std::env::var_os(env) {
        let p = PathBuf::from(p);
        return if p.is_file() { Some(p) } else { None };
    }
    if id == "esptool" {
        let data = std::env::var_os("GEN_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(".data"));
        let managed =
            native_exe(data.join("firmware/sdk/packages/esp32/tools/esptool_py/5.3.1/esptool"));
        if managed.is_file() {
            return Some(managed);
        }
    }
    if matches!(id, "gmsh" | "ccx") {
        let file = native_exe(native_dir().join("structural").join(default));
        if file.is_file() {
            return Some(file);
        }
    }
    let bundled = native_exe(native_dir().join("bin").join(default));
    if bundled.is_file() {
        return Some(bundled);
    }
    #[cfg(windows)]
    if id == "kicad" {
        if let Some(programs) = std::env::var_os("ProgramFiles") {
            let base = PathBuf::from(programs).join("KiCad");
            if let Ok(dirs) = fs::read_dir(base) {
                let mut versions: Vec<_> = dirs
                    .flatten()
                    .filter_map(|d| {
                        let v = d
                            .file_name()
                            .to_str()?
                            .split('.')
                            .map(str::parse::<u32>)
                            .collect::<Result<Vec<_>, _>>()
                            .ok()?;
                        let p = d.path().join("bin/kicad-cli.exe");
                        p.is_file().then_some((v, p))
                    })
                    .collect();
                versions.sort_by(|a, b| b.0.cmp(&a.0));
                if let Some((_, p)) = versions.into_iter().next() {
                    return Some(p);
                }
            }
        }
    }
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .flat_map(|p| {
            let plain = p.join(default);
            #[cfg(windows)]
            {
                vec![
                    plain.with_extension("exe"),
                    plain.with_extension("cmd"),
                    plain,
                ]
            }
            #[cfg(not(windows))]
            {
                vec![plain]
            }
        })
        .find(|p| p.is_file())
}
pub fn statuses() -> Vec<EngineStatus> {
    let mut v = vec![EngineStatus {
        id: "gen-mna".into(),
        name: "Moteur interactif".into(),
        available: true,
        detail: "MNA · électrique fonctionnel et thermique RC estimée".into(),
    }];
    let assistant = crate::local_assistant::status();
    v.push(EngineStatus {
        id: "llama".into(),
        name: "Assistant llama.cpp local".into(),
        available: assistant.configured,
        detail: assistant.detail,
    });
    for (id, name, detail) in [
        ("solid", "Open CASCADE", "Modélisation et échanges STEP"),
        ("gmsh", "Gmsh", "Maillage tétraédrique du solide STEP"),
        ("ccx", "CalculiX", "Élasticité linéaire statique"),
        ("ngspice", "ngspice", "Analyse transitoire SPICE"),
        ("kicad", "KiCad CLI", "DRC, Gerber et perçages"),
        (
            "arduino",
            "Arduino ESP32",
            "C++ préparé automatiquement au premier lancement",
        ),
        (
            "bridge",
            "Co-simulation ESP32",
            "GPIO, ADC, LEDC et UART en temps virtuel",
        ),
        ("esptool", "esptool", "Programmation USB"),
        (
            "freerouting",
            "Freerouting",
            "Non intégré ; routeur interne disponible",
        ),
    ] {
        v.push(EngineStatus {
            id: id.into(),
            name: name.into(),
            available: executable(id).is_some() && !["freerouting", "llama"].contains(&id),
            detail: if executable(id).is_some() || ["freerouting", "llama"].contains(&id) {
                detail.into()
            } else {
                "Non installé ou non configuré".into()
            },
        });
    }
    v
}

pub struct ProcessOutput {
    pub success: bool,
    pub output: String,
    pub timed_out: bool,
}
pub fn run(
    id: &str,
    args: &[OsString],
    cwd: &Path,
    env: &[(&str, OsString)],
    timeout: Duration,
    cancel: &AtomicBool,
) -> DomainResult<ProcessOutput> {
    let exe = executable(id).ok_or_else(|| {
        format!("Moteur {id} indisponible. Consultez les prérequis dans Réglages.")
    })?;
    let mut command = if exe.extension().is_some_and(|e| e == "py") {
        let python = std::env::var_os("GEN_PYTHON").unwrap_or_else(|| {
            if cfg!(windows) {
                "python".into()
            } else {
                "python3".into()
            }
        });
        let mut command = Command::new(python);
        command.arg(exe);
        command
    } else {
        Command::new(exe)
    };
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if id == "ngspice" {
        let root = native_dir();
        command
            .env("SPICE_LIB_DIR", root.join("share/ngspice"))
            .env("SPICE_SCRIPTS", root.join("share/ngspice/scripts"));
    }
    for (key, value) in env {
        command.env(key, value);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Démarrage du moteur impossible : {e}"))?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    fn collect(mut r: impl Read) -> String {
        let mut out = vec![];
        let mut chunk = [0u8; 4096];
        while let Ok(n) = r.read(&mut chunk) {
            if n == 0 {
                break;
            }
            if out.len() < 512000 {
                out.extend_from_slice(&chunk[..n.min(512000 - out.len())]);
            }
        }
        String::from_utf8_lossy(&out).into_owned()
    }
    let a = thread::spawn(move || collect(stdout));
    let b = thread::spawn(move || collect(stderr));
    let start = Instant::now();
    let mut timed_out = false;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if cancel.load(Ordering::Relaxed) || start.elapsed() > timeout {
            timed_out = true;
            #[cfg(unix)]
            {
                unsafe extern "C" {
                    fn kill(pid: i32, sig: i32) -> i32;
                }
                unsafe {
                    kill(-(child.id() as i32), 9);
                }
            }
            let _ = child.kill();
            break child.wait().map_err(|e| e.to_string())?;
        }
        thread::sleep(Duration::from_millis(30));
    };
    let output = format!(
        "{}{}",
        a.join().unwrap_or_default(),
        b.join().unwrap_or_default()
    );
    if cancel.load(Ordering::Relaxed) {
        return Err("Opération annulée.".into());
    }
    Ok(ProcessOutput {
        success: status.success() && !timed_out,
        output,
        timed_out,
    })
}

pub fn work_dir(root: &Path, kind: &str, revision: u32) -> DomainResult<PathBuf> {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let path = root.join(format!("{kind}-{revision}-{nonce}"));
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path)
}
