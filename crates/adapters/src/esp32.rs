//! Isolated PICSimLab/QEMU ABI adapter, lockstep at GPIO/ADC/PWM events and deadlines.
mod adc;
use crate::tools;
use gen_application::firmware_runtime::FirmwareRuntime;
use gen_domain::{simulation::engine::Circuit, *};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Duration,
};
pub struct Esp32Session {
    child: Child,
    input: Option<ChildStdin>,
    lines: mpsc::Receiver<String>,
    component: String,
    project: ProjectSnapshot,
    time: f64,
    uart: Vec<u8>,
    events: u64,
    drive: BTreeMap<u32, (bool, bool)>,
    pending: Vec<String>,
    directory: std::path::PathBuf,
}
impl Esp32Session {
    pub fn start(p: &ProjectSnapshot, image: &Path, root: &Path) -> DomainResult<Self> {
        let binding = p
            .simulation_recipe
            .as_ref()
            .and_then(|r| r.firmware.as_ref())
            .ok_or("Liaison ESP32 absente")?;
        Self::start_component(p, &binding.component_id, image, root)
    }
    pub(crate) fn start_component(
        p: &ProjectSnapshot,
        component: &str,
        image: &Path,
        root: &Path,
    ) -> DomainResult<Self> {
        let c = p
            .components
            .iter()
            .find(|c| c.id == component)
            .ok_or("ESP32 absent")?;
        if c.definition_id != "esp32-devkit" {
            return Err(
                "Le profil de co-simulation qualifié vise esp32-devkit (ESP32 LX6 classique)"
                    .into(),
            );
        }
        let native = tools::native_dir();
        let executable = tools::executable("bridge")
            .ok_or("Le moteur ESP32 natif est absent de cette installation")?;
        let directory = tools::work_dir(root, "esp32", p.revision)?;
        let mut flash = fs::read(image).map_err(|e| e.to_string())?;
        if flash.is_empty() || flash.len() > 4 * 1024 * 1024 {
            return Err("Image flash ESP32 invalide".into());
        }
        flash.resize(4 * 1024 * 1024, 255);
        fs::write(directory.join("flash.bin"), flash).map_err(|e| e.to_string())?;
        let mut efuse = [0u8; 124];
        efuse[13] = 0x80;
        efuse[22] = 0x10;
        efuse[17] = 1;
        efuse[9] = 2;
        efuse[4] = 1;
        let mut crc = 0u8;
        for b in &efuse[4..10] {
            crc ^= b;
            for _ in 0..8 {
                crc = if crc & 1 != 0 {
                    (crc >> 1) ^ 0x8c
                } else {
                    crc >> 1
                };
            }
        }
        efuse[10] = crc;
        fs::write(directory.join("efuse.bin"), efuse).map_err(|e| e.to_string())?;
        let sandbox = tools::executable("build-sandbox")
            .ok_or("Isolation du moteur ESP32 absente de cette installation")?;
        fs::create_dir_all(directory.join("tmp")).map_err(|e| e.to_string())?;
        let mut command = Command::new(sandbox);
        command
            .arg(&directory)
            .arg(&native)
            .arg(&directory)
            .arg(executable)
            .arg(native.join(if cfg!(windows) {
                "lib/libqemu-xtensa.dll"
            } else {
                "lib/libqemu-xtensa.so"
            }))
            .arg(native.join("share/esp32"))
            .current_dir(&directory)
            .env("LD_LIBRARY_PATH", native.join("lib"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child = command
            .spawn()
            .map_err(|e| format!("Démarrage ESP32 impossible : {e}"))?;
        let input = child.stdin.take();
        let output = child.stdout.take().ok_or("Sortie ESP32 absente")?;
        let stderr = child.stderr.take().ok_or("Journal ESP32 absent")?;
        let (sender, lines) = mpsc::sync_channel(4096);
        std::thread::spawn(move || {
            let mut reader = BufReader::new(output);
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) if line.len() > 4096 => break,
                    Ok(_) => {
                        if sender.send(line).is_err() {
                            break;
                        }
                    }
                }
            }
        });
        let errors = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let shared = errors.clone();
        let stderr_thread = std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Ok(mut log) = shared.lock() {
                    if log.len() < 16000 {
                        log.push_str(&line);
                        log.push('\n');
                    }
                }
            }
        });
        let mut result = Self {
            child,
            input,
            lines,
            component: c.id.clone(),
            project: p.clone(),
            time: 0.,
            uart: Vec::new(),
            events: 0,
            drive: BTreeMap::new(),
            pending: vec![],
            directory,
        };
        let mut ready = false;
        for _ in 0..8192 {
            match result.lines.recv_timeout(Duration::from_secs(15)) {
                Ok(line) => {
                    if line.starts_with("READY 1 ") {
                        ready = true;
                    } else if line.starts_with("SYNC ") {
                        if !ready {
                            return Err("Protocole ESP32 incompatible".into());
                        }
                        return Ok(result);
                    } else {
                        result.pending.push(line);
                    }
                }
                Err(_) => {
                    let _ = result.child.kill();
                    let status = result.child.wait().ok();
                    let _ = stderr_thread.join();
                    return Err(format!(
                        "Le moteur ESP32 n’a pas démarré ({status:?}) : {}",
                        errors.lock().map(|s| s.clone()).unwrap_or_default()
                    ));
                }
            }
        }
        Err("Démarrage ESP32 hors budget".into())
    }
    fn send(&mut self, s: &str) -> DomainResult<()> {
        let input = self.input.as_mut().ok_or("ESP32 arrêté")?;
        input
            .write_all(s.as_bytes())
            .and_then(|_| input.flush())
            .map_err(|e| e.to_string())
    }
    fn inputs(&mut self, circuit: &Circuit) -> DomainResult<()> {
        let sample = circuit.snapshot();
        let c = self
            .project
            .components
            .iter()
            .find(|c| c.id == self.component)
            .ok_or("ESP32 absent")?;
        let d = gen_domain::catalog::definition(&self.project, &c.definition_id)?;
        let ground = gen_domain::catalog::component_ground(&self.project, &c.id)
            .and_then(|n| sample.nodes.get(&n.id))
            .copied()
            .unwrap_or(0.);
        let mut commands = String::new();
        for pin in &d.pins {
            let Some(net) = self.project.nets.iter().find(|n| {
                n.nodes
                    .iter()
                    .any(|n| n.component_id == c.id && n.pin_id == pin.id)
            }) else {
                continue;
            };
            let voltage = sample.nodes.get(&net.id).copied().unwrap_or(0.) - ground;
            if !(-0.3..=3.6).contains(&voltage) && pin.name != "GND" && pin.name != "5V" {
                return Err(format!(
                    "{}.{} : {voltage:.2} V hors domaine GPIO/ADC 0–3,3 V du modèle ; ajoutez une adaptation de niveau",
                    c.reference, pin.name
                ));
            }
            let channel = match pin.name.as_str() {
                "VP" => Some(0),
                "VN" => Some(3),
                "IO32" => Some(4),
                "IO33" => Some(5),
                "IO34" => Some(6),
                "IO35" => Some(7),
                "IO4" => Some(8),
                "IO0" => Some(9),
                "IO2" => Some(10),
                "IO15" => Some(11),
                "IO13" => Some(12),
                "IO12" => Some(13),
                "IO14" => Some(14),
                "IO27" => Some(15),
                "IO25" => Some(16),
                "IO26" => Some(17),
                _ => None,
            };
            if let Some(channel) = channel {
                commands.push_str(&format!(
                    "ADC {channel} {}\n",
                    adc::quantize(channel, voltage)
                ));
            }
            if let Ok(id) = pin.id.parse::<u32>() {
                if !self.drive.get(&id).is_some_and(|d| d.0)
                    && (pin.name.starts_with("IO")
                        || ["VP", "VN", "TX", "RX"].contains(&pin.name.as_str()))
                {
                    commands.push_str(&format!(
                        "DIN {id} {}\n",
                        if voltage > 1.65 { 1 } else { 0 }
                    ));
                }
            }
        }
        self.send(&commands)
    }
    pub(crate) fn receive(&mut self, byte: u8) -> DomainResult<()> {
        self.send(&format!("RX 2 {byte}\n"))
    }
    /// Park this CPU at its first native I/O event or the requested nanosecond barrier.
    pub(crate) fn barrier(
        &mut self,
        circuit: &Circuit,
        deadline: u64,
    ) -> DomainResult<(u64, Vec<String>)> {
        self.inputs(circuit)?;
        self.send(&format!("RUN {deadline}\n"))?;
        let mut events = std::mem::take(&mut self.pending);
        loop {
            let line = self
                .lines
                .recv_timeout(Duration::from_secs(5))
                .map_err(|_| "Horloge du processeur interrompue")?;
            if let Some(stamp) = line.strip_prefix("SYNC ") {
                let ns = stamp
                    .trim()
                    .parse::<u64>()
                    .map_err(|_| "Horloge native invalide")?;
                if ns > deadline + 10 || (ns as f64) * 1e-9 + 1e-8 < self.time {
                    return Err(format!("Horloge native hors intervalle ({ns}/{deadline})"));
                }
                self.time = ns as f64 * 1e-9;
                return Ok((ns, events));
            }
            if events.len() > 4096 {
                return Err("Trop d’événements avant synchronisation".into());
            }
            events.push(line);
        }
    }
    pub(crate) fn apply(&mut self, circuit: &mut Circuit, line: &str) -> DomainResult<()> {
        let words: Vec<_> = line.split_whitespace().collect();
        let kind = words.first().copied().unwrap_or("");
        match kind {
            "I2C" => {
                if words.len() != 7 {
                    return Err("Événement I²C natif mal formé".into());
                }
                let address = words[3].parse::<u8>().map_err(|_| "Adresse I²C invalide")?;
                let event = words[4]
                    .parse::<u16>()
                    .map_err(|_| "Événement I²C invalide")?;
                let response =
                    circuit.i2c_event(&self.component, words[5], words[6], address, event)?;
                self.send(&format!("I2C_REPLY {response}\n"))?;
                self.events += 1;
            }
            "GPIO" | "DIR" => {
                let pin: u32 = words
                    .get(2)
                    .ok_or("Broche native absente")?
                    .parse()
                    .map_err(|_| "Broche native invalide")?;
                if !(1..=38).contains(&pin) {
                    return Err("Broche native hors limites".into());
                }
                let value = words.get(3) == Some(&"1");
                let entry = self.drive.entry(pin).or_default();
                if kind == "DIR" {
                    entry.0 = value;
                } else {
                    entry.1 = value;
                }
                let voltage = if entry.0 {
                    Some(if entry.1 { 3.3 } else { 0. })
                } else {
                    None
                };
                let reference = PinRef {
                    component_id: self.component.clone(),
                    pin_id: pin.to_string(),
                };
                if self
                    .project
                    .nets
                    .iter()
                    .any(|n| n.nodes.contains(&reference))
                {
                    circuit.set_pin_voltage(&reference, voltage)?;
                }
                self.events += 1;
            }
            "UART" => {
                let byte: u8 = words
                    .get(3)
                    .ok_or("Octet UART absent")?
                    .parse()
                    .map_err(|_| "Octet UART invalide")?;
                if words.get(2) == Some(&"0") && self.uart.len() < 32768 {
                    self.uart.push(byte);
                }
            }
            "PWM" => self.events += 1,
            "UNSUPPORTED" => {
                return Err(format!(
                    "Périphérique ESP32 non pris en charge : {}. Cet essai s’arrête ; aucun stimulus de banc ne remplace votre programme.",
                    words.get(2).unwrap_or(&"inconnu")
                ));
            }
            _ => return Err(format!("Protocole ESP32 inattendu : {kind}")),
        }
        Ok(())
    }
}
impl FirmwareRuntime for Esp32Session {
    fn advance(
        &mut self,
        circuit: &mut Circuit,
        until: f64,
        cancel: &AtomicBool,
        record: &mut dyn FnMut(&SimulationSample) -> DomainResult<()>,
    ) -> DomainResult<()> {
        let ns = (until * 1e9).floor() as u64;
        for line in std::mem::take(&mut self.pending) {
            self.apply(circuit, &line)?;
        }
        self.inputs(circuit)?;
        self.send(&format!("RUN {ns}\n"))?;
        let mut pending: Vec<String> = vec![];
        for _ in 0..20000 {
            if cancel.load(Ordering::Relaxed) {
                return Err("Exécution ESP32 annulée".into());
            }
            let line = self
                .lines
                .recv_timeout(Duration::from_secs(5))
                .map_err(|_| "Le programme ESP32 ne répond plus au temps virtuel ; essai arrêté")?;
            if let Some(time) = line.strip_prefix("SYNC ") {
                let next = time
                    .trim()
                    .parse::<u64>()
                    .map_err(|_| "Horloge ESP32 invalide")? as f64
                    * 1e-9;
                if next + 1e-9 < self.time || next > until + 1e-8 {
                    return Err("Désynchronisation des horloges circuit/ESP32".into());
                }
                while circuit.time() + 1e-12 < next {
                    circuit.advance_step(next, cancel)?;
                    if let Some(left) = circuit.take_discontinuity() {
                        record(&left)?;
                    }
                    record(&circuit.snapshot())?;
                }
                self.time = next;
                for line in pending.drain(..) {
                    self.apply(circuit, &line)?;
                }
                record(&circuit.snapshot())?;
                if next + 1e-9 >= until {
                    return Ok(());
                }
                self.inputs(circuit)?;
                self.send(&format!("RUN {ns}\n"))?;
            } else {
                pending.push(line);
            }
        }
        Err("Budget des événements ESP32 dépassé".into())
    }
    fn telemetry(&self) -> FirmwareTelemetry {
        FirmwareTelemetry{target:"ESP32 LX6 · QEMU/PICSimLab".into(),virtual_time:self.time,uart:String::from_utf8_lossy(&self.uart).into_owned(),io_events:self.events,limitations:vec!["GPIO 3,3 V avec impédance de sortie estimée ; ADC 12 bits, profil 11 dB fixe et Vref nominal 1,107 V (hors calibration constructeur)".into(),"Temps virtuel synchronisé ; précision cycle et comportement RF non qualifiés. I²C : LCD PCF8574 et OLED SSD1306 en écriture, nets/adresses/alimentation vérifiés ; formes analogiques SDA/SCL non reproduites. SPI matériel et RMT externes arrêtent cet essai.".into()]}
    }
}
impl Drop for Esp32Session {
    fn drop(&mut self) {
        if let Some(mut input) = self.input.take() {
            let _ = input.write_all(b"QUIT\n");
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.directory);
    }
}
