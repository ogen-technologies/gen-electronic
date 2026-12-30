//! A recording becomes visible only after the last sample and its manifest are durable.
use gen_domain::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, BufWriter, Write},
    path::{Path, PathBuf},
};
pub struct Recording {
    dir: tempfile::TempDir,
    writer: BufWriter<File>,
    bytes: usize,
    samples: usize,
    destination: PathBuf,
}
impl Recording {
    pub fn begin(root: &Path) -> DomainResult<Self> {
        let parent = root.join("recordings");
        fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
        let dir = tempfile::Builder::new()
            .prefix(".pending-")
            .tempdir_in(&parent)
            .map_err(|e| e.to_string())?;
        let name = dir
            .path()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .replace(".pending-", "run-");
        let file = File::create(dir.path().join("samples.jsonl")).map_err(|e| e.to_string())?;
        Ok(Self {
            dir,
            writer: BufWriter::new(file),
            bytes: 0,
            samples: 0,
            destination: parent.join(name),
        })
    }
    pub fn append(&mut self, sample: &MachineSample) -> DomainResult<()> {
        let line = serde_json::to_vec(sample).map_err(|e| e.to_string())?;
        self.bytes += line.len() + 1;
        if self.bytes > 128_000_000 {
            return Err(
                "Enregistrement supérieur à 128 Mo. Réduisez la durée ou le montage.".into(),
            );
        }
        self.writer
            .write_all(&line)
            .and_then(|_| self.writer.write_all(b"\n"))
            .map_err(|e| e.to_string())?;
        self.samples += 1;
        Ok(())
    }
    pub fn finish(
        mut self,
        project: &ProjectSnapshot,
        conditions: Value,
        mut report: MachineReport,
    ) -> DomainResult<MachineReport> {
        self.writer
            .flush()
            .and_then(|_| self.writer.get_ref().sync_all())
            .map_err(|e| e.to_string())?;
        drop(self.writer);
        crate::storage::atomic_write(
            &self.dir.path().join("project.json"),
            &serde_json::to_vec(project).map_err(|e| e.to_string())?,
        )?;
        crate::storage::atomic_write(
            &self.dir.path().join("bus.json"),
            &serde_json::to_vec(&report.frames).map_err(|e| e.to_string())?,
        )?;
        crate::storage::atomic_write(&self.dir.path().join("manifest.json"),&serde_json::to_vec_pretty(&json!({"version":1,"engine":env!("CARGO_PKG_VERSION"),"projectId":project.id,"revision":project.revision,"units":{"time":"s","position":"mm","rotation":"deg","pressure":"bar","temperature":"°C"},"modelRevision":qualification::machine_revision(project),"caseId":crate::project_file::digest(&serde_json::to_vec(&conditions).map_err(|e|e.to_string())?),"conditions":conditions,"sampleCount":self.samples})).map_err(|e|e.to_string())?)?;
        report.recording = self
            .destination
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into();
        crate::storage::atomic_write(
            &self.dir.path().join("preview.json"),
            &serde_json::to_vec(&report).map_err(|e| e.to_string())?,
        )?;
        fs::rename(self.dir.path(), &self.destination).map_err(|e| e.to_string())?;
        Ok(report)
    }
}
pub fn page(root: &Path, id: &str, start: usize, count: usize) -> DomainResult<Value> {
    if !(1..=256).contains(&count) {
        return Err("Page de trace invalide".into());
    }
    let dir = directory(root, id)?;
    let manifest: Value = serde_json::from_slice(
        &fs::read(dir.join("manifest.json")).map_err(|_| "Enregistrement absent")?,
    )
    .map_err(|e| e.to_string())?;
    let mut samples = vec![];
    let mut bytes = 0;
    for line in BufReader::new(File::open(dir.join("samples.jsonl")).map_err(|e| e.to_string())?)
        .lines()
        .skip(start)
        .take(count)
    {
        let line = line.map_err(|e| e.to_string())?;
        if !samples.is_empty() && bytes + line.len() > 2_000_000 {
            break;
        }
        bytes += line.len();
        samples.push(serde_json::from_str::<MachineSample>(&line).map_err(|e| e.to_string())?);
    }
    Ok(json!({"manifest":manifest,"samples":samples,"next":start+samples.len()}))
}

