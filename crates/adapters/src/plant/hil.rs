//! The PLC is the Modbus TCP client. This server exposes only the simulated machine.
use super::Plant;
use gen_domain::*;
use serde_json::{Value, json};
use std::{
    io::{ErrorKind, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

pub struct Bench {
    stop: Arc<AtomicBool>,
    state: Arc<Mutex<Value>>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Drop for Bench {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}
fn allowed(ip: Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_private() || ip.is_link_local()
}
impl Bench {
    pub fn start(
        project: &ProjectSnapshot,
        root: &Path,
        bind: Ipv4Addr,
        peer: Ipv4Addr,
        port: u16,
    ) -> DomainResult<Self> {
        if !allowed(bind) || !allowed(peer) || port < 1024 {
            return Err("Choisissez une interface et un automate du réseau local, avec un port entre 1024 et 65535".into());
        }
        let a = project.assembly.as_ref().ok_or("Montage absent")?;
        let cfg = a
            .plant
            .as_ref()
            .ok_or("Configurez au moins un actionneur")?;
        if cfg.axes.is_empty() {
            return Err("Le banc demande au moins un actionneur".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        let plant = Plant::new(a, cfg, &root.join("jobs"), &stop)?;
        let listener = TcpListener::bind((bind, port))
            .map_err(|e| format!("Ouverture du banc impossible : {e}"))?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let axes: Vec<_> = cfg.axes.iter().map(|a| a.part_id.clone()).collect();
        let state = Arc::new(Mutex::new(
            json!({"phase":"waiting","address":format!("{bind}:{port}"),"peer":peer.to_string(),"axes":axes,"revision":project.revision,"cycles":0,"late":0}),
        ));
        let shared = state.clone();
        let cancel = stop.clone();
        let project = project.clone();
        let mut record = crate::machine_trace::Recording::begin(root)?;
        let worker = thread::spawn(move || {
            let mut samples = Vec::new();
            let mut stride = 1usize;
            let mut count = 0usize;
            let mut last = None;
            let result = serve(plant, listener, peer, &axes, &cancel, &shared, |sample| {
                record.append(sample)?;
                count += 1;
                if count % stride == 0 {
                    samples.push(sample.clone());
                }
                if samples.len() > 240 {
                    samples = std::mem::take(&mut samples)
                        .into_iter()
                        .step_by(2)
                        .collect();
                    stride *= 2;
                }
                last = Some(sample.clone());
                Ok(())
            });
            let mut reason = result.err().unwrap_or_else(|| "Banc arrêté".into());
            if let Ok(mut s) = shared.lock() {
                s["phase"] = json!("stopped");
                s["reason"] = json!(reason);
            }
            let mut id = None;
            if let Some(last) = last {
                let duration = last.time;
                if samples.last().is_none_or(|s| s.time != duration) {
                    samples.push(last)
                }
                let timing = shared
                    .lock()
                    .map(
                        |v| json!({"cycles":v["cycles"],"late":v["late"],"maxLagMs":v["maxLagMs"]}),
                    )
                    .unwrap_or(Value::Null);
                let report = MachineReport {
                    recording: String::new(),
                    revision: project.revision,
                    duration,
                    samples,
                    frames: vec![],
                    consoles: Default::default(),
                    dropped: 0,
                    steps: (count * 10).min(u32::MAX as usize) as u32,
                    notes: vec![reason.clone()],
                };
                match record.finish(&project,json!({"mode":"hil","duration":duration,"peer":peer.to_string(),"timing":timing,"end":reason}),report){
                    Ok(r)=>id=Some(r.recording),Err(e)=>reason.push_str(&format!(" · Enregistrement incomplet : {e}"))
                }
            }
            if let Ok(mut s) = shared.lock() {
                s["phase"] = json!("stopped");
                s["reason"] = json!(reason);
                s["recording"] = json!(id);
            }
        });
        Ok(Self {
            stop,
            state,
            worker: Some(worker),
        })
    }
    pub fn status(&self) -> Value {
        self.state.lock().map(|s| s.clone()).unwrap_or(Value::Null)
    }
}
fn pair(p: &[u8], i: usize) -> u16 {
    u16::from_be_bytes([p[i], p[i + 1]])
}
fn response(p: &[u8], outputs: &mut [u16], inputs: &[u16]) -> Result<(Vec<u8>, bool), u8> {
    let f = p[0];
    if ![3, 4, 6, 16].contains(&f) {
        return Err(1);
    }
    if p.len() < 5 {
        return Err(3);
    }
    let address = pair(p, 1) as usize;
    let n = pair(p, 3) as usize;
    match f {
        3 | 4 => {
            let registers = if f == 3 { &*outputs } else { inputs };
            if p.len() != 5 || !(1..=125).contains(&n) {
                return Err(3);
            }
            let words = registers.get(address..address + n).ok_or(2u8)?;
            let mut out = vec![f, (2 * n) as u8];
            for w in words {
                out.extend(w.to_be_bytes());
            }
            Ok((out, false))
        }
        6 => {
            if p.len() != 5 || n > 10000 {
                return Err(3);
            }
            *outputs.get_mut(address).ok_or(2u8)? = n as u16;
            Ok((p.to_vec(), true))
        }
        _ => {
            if !(1..=123).contains(&n)
                || p.get(5).copied() != Some((2 * n) as u8)
                || p.len() != 6 + n * 2
            {
                return Err(3);
            }
            let values: Vec<_> = p[6..].chunks_exact(2).map(|v| pair(v, 0)).collect();
            if values.iter().any(|v| *v > 10000) {
                return Err(3);
            }
            outputs
                .get_mut(address..address + n)
                .ok_or(2u8)?
                .copy_from_slice(&values);
            Ok((p[..5].to_vec(), true))
        }
    }
}
fn serve(
    mut plant: Plant,
    listener: TcpListener,
    peer: Ipv4Addr,
    axes: &[String],
    stop: &AtomicBool,
    state: &Mutex<Value>,
    mut on_sample: impl FnMut(&MachineSample) -> DomainResult<()>,
) -> DomainResult<()> {
    let mut socket: Option<TcpStream> = None;
    let mut rx = Vec::new();
    let mut tx = Vec::new();
    let mut buf = [0u8; 1024];
    let mut outputs = vec![0u16; axes.len()];
    let mut inputs = vec![0u16; 16 + axes.len() * 3];
    let mut written = false;
    let mut heartbeat = Instant::now();
    let mut tick = Instant::now();
    let mut cycles = 0u64;
    let mut late = 0u64;
    let mut max_lag = 0.;
    while !stop.load(Ordering::Relaxed) {
        if socket.is_none() {
            match listener.accept() {
                Ok((s, SocketAddr::V4(remote))) if *remote.ip() == peer => {
                    s.set_nonblocking(true)
                        .and_then(|_| s.set_nodelay(true))
                        .map_err(|e| e.to_string())?;
                    socket = Some(s);
                    heartbeat = Instant::now();
                    tick = heartbeat;
                }
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        if let Some(s) = &mut socket {
            match s.read(&mut buf) {
                Ok(0) => return Err("Automate déconnecté. Réarmez le banc pour reprendre.".into()),
                Ok(n) => rx.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                Err(e) => return Err(e.to_string()),
            }
            while rx.len() >= 7 {
                let len = pair(&rx, 4) as usize;
                if pair(&rx, 2) != 0 || !(2..=254).contains(&len) {
                    return Err("En-tête Modbus TCP invalide".into());
                }
                if rx.len() < 6 + len {
                    break;
                }
                let frame: Vec<_> = rx.drain(..6 + len).collect();
                if frame[6] != 1 {
                    continue;
                }
                let (reply, changed) = response(&frame[7..], &mut outputs, &inputs)
                    .unwrap_or_else(|e| (vec![frame[7] | 0x80, e], false));
                tx.extend_from_slice(&frame[..4]);
                tx.extend(((reply.len() + 1) as u16).to_be_bytes());
                tx.push(frame[6]);
                tx.extend(reply);
                if changed {
                    written = true;
                    heartbeat = Instant::now();
                }
            }
            if tx.len() > 8192 {
                return Err("L’automate ne lit plus les réponses".into());
            }
            if !tx.is_empty() {
                match s.write(&tx) {
                    Ok(n) => {
                        tx.drain(..n);
                    }
                    Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                    Err(e) => return Err(e.to_string()),
                }
            }
            if heartbeat.elapsed() > Duration::from_secs(2) {
                return Err("Consigne absente depuis 2 s. Réarmement requis.".into());
            }
            let now = Instant::now();
            if now >= tick {
                let lag = (now - tick).as_secs_f64();
                max_lag = f64::max(max_lag, lag);
                if lag > 0.02 {
                    late += 1;
                }
                if lag > 0.2 {
                    return Err("Retard supérieur à 200 ms. Banc interrompu.".into());
                }
                let demands: Vec<_> = outputs.iter().map(|v| *v as f64 / 10000.).collect();
                if written {
                    for _ in 0..10 {
                        if stop.load(Ordering::Relaxed) {
                            return Ok(());
                        }
                        if heartbeat.elapsed() >= Duration::from_secs(2) {
                            return Err("Consigne absente depuis 2 s. Réarmement requis.".into());
                        }
                        plant.step(0.002, &demands, false);
                    }
                }
                tick += Duration::from_millis(20);
                cycles += 1;
                let f = plant.frame();
                inputs[0] = u16::from(written);
                inputs[1] = late.min(u16::MAX as u64) as u16;
                inputs[2] = cycles as u16;
                for (i, id) in axes.iter().enumerate() {
                    inputs[16 + 3 * i] = (10. * f.positions.get(id).copied().unwrap_or(0.))
                        .round()
                        .clamp(-32768., 32767.) as i16
                        as u16;
                    for (j, k) in ["A", "B"].iter().enumerate() {
                        inputs[17 + 3 * i + j] = (1000.
                            * f.signals
                                .get(&format!("{id}/{k} (bar)"))
                                .copied()
                                .unwrap_or(0.))
                        .round()
                        .clamp(-32768., 32767.)
                            as i16 as u16;
                    }
                }
                let sample = MachineSample {
                    electrical: Default::default(),
                    time: cycles as f64 * 0.02,
                    positions: f.positions,
                    poses: f.poses,
                    signals: f.signals,
                    wires: Default::default(),
                    temperatures: Default::default(),
                };
                if written {
                    on_sample(&sample)?;
                }
                if let Ok(mut v) = state.lock() {
                    v["phase"] = json!(if written { "running" } else { "connected" });
                    v["cycles"] = json!(cycles);
                    v["late"] = json!(late);
                    v["maxLagMs"] = json!(max_lag * 1000.);
                    v["sample"] = json!(sample);
                }
            }
        }
        thread::sleep(Duration::from_millis(1));
    }
    Ok(())
}
