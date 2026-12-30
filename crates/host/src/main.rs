use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    sync::{Arc, mpsc},
    thread,
};
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    id: u64,
    method: String,
    #[serde(default)]
    params: Value,
}
fn main() {
    // The local doctor must use the same paths and bundled engines as the app.
    // No project, recovery session or serial connection is needed for discovery.
    if std::env::args().nth(1).as_deref() == Some("--engines") {
        println!("{}", json!(gen_adapters::tools::statuses()));
        return;
    }
    if std::env::args().any(|a| a == "--laboratory-worker") {
        if let Err(e) = gen_host::laboratory::run() {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }
    let root = std::env::var_os("GEN_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".data"));
    let runtime = match gen_host::Runtime::new(root) {
        Ok(r) => Arc::new(r),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    let (tx, rx) = mpsc::channel::<Value>();
    let writer = thread::spawn(move || {
        let mut out = io::stdout().lock();
        for value in rx {
            if serde_json::to_writer(&mut out, &value).is_err() {
                break;
            }
            let _ = out.write_all(b"\n");
            let _ = out.flush();
        }
    });
    let mut workers: Vec<thread::JoinHandle<()>> = vec![];
    let mut input = io::stdin().lock();
    let mut line = String::new();
    loop {
        line.clear();
        match input.by_ref().take(16_000_002).read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        };
        if line.len() > 16_000_000 {
            let _ = tx.send(json!({"id":0,"error":"Requête trop volumineuse"}));
            // Close this stream: do not interpret an oversized request's tail as another request.
            break;
        }
        let request: Request = match serde_json::from_str(&line) {
            Ok(r) => r,
            Err(e) => {
                let _ = tx.send(json!({"id":0,"error":e.to_string()}));
                continue;
            }
        };
        workers.retain(|h| !h.is_finished());
        if workers.len() >= 16 {
            let _ = tx.send(json!({"id":request.id,"error":"Trop de tâches simultanées"}));
            continue;
        }
        let runtime = runtime.clone();
        let tx = tx.clone();
        workers.push(thread::spawn(move || {
            let response = match runtime.execute(&request.method, request.params, request.id) {
                Ok(result) => json!({"id":request.id,"result":result}),
                Err(error) => json!({"id":request.id,"error":error}),
            };
            let _ = tx.send(response);
        }));
    }
    runtime.shutdown();
    for worker in workers {
        let _ = worker.join();
    }
    drop(tx);
    let _ = writer.join();
}
