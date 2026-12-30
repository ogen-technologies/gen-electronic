//! A bounded request/response pipe to an isolated simulation worker.
use gen_domain::*;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    time::Duration,
};

pub struct LaboratoryWorker {
    sequence: u64,
    child: Child,
    input: Option<ChildStdin>,
    output: mpsc::Receiver<DomainResult<Value>>,
}
impl LaboratoryWorker {
    pub fn start(
        id: &str,
        p: &ProjectSnapshot,
        recipe: Option<SimulationRecipe>,
        image: Option<&std::path::Path>,
        root: &std::path::Path,
    ) -> DomainResult<(Self, SimulationFrame)> {
        let executable = if let Some(path) = std::env::var_os("GEN_SIMULATION_WORKER") {
            std::path::PathBuf::from(path)
        } else if cfg!(target_os = "linux") && std::path::Path::new("/proc/self/exe").is_file() {
            // Start the same worker revision even after a package update replaced its on-disk name.
            std::path::PathBuf::from("/proc/self/exe")
        } else {
            std::env::current_exe().map_err(|e| e.to_string())?
        };
        let mut child = Command::new(executable)
            .arg("--laboratory-worker")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Démarrage du laboratoire impossible : {e}"))?;
        let input = child.stdin.take();
        let stdout = child.stdout.take().ok_or("Canal de simulation absent")?;
        let (sender, output) = mpsc::sync_channel(4);
        std::thread::spawn(move || {
            let mut stream = BufReader::new(stdout);
            loop {
                let mut line = String::new();
                let read = stream.by_ref().take(8_000_001).read_line(&mut line);
                let result = match read {
                    Ok(0) => break,
                    Ok(_) if line.len() > 8_000_000 => {
                        Err("Réponse du laboratoire trop volumineuse".into())
                    }
                    Ok(_) => serde_json::from_str(&line)
                        .map_err(|e| format!("Protocole de simulation invalide : {e}")),
                    Err(e) => Err(e.to_string()),
                };
                let failed = result.is_err();
                if sender.send(result).is_err() || failed {
                    break;
                }
            }
        });
        let mut worker = Self {
            child,
            input,
            output,
            sequence: 0,
        };
        let frame = serde_json::from_value(worker.request(
            json!({"method":"start","id":id,"project":p,"recipe":recipe,"image":image,"root":root}),
        )?)
        .map_err(|e| e.to_string())?;
        Ok((worker, frame))
    }
    pub fn request(&mut self, mut request: Value) -> DomainResult<Value> {
        self.sequence += 1;
        request["requestId"] = json!(self.sequence);
        let bytes = serde_json::to_vec(&request).map_err(|e| e.to_string())?;
        if bytes.len() > 16_000_000 {
            return Err("Entrée de laboratoire limitée à 16 Mo".into());
        }
        let input = self.input.as_mut().ok_or("Laboratoire arrêté")?;
        input
            .write_all(&bytes)
            .and_then(|_| input.write_all(b"\n"))
            .and_then(|_| input.flush())
            .map_err(|e| e.to_string())?;
        let response = match self.output.recv_timeout(Duration::from_secs(20)) {
            Ok(response) => response?,
            Err(_) => {
                self.input.take();
                let _ = self.child.kill();
                let _ = self.child.wait();
                return Err(
                    "Le laboratoire ne répond plus ; fermez cet essai puis relancez-le".into(),
                );
            }
        };
        if response["requestId"].as_u64() != Some(self.sequence) {
            self.input.take();
            let _ = self.child.kill();
            return Err("Réponse du laboratoire désynchronisée ; session arrêtée".into());
        }
        if let Some(error) = response.get("error").and_then(Value::as_str) {
            return Err(error.into());
        }
        response
            .get("result")
            .cloned()
            .ok_or("Réponse du laboratoire absente".into())
    }
}
impl Drop for LaboratoryWorker {
    fn drop(&mut self) {
        self.input.take();
        for _ in 0..20 {
            if self.child.try_wait().ok().flatten().is_some() {
                return;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
