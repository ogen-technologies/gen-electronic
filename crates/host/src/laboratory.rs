//! Standalone worker entry point. Only validated data crosses this pipe.
use gen_application::laboratory::Laboratory;
use gen_domain::*;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Read, Write},
    sync::mpsc,
    time::Duration,
};

pub fn run() -> DomainResult<()> {
    let (sender, receiver) = mpsc::sync_channel::<DomainResult<Value>>(8);
    std::thread::spawn(move || {
        let mut stream = io::stdin().lock();
        loop {
            let mut line = String::new();
            match stream.by_ref().take(16_000_001).read_line(&mut line) {
                Ok(0) => break,
                Ok(_) if line.len() > 16_000_000 => {
                    let _ = sender.send(Err("Entrée trop volumineuse".into()));
                    break;
                }
                Ok(_) => {
                    if sender
                        .send(serde_json::from_str(&line).map_err(|e| e.to_string()))
                        .is_err()
                    {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });
    let mut lab: Option<Laboratory> = None;
    let mut start_request: Option<Value> = None;
    let mut output = io::stdout().lock();
    loop {
        match receiver.recv_timeout(Duration::from_millis(
            if lab.as_ref().is_some_and(Laboratory::is_active) {
                1
            } else {
                20
            },
        )) {
            Ok(request) => {
                let request_id = request
                    .as_ref()
                    .ok()
                    .and_then(|r| r["requestId"].as_u64())
                    .unwrap_or(0);
                let response=request.and_then(|mut request| {
                    if request["immediate"]==true && request["control"]["type"]=="input" {if let Some(lab)=&lab {request["control"]["stimulus"]["time"]=json!(lab.frame().sample.time);}}
                    match request["method"].as_str().ok_or("Commande de laboratoire absente")? {
                        "start"=> {
                            start_request=Some(request.clone());
                            if lab.is_some(){return Err("Session déjà initialisée".into());}
                            let id=request["id"].as_str().filter(|id|id.len()<=80).ok_or("Identifiant invalide")?.to_owned();
                            let project:ProjectSnapshot=serde_json::from_value(request["project"].clone()).map_err(|e|e.to_string())?;
                            let recipe:Option<SimulationRecipe>=serde_json::from_value(request["recipe"].clone()).map_err(|e|e.to_string())?;
                            let mut project=project;if let Some(recipe)=recipe {project.simulation_recipe=Some(recipe);}
                            let program=project.simulation_recipe.as_ref().and_then(|r|r.firmware.as_ref()).is_some_and(|b|b.mode=="program");
                            let mut next=Laboratory::new(id,project.clone(),None)?;
                            if program {let image=std::path::Path::new(request["image"].as_str().ok_or("Image ESP32 préparée absente")?);let root=std::path::Path::new(request["root"].as_str().ok_or("Dossier ESP32 absent")?);let firmware=gen_adapters::esp32::Esp32Session::start(&project,image,root)?;next.attach_firmware(Box::new(firmware));}
                            lab=Some(next);Ok(json!(lab.as_ref().unwrap().frame()))
                        },
                        "frame"=>Ok(json!(lab.as_ref().ok_or("Session absente")?.frame())),
                        "control"=>{if request["control"]["type"]=="reset"&&lab.as_ref().is_some_and(|lab|lab.frame().firmware.is_some()){let original=start_request.as_ref().ok_or("Recette ESP32 absente")?;let mut project:ProjectSnapshot=serde_json::from_value(original["project"].clone()).map_err(|e|e.to_string())?;let recipe:Option<SimulationRecipe>=serde_json::from_value(original["recipe"].clone()).map_err(|e|e.to_string())?;if let Some(recipe)=recipe{project.simulation_recipe=Some(recipe);}let id=original["id"].as_str().ok_or("Session absente")?.to_owned();let sequence=lab.as_ref().unwrap().frame().sequence+1;lab=None;let mut next=Laboratory::new(id,project.clone(),None)?;let firmware=gen_adapters::esp32::Esp32Session::start(&project,std::path::Path::new(original["image"].as_str().ok_or("Image absente")?),std::path::Path::new(original["root"].as_str().ok_or("Dossier absent")?))?;next.attach_firmware(Box::new(firmware));next.set_sequence(sequence);next.control(SimulationControl::Pause{})?;lab=Some(next);return Ok(json!(lab.as_ref().unwrap().frame()));}lab.as_mut().ok_or("Session absente")?.control(serde_json::from_value(request["control"].clone()).map_err(|e|e.to_string())?)?;Ok(json!(lab.as_ref().unwrap().frame()))},
                        "export"=>Ok(json!({"content":lab.as_ref().ok_or("Session absente")?.export(request["start"].as_f64().unwrap_or(0.),request["end"].as_f64().unwrap_or(f64::MAX),request["format"].as_str().unwrap_or("csv"))?})),
                        "trace"=>Ok(json!(lab.as_ref().ok_or("Session absente")?.trace(request["start"].as_f64().unwrap_or(0.),request["end"].as_f64().unwrap_or(f64::MAX),request["pixels"].as_u64().unwrap_or(1000).min(4096)as usize)?)),
                        _=>Err("Commande de laboratoire inconnue".into()),
                    }
                });
                let response = match response {
                    Ok(result) => json!({"requestId":request_id,"result":result}),
                    Err(error) => json!({"requestId":request_id,"error":error}),
                };
                serde_json::to_writer(&mut output, &response).map_err(|e| e.to_string())?;
                output
                    .write_all(b"\n")
                    .and_then(|_| output.flush())
                    .map_err(|e| e.to_string())?;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        if let Some(lab) = &mut lab {
            lab.tick();
        }
    }
    Ok(())
}
