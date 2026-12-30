//! Qualifies the exact production prompt, tokenizer budget, resolver and Rust preview.
//! --wire forwards HTTP data over stdio for restricted CI runners; no model is mocked.
use gen_adapters::local_assistant::LocalAssistant;
use gen_domain::*;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Write},
    sync::atomic::AtomicBool,
};
fn main() {
    if let Err(e) = run() {
        println!("{}", json!({"kind":"error","error":e}));
        std::process::exit(1)
    }
}
fn run() -> DomainResult<()> {
    let args: Vec<_> = std::env::args().collect();
    let file = args.get(1).ok_or("Fichier de demande absent")?;
    let request: AssistantRequest =
        serde_json::from_slice(&std::fs::read(file).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let catalog = gen_domain::catalog::builtin_catalog();
    let p = gen_domain::generator::generate(
        &DesignIntent {
            name: "Qualification IA".into(),
            template: "resistorLab".into(),
            input_voltage: 10.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &catalog,
    )?;
    let original = serde_json::to_value(&p).unwrap();
    let mut sequence = 0;
    let mut input = io::stdin().lock();
    let answer = if args.iter().any(|a| a == "--wire") {
        LocalAssistant.respond_with(&request, &p, &catalog, 32768, |path, body| {
            sequence += 1;
            println!(
                "{}",
                json!({"kind":"request","sequence":sequence,"path":path,"body":body})
            );
            io::stdout().flush().map_err(|e| e.to_string())?;
            let mut line = String::new();
            if input.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
                return Err("Transport d’évaluation fermé".into());
            }
            serde_json::from_str::<Value>(&line).map_err(|e| e.to_string())
        })?
    } else {
        LocalAssistant.respond_request(&request, &p, &catalog, &AtomicBool::new(false))?
    };
    let mut report = json!({"kind":"result","mode":request.mode,"target":request.target,"summary":answer.summary,"commands":answer.commands.len(),"originalUnchanged":serde_json::to_value(&p).unwrap()==original});
    if !answer.commands.is_empty() {
        let proposal = gen_application::assistant::preview(
            &p,
            answer,
            &catalog,
            "llama.cpp live qualification",
        )?;
        let candidate = gen_domain::commands::apply_batch(&p, &proposal.batch, &catalog)?;
        report["candidate"] = json!({"name":candidate.name,"board":candidate.board,"components":candidate.components,"nets":candidate.nets,"diagnostics":proposal.diagnostics});
        if candidate.components.iter().all(|c| {
            candidate
                .definitions
                .iter()
                .find(|d| d.id == c.definition_id)
                .is_some_and(|d| {
                    ["source", "resistor", "led", "capacitor"].contains(&d.kind.as_str())
                })
        }) {
            let settings = SimulationSettings {
                duration: 0.02,
                ..candidate.simulation_settings.clone()
            };
            let simulated =
                gen_domain::simulation::simulate(&candidate, &settings, &AtomicBool::new(false))?;
            report["measurements"] =
                serde_json::to_value(simulated.samples.last()).map_err(|e| e.to_string())?;
        }
    }
    println!("{report}");
    Ok(())
}