/// Evidence for inference comes from the engine-owned recording in this project.
pub fn evidence(
    root: &Path,
    id: &str,
    project: &ProjectSnapshot,
    time: f64,
) -> DomainResult<Value> {
    if !time.is_finite() || !(0.0..=3600.).contains(&time) {
        return Err("Instant de trace invalide".into());
    }
    let first = page(root, id, 0, 1)?;
    let dir = root.join("recordings").join(id);
    let recorded = gen_domain::document::decode(
        &fs::read(dir.join("project.json")).map_err(|e| e.to_string())?,
    )?;
    if &recorded != project {
        return Err("L’essai appartient à une autre révision du montage".into());
    }
    let mut selected = None;
    for line in
        BufReader::new(File::open(dir.join("samples.jsonl")).map_err(|e| e.to_string())?).lines()
    {
        let sample: MachineSample =
            serde_json::from_str(&line.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        if sample.time > time && selected.is_some() {
            break;
        }
        selected = Some(sample);
    }
    let s = selected.ok_or("Trace vide")?;
    Ok(
        json!({"origin":"simulation Rust enregistrée","recording":id,"revision":project.revision,"time_s":s.time,
        "qualification":project.assembly.as_ref().and_then(|a|a.qualification.as_ref()),"modelRevision":first["manifest"]["modelRevision"],"conditions":first["manifest"]["conditions"],"positions_mm_or_deg":s.positions.iter().take(24).collect::<BTreeMap<_,_>>(),
        "signals":s.signals.iter().take(24).collect::<BTreeMap<_,_>>(),"wires_A_V_W":s.wires.iter().take(16).collect::<BTreeMap<_,_>>(),
        "caseTemperature_C":s.temperatures.iter().take(16).collect::<BTreeMap<_,_>>() }),
    )
}

fn directory(root: &Path, id: &str) -> DomainResult<PathBuf> {
    if !id.starts_with("run-")
        || id.len() > 32
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("Identifiant d’essai invalide".into());
    }
    Ok(root.join("recordings").join(id))
}
fn read_json<T: serde::de::DeserializeOwned>(file: PathBuf) -> DomainResult<T> {
    serde_json::from_reader(BufReader::new(File::open(file).map_err(|e| e.to_string())?))
        .map_err(|e| e.to_string())
}
pub fn list(root: &Path, p: &ProjectSnapshot) -> DomainResult<Vec<Value>> {
    let parent = root.join("recordings");
    if !parent.is_dir() {
        return Ok(vec![]);
    }
    let mut items = vec![];
    for entry in fs::read_dir(parent).map_err(|e| e.to_string())?.flatten() {
        let id = entry.file_name();
        let Some(id) = id.to_str() else { continue };
        let Ok(dir) = directory(root, id) else {
            continue;
        };
        let Ok(manifest) = read_json::<Value>(dir.join("manifest.json")) else {
            continue;
        };
        if manifest["projectId"] == p.id
            && manifest["revision"] == p.revision
            && dir.join("preview.json").is_file()
        {
            let when = entry.metadata().ok().and_then(|m| m.modified().ok());
            items.push((when,json!({"id":id,"conditions":manifest["conditions"],"sampleCount":manifest["sampleCount"]})));
        }
    }
    items.sort_by_key(|v| std::cmp::Reverse(v.0));
    Ok(items.into_iter().take(100).map(|v| v.1).collect())
}
pub fn reopen(root: &Path, id: &str, p: &ProjectSnapshot) -> DomainResult<MachineReport> {
    let dir = directory(root, id)?;
    if read_json::<ProjectSnapshot>(dir.join("project.json"))? != *p {
        return Err("La configuration de cet essai diffère du projet ouvert".into());
    }
    read_json(dir.join("preview.json"))
}
pub fn channel_csv(root: &Path, id: &str, channel: &str) -> DomainResult<String> {
    use std::fmt::Write;
    let Some((kind, key)) = channel.split_once('/') else {
        return Err("Signal invalide".into());
    };
    let mut csv = String::from("time_s,value\n");
    for line in BufReader::new(
        File::open(directory(root, id)?.join("samples.jsonl")).map_err(|e| e.to_string())?,
    )
    .lines()
    {
        let frame: MachineSample =
            serde_json::from_str(&line.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let value = match kind {
            "j" => frame.positions.get(key).copied(),
            "px" => frame.poses.get(key).map(|p| p.position.x),
            "py" => frame.poses.get(key).map(|p| p.position.y),
            "pz" => frame.poses.get(key).map(|p| p.position.z),
            "s" => frame.signals.get(key).copied(),
            "w" => frame.wires.get(key).map(|w| w.current * 1000.),
            "v" => frame.electrical.get(key).map(|v| v.voltage),
            "i" => frame.electrical.get(key).map(|v| v.current),
            "t" => frame.temperatures.get(key).copied(),
            _ => None,
        }
        .ok_or("Signal absent dans cet essai")?;
        writeln!(csv, "{},{}", frame.time, value).map_err(|e| e.to_string())?;
        if csv.len() > 10_000_000 {
            return Err("Signal CSV supérieur à 10 Mo".into());
        }
    }
    Ok(csv)
}
