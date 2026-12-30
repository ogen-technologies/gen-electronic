use crate::tools;
use gen_application::ports::FirmwareToolchain;
use gen_domain::*;
use std::{
    fs,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
static BUILD: Mutex<()> = Mutex::new(());

pub struct ManagedArduinoToolchain {
    pub root: PathBuf,
}
impl FirmwareToolchain for ManagedArduinoToolchain {
    fn compile(&self, p: &ProjectSnapshot, cancel: &AtomicBool) -> DomainResult<ToolResult> {
        let _guard = loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("Préparation annulée".into());
            }
            match BUILD.try_lock() {
                Ok(guard) => break guard,
                Err(std::sync::TryLockError::WouldBlock) => {
                    std::thread::sleep(Duration::from_millis(30))
                }
                Err(_) => return Err("Compilateur indisponible".into()),
            }
        };
        gen_domain::commands::validate_project(p)?;
        if let Ok(dir) = self.last_build(p) {
            return Ok(ToolResult {
                success: true,
                output: "Programme C++ déjà prêt ; réutilisation de l’image vérifiée.".into(),
                artifacts: vec![dir.join("build/merged-binary.bin").display().to_string()],
            });
        }
        fs::create_dir_all(&self.root).map_err(|e| e.to_string())?;
        let root = self.root.canonicalize().map_err(|e| e.to_string())?;
        let cli = crate::managed_toolchain::prepare(&root, cancel)?;
        let dir = tools::work_dir(&root, "program", p.revision)?;
        let sketch = dir.join("sketch");
        fs::create_dir_all(&sketch)
            .and_then(|_| fs::create_dir_all(dir.join("build")))
            .map_err(|e| e.to_string())?;
        fs::write(sketch.join("sketch.ino"), "#include <Arduino.h>\n")
            .and_then(|_| {
                fs::write(
                    sketch.join("program.cpp"),
                    format!("#include <Arduino.h>\n{}", p.firmware.source),
                )
            })
            .map_err(|e| e.to_string())?;
        crate::managed_toolchain::progress(
            &root,
            "compile",
            "Préparation automatique du programme C++",
            0,
            1,
        )?;
        fs::create_dir_all(dir.join("tmp")).map_err(|e| e.to_string())?;
        let args: Vec<std::ffi::OsString> = vec![
            root.as_os_str().to_owned(),
            tools::native_dir().into_os_string(),
            dir.as_os_str().to_owned(),
            cli.into_os_string(),
            "compile".into(),
            "--config-file".into(),
            root.join("arduino-cli.yaml").into_os_string(),
            "--fqbn".into(),
            "esp32:esp32:esp32:FlashSize=4M,PartitionScheme=default,FlashMode=dio".into(),
            "--build-path".into(),
            root.join("objects/esp32").into_os_string(),
            "--output-dir".into(),
            dir.join("output").into_os_string(),
            "--export-binaries".into(),
            "--jobs".into(),
            "2".into(),
            sketch.into_os_string(),
        ];
        let built = tools::run(
            "build-sandbox",
            &args,
            &root,
            &[],
            Duration::from_secs(600),
            cancel,
        )?;
        if !built.success {
            let error = format!(
                "Préparation C++ échouée{} :\n{}",
                if built.timed_out {
                    " (délai dépassé)"
                } else {
                    ""
                },
                built.output
            );
            crate::managed_toolchain::progress(&root, "failed", &error, 0, 1)?;
            return Err(error);
        }
        let image = fs::read_dir(dir.join("output"))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .find(|f| f.file_name().to_string_lossy().ends_with(".merged.bin"))
            .ok_or("La compilation n’a pas produit d’image ESP32 fusionnée")?
            .path();
        fs::copy(image, dir.join("build/merged-binary.bin")).map_err(|e| e.to_string())?;
        crate::storage::atomic_write(&self.manifest(p),&serde_json::to_vec(&serde_json::json!({"directory":dir,"source":p.firmware.source,"target":p.firmware.target,"toolchain":"arduino-1.6.0-esp32-3.3.12"})).map_err(|e|e.to_string())?)?;
        crate::managed_toolchain::progress(&root, "ready", "Programme prêt à simuler", 1, 1)?;
        Ok(ToolResult {
            success: true,
            output: built.output,
            artifacts: vec![dir.join("build/merged-binary.bin").display().to_string()],
        })
    }

    fn flash(
        &self,
        p: &ProjectSnapshot,
        port: &str,
        cancel: &AtomicBool,
    ) -> DomainResult<ToolResult> {
        if !valid_serial_port(port) {
            return Err("Port série non autorisé. Choisissez un port USB série détecté.".into());
        }
        let dir = self.last_build(p)?;
        let result = tools::run(
            "esptool",
            &[
                "--chip".into(),
                "esp32".into(),
                "--port".into(),
                port.into(),
                "write_flash".into(),
                "0x0".into(),
                dir.join("build/merged-binary.bin").into_os_string(),
            ],
            &dir,
            &[],
            Duration::from_secs(120),
            cancel,
        )?;
        Ok(ToolResult {
            success: result.success,
            output: result.output,
            artifacts: vec![],
        })
    }
}
impl ManagedArduinoToolchain {
    fn manifest(&self, p: &ProjectSnapshot) -> PathBuf {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        (&p.firmware.target, &p.firmware.source).hash(&mut h);
        self.root.join(format!("build-{:016x}.json", h.finish()))
    }
    pub fn last_build(&self, p: &ProjectSnapshot) -> DomainResult<PathBuf> {
        let bytes = fs::read(self.manifest(p))
            .map_err(|_| "Compilez le firmware avant cette opération.")?;
        let info: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        if info["toolchain"].as_str() != Some("arduino-1.6.0-esp32-3.3.12")
            || info["source"].as_str() != Some(&p.firmware.source)
            || info["target"].as_str() != Some(&p.firmware.target)
        {
            return Err("Le firmware a changé. Recompilez avant de poursuivre.".into());
        }
        let dir = PathBuf::from(
            info["directory"]
                .as_str()
                .ok_or("Dossier de compilation invalide")?,
        )
        .canonicalize()
        .map_err(|e| e.to_string())?;
        let root = self.root.canonicalize().map_err(|e| e.to_string())?;
        if !dir.starts_with(root) || !dir.join("build/merged-binary.bin").is_file() {
            return Err("Image flash absente ou hors du dossier de compilation.".into());
        }
        Ok(dir)
    }
    pub fn emulate(&self, p: &ProjectSnapshot, cancel: &AtomicBool) -> DomainResult<ToolResult> {
        let dir = self.last_build(p)?;
        const FLASH_SIZE: usize = 4 * 1024 * 1024;
        let mut image = fs::read(dir.join("build/merged-binary.bin")).map_err(|e| e.to_string())?;
        if image.is_empty() || image.len() > FLASH_SIZE {
            return Err("Image ESP32 hors capacité de la flash 4 Mo du gabarit.".into());
        }
        image.resize(FLASH_SIZE, 0xff);
        fs::write(dir.join("build/emulation-flash.bin"), image).map_err(|e| e.to_string())?;
        let result = tools::run(
            "qemu",
            &[
                "-nographic".into(),
                "-machine".into(),
                "esp32".into(),
                "-drive".into(),
                "file=build/emulation-flash.bin,if=mtd,format=raw".into(),
                "-nic".into(),
                "none".into(),
                "-no-reboot".into(),
            ],
            &dir,
            &[],
            Duration::from_secs(8),
            cancel,
        )?;
        Ok(ToolResult {
            success: result.success || result.timed_out,
            output: format!(
                "Exécution UART limitée à 8 s ; couplage au circuit non disponible.\n{}",
                result.output
            ),
            artifacts: vec![],
        })
    }
}
pub fn valid_serial_port(port: &str) -> bool {
    if port.len() > 100
        || port.contains("..")
        || port
            .chars()
            .any(|c| !(c.is_ascii_alphanumeric() || "/._-".contains(c)))
    {
        return false;
    }
    if let Some(s) = port.strip_prefix("/dev/cu.usb") {
        return !s.is_empty() && !s.contains('/');
    }
    ["/dev/ttyUSB", "/dev/ttyACM", "COM"].iter().any(|prefix| {
        port.strip_prefix(prefix)
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
    })
}
pub fn serial_ports() -> Vec<String> {
    #[cfg(unix)]
    {
        let mut ports = fs::read_dir("/dev")
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .map(|e| e.path().display().to_string())
            .filter(|p| valid_serial_port(p))
            .collect::<Vec<_>>();
        ports.sort();
        ports
    }
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn QueryDosDeviceW(name: *const u16, target: *mut u16, length: u32) -> u32;
        }
        let mut buffer = vec![0u16; 65536];
        let length =
            unsafe { QueryDosDeviceW(std::ptr::null(), buffer.as_mut_ptr(), buffer.len() as u32) };
        if length == 0 {
            return vec![];
        }
        let mut ports = buffer[..length as usize]
            .split(|v| *v == 0)
            .filter(|s| !s.is_empty())
            .filter_map(|s| String::from_utf16(s).ok())
            .filter(|s| s.starts_with("COM") && valid_serial_port(s))
            .collect::<Vec<_>>();
        ports.sort();
        ports.dedup();
        ports
    }
    #[cfg(not(any(unix, windows)))]
    {
        vec![]
    }
}
