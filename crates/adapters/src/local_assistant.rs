//! Loopback-only, bounded llama.cpp connector. No DNS, redirects, proxy or cloud fallback.
use crate::assistant_prompt::{MAX_CONTEXT_TOKENS, OUTPUT_TOKENS, TOKEN_MARGIN};
pub use crate::assistant_prompt::{answer_schema, build_context, resolve_answer};
use gen_application::ports::AssistantProvider;
use gen_domain::*;
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

#[derive(Debug)]
pub struct LocalEndpoint {
    pub address: SocketAddr,
}
impl LocalEndpoint {
    pub fn parse(value: &str) -> DomainResult<Self> {
        let authority = value
            .strip_prefix("http://")
            .ok_or("L’assistant accepte uniquement HTTP sur une adresse loopback locale.")?
            .trim_end_matches('/');
        let normalized = if let Some(port) = authority.strip_prefix("localhost:") {
            format!("127.0.0.1:{port}")
        } else {
            authority.into()
        };
        let address: SocketAddr = normalized
            .parse()
            .map_err(|_| "Adresse attendue : http://127.0.0.1:8080 ou http://[::1]:8080")?;
        if !address.ip().is_loopback() || address.port() == 0 {
            return Err("Les adresses distantes sont interdites pour l’assistant.".into());
        }
        Ok(Self { address })
    }
    pub fn configured() -> DomainResult<Self> {
        Self::parse(
            &std::env::var("GEN_ASSISTANT_URL").unwrap_or_else(|_| "http://127.0.0.1:8080".into()),
        )
    }
}
pub fn status() -> AssistantStatus {
    match LocalEndpoint::configured() {
        Ok(e) => AssistantStatus {
            local_only: true,
            configured: true,
            endpoint: Some(format!("http://{}", e.address)),
            ready: None,
            model: None,
            server_context: None,
            detail: "Adresse locale prête ; vérifiez la connexion ou envoyez une demande.".into(),
        },
        Err(e) => AssistantStatus {
            local_only: true,
            configured: false,
            endpoint: None,
            ready: Some(false),
            model: None,
            server_context: None,
            detail: e,
        },
    }
}

pub struct LocalAssistant;

fn escape_role_markers(value: String) -> String {
    value
        .replace('<', "\\u003c")
        .replace("[INST]", "\\u005bINST]")
        .replace("[/INST]", "\\u005b/INST]")
        .replace("[SYSTEM_PROMPT]", "\\u005bSYSTEM_PROMPT]")
        .replace("[/SYSTEM_PROMPT]", "\\u005b/SYSTEM_PROMPT]")
}
impl LocalAssistant {
    pub fn ask(
        &self,
        request: &str,
        p: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        cancel: &AtomicBool,
    ) -> DomainResult<AssistantAnswer> {
        self.respond_request(
            &AssistantRequest {
                prompt: request.into(),
                mode: AssistantMode::Design,
                target: AssistantTarget::CurrentProject,
                history: vec![],
                view: None,
                selected: None,
            },
            p,
            catalog,
            cancel,
        )
    }
    pub fn respond_request(
        &self,
        request: &AssistantRequest,
        p: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        cancel: &AtomicBool,
    ) -> DomainResult<AssistantAnswer> {
        self.respond_grounded(request, p, catalog, cancel, None)
    }
    pub fn respond_grounded(
        &self,
        request: &AssistantRequest,
        p: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        cancel: &AtomicBool,
        evidence: Option<&Value>,
    ) -> DomainResult<AssistantAnswer> {
        crate::assistant_prompt::validate_request(request)?;
        let endpoint = LocalEndpoint::configured()?;
        let budget = std::env::var("GEN_ASSISTANT_CONTEXT_TOKENS")
            .ok()
            .map(|v| {
                v.parse::<usize>()
                    .map_err(|_| "GEN_ASSISTANT_CONTEXT_TOKENS invalide")
            })
            .transpose()?
            .unwrap_or(MAX_CONTEXT_TOKENS);
        let started = Instant::now();
        let server = self.probe(cancel)?;
        let budget = budget.min(server.server_context.unwrap_or(MAX_CONTEXT_TOKENS));
        self.respond_grounded_with(request, p, catalog, budget, evidence, |path, body| {
            post(&endpoint, path, body, cancel, started)
        })
    }
    pub fn probe(&self, cancel: &AtomicBool) -> DomainResult<AssistantStatus> {
        let endpoint = LocalEndpoint::configured()?;
        let value = http(
            &endpoint,
            "GET",
            "/props",
            &Value::Null,
            cancel,
            Instant::now(),
            Duration::from_secs(5),
        )?;
        let model = value["model_alias"]
            .as_str()
            .map(|s| s.chars().take(160).collect::<String>());
        let context = value["default_generation_settings"]["n_ctx"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok());
        if !value["chat_template"].is_string() {
            return Err("Le serveur doit exposer son template de conversation llama.cpp".into());
        }
        Ok(AssistantStatus{local_only:true,configured:true,endpoint:Some(format!("http://{}",endpoint.address)),ready:Some(true),model,server_context:context,detail:"Serveur llama.cpp joignable ; contexte applicatif plafonné à 32k, JSON et commandes validés à chaque demande.".into()})
    }
    /// Injectable transport is also used by the real-model qualification harness.
    pub fn ask_with(
        &self,
        request: &str,
        p: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        budget: usize,
        transport: impl FnMut(&str, &Value) -> DomainResult<Value>,
    ) -> DomainResult<AssistantAnswer> {
        self.respond_with(
            &AssistantRequest {
                prompt: request.into(),
                mode: AssistantMode::Design,
                target: AssistantTarget::CurrentProject,
                history: vec![],
                view: None,
                selected: None,
            },
            p,
            catalog,
            budget,
            transport,
        )
    }
    pub fn respond_with(
        &self,
        request: &AssistantRequest,
        p: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        budget: usize,
        transport: impl FnMut(&str, &Value) -> DomainResult<Value>,
    ) -> DomainResult<AssistantAnswer> {
        self.respond_grounded_with(request, p, catalog, budget, None, transport)
    }
    fn respond_grounded_with(
        &self,
        request: &AssistantRequest,
        p: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        budget: usize,
        evidence: Option<&Value>,
        mut transport: impl FnMut(&str, &Value) -> DomainResult<Value>,
    ) -> DomainResult<AssistantAnswer> {
        crate::assistant_prompt::validate_request(request)?;
        if !(8192..=MAX_CONTEXT_TOKENS).contains(&budget) {
            return Err("Contexte local attendu entre 8192 et 32768 tokens".into());
        }
        let base_schema = crate::assistant_prompt::response_schema(request.mode, request.target)?;
        let system = crate::assistant_prompt::system_prompt(request.mode, request.target);
        let output = if request.mode == AssistantMode::Help {
            2048
        } else {
            OUTPUT_TOKENS
        };
        let mut generations = 0;
        for details in [20, 8, 0] {
            let mut context =
                crate::assistant_prompt::request_context(request, p, catalog, details);
            if let Some(e) = evidence {
                context["recordedSample"] = e.clone();
            }
            let schema = crate::assistant_prompt::constrain_creation_schema(
                base_schema.clone(),
                request,
                &context,
            );
            let firmware_complete = context["project"]["firmware"]["complete"] == true;
            let visible: std::collections::BTreeSet<_> = context["catalogDetails"]
                .as_array()
                .into_iter()
                .flatten()
                .chain(
                    context["project"]["profiles"]
                        .as_array()
                        .into_iter()
                        .flatten(),
                )
                .filter_map(|v| v["id"].as_str().map(str::to_owned))
                .collect();
            let mut correction: Option<Value> = None;
            let mut pin_repair: Option<crate::assistant_repair::PinNetRepair> = None;
            let mut too_large = false;
            for _ in 0..2 {
                let schema = pin_repair
                    .as_ref()
                    .map(|repair| repair.schema())
                    .unwrap_or_else(|| schema.clone());
                let payload = json!({"request":request,"context":context,"correction":correction});
                let user_message = escape_role_markers(payload.to_string());
                let repair = if correction.is_some() {
                    crate::assistant_prompt::REPAIR_PROMPT
                } else {
                    ""
                };
                // The constrained schema also contains untrusted catalog pin labels.
                let system_message =
                    escape_role_markers(format!("{system}\n{repair}\nContrat JSON : {schema}"));
                let messages = json!([{"role":"system","content":system_message},{"role":"user","content":user_message}]);
                if messages.to_string().len() > 384000 {
                    too_large = true;
                    break;
                }
                let formatted = transport(
                    "/apply-template",
                    &json!({"messages":messages,"add_generation_prompt":true,"chat_template_kwargs":{"enable_thinking":false}}),
                )?;
                let prompt=formatted["prompt"].as_str().ok_or("Le serveur local doit fournir /apply-template et /tokenize pour contrôler le contexte")?;
                if prompt.len() > 480000 {
                    too_large = true;
                    break;
                }
                let tokenized = transport(
                    "/tokenize",
                    &json!({"content":prompt,"add_special":false,"parse_special":true,"with_pieces":false}),
                )?;
                let tokens = tokenized["tokens"]
                    .as_array()
                    .ok_or("Tokenisation locale absente")?;
                if tokens.is_empty()
                    || tokens
                        .iter()
                        .any(|v| v.as_u64().is_none_or(|n| n > i32::MAX as u64))
                {
                    return Err("Tokenisation locale invalide".into());
                }
                if tokens.len() + output + TOKEN_MARGIN > budget {
                    too_large = true;
                    break;
                }
                let mut body = json!({"prompt":tokens,"stream":false,"temperature":0.1,"n_predict":output,"seed":42,"json_schema":schema,"n_keep":-1,"cache_prompt":true});
                if let Ok(model) = std::env::var("GEN_ASSISTANT_MODEL") {
                    body["model"] = model.into();
                }
                if generations >= 2 {
                    return Err(
                        "Budget de deux générations épuisé ; aucune modification appliquée".into(),
                    );
                }
                generations += 1;
                let response = transport("/completion", &body)?;
                if response["truncated"] == true
                    || response["stop"] != true
                    || !matches!(response["stop_type"].as_str(), Some("eos" | "word"))
                {
                    return Err(
                        "Réponse locale tronquée ou incomplète ; aucune modification appliquée"
                            .into(),
                    );
                }
                let content = response["content"]
                    .as_str()
                    .ok_or("Réponse locale absente")?;
                let resolved = (|| {
                    let corrected;
                    let candidate = if let Some(repair) = &pin_repair {
                        corrected = repair.apply(content)?;
                        corrected.as_str()
                    } else {
                        content
                    };
                    let answer =
                        crate::assistant_prompt::resolve_response(candidate, request, p, catalog)?;
                    if request.target == AssistantTarget::CurrentProject
                        && !firmware_complete
                        && answer
                            .commands
                            .iter()
                            .any(|c| matches!(c, ProjectCommand::SetFirmware { .. }))
                    {
                        return Err("La source complète du firmware est absente du contexte ; précisez la demande avant de la remplacer".into());
                    }
                    if answer.commands.iter().any(|c|matches!(c,ProjectCommand::AddComponent{definition_id,..} if !visible.contains(definition_id))) {return Err("La proposition utilise un composant dont le profil détaillé n’a pas été fourni ; choisissez un profil présent ou demandez une précision".into());}
                    if !answer.commands.is_empty() {
                        crate::assistant_validation::validate(p, &answer, catalog)?;
                    }
                    Ok(answer)
                })();
                match resolved {
                    Ok(answer) => return Ok(answer),
                    Err(error) => {
                        if generations == 2 {
                            return Err(format!(
                                "Proposition refusée après correction : {error}. Aucune modification appliquée."
                            ));
                        }
                        if content.len() > 32000 {
                            return Err(error);
                        }
                        correction = Some(
                            json!({"validationError":error.chars().take(1200).collect::<String>(),"previousAnswer":serde_json::from_str::<Value>(content).unwrap_or_else(|_|json!(content))}),
                        );
                        if request.mode == AssistantMode::Design
                            && request.target == AssistantTarget::NewBoard
                        {
                            pin_repair = if error.starts_with("DECOUPLING: ") {
                                crate::assistant_repair::PinNetRepair::for_decoupling(
                                    content, catalog,
                                )
                            } else if error.starts_with("NET_INCOMPLETE: ") {
                                crate::assistant_repair::PinNetRepair::for_answer(content, catalog)
                            } else {
                                None
                            };
                            if let Some(repair) = &pin_repair {
                                correction.as_mut().unwrap()["pinRepair"] = repair.context();
                            }
                        }
                    }
                }
            }
            if !too_large {
                break;
            }
        }
        Err(format!(
            "Le projet dépasse le budget de {budget} tokens, réponse comprise. Réduisez la demande ; les connexions du circuit ne sont jamais coupées silencieusement."
        ))
    }
}
impl AssistantProvider for LocalAssistant {
    fn respond(
        &self,
        request: &AssistantRequest,
        snapshot: &ProjectSnapshot,
        catalog: &[ComponentDefinition],
        cancel: &AtomicBool,
    ) -> DomainResult<AssistantAnswer> {
        self.respond_request(request, snapshot, catalog, cancel)
    }
}

pub fn parse_answer(response: &Value) -> DomainResult<AssistantAnswer> {
    let choice = &response["choices"][0];
    if choice["finish_reason"] != "stop" {
        return Err("La réponse locale est incomplète ou demande un outil non autorisé.".into());
    }
    let message = &choice["message"];
    if message
        .get("tool_calls")
        .is_some_and(|v| v.as_array().is_none_or(|a| !a.is_empty()))
    {
        return Err("Les appels d’outils du modèle ne sont pas exécutés.".into());
    }
    let content = message["content"]
        .as_str()
        .ok_or("Réponse textuelle locale absente")?;
    if content.len() > 32_000 {
        return Err("Réponse locale trop volumineuse".into());
    }
    let answer: AssistantAnswer =
        serde_json::from_str(content).map_err(|e| format!("Proposition JSON invalide : {e}"))?;
    if answer.summary.trim().is_empty() || answer.summary.len() > 6000 || answer.commands.len() > 12
    {
        return Err("Réponse hors budget".into());
    }
    Ok(answer)
}

fn post(
    endpoint: &LocalEndpoint,
    path: &str,
    body: &Value,
    cancel: &AtomicBool,
    started: Instant,
) -> DomainResult<Value> {
    http(
        endpoint,
        "POST",
        path,
        body,
        cancel,
        started,
        Duration::from_secs(300),
    )
}
fn http(
    endpoint: &LocalEndpoint,
    method: &str,
    path: &str,
    body: &Value,
    cancel: &AtomicBool,
    started: Instant,
    timeout: Duration,
) -> DomainResult<Value> {
    let mut stream = TcpStream::connect_timeout(&endpoint.address, Duration::from_secs(2))
        .map_err(|e| format!("Serveur llama.cpp local inaccessible : {e}"))?;
    stream
        .set_read_timeout(Some(Duration::from_millis(200)))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_millis(200)))
        .map_err(|e| e.to_string())?;
    let body = if method == "GET" {
        vec![]
    } else {
        serde_json::to_vec(body).map_err(|e| e.to_string())?
    };
    if body.len() > 512_000 {
        return Err("Contexte local trop volumineux.".into());
    }
    let header = format!(
        "{method} {path} HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
        endpoint.address,
        body.len()
    );
    let request = [header.as_bytes(), &body].concat();
    let mut written = 0;
    let budget = || -> DomainResult<()> {
        if cancel.load(Ordering::Relaxed) {
            Err("Demande locale annulée.".into())
        } else if started.elapsed() > timeout {
            Err("L’assistant local a dépassé le délai de 300 secondes.".into())
        } else {
            Ok(())
        }
    };
    while written < request.len() {
        budget()?;
        match stream.write(&request[written..]) {
            Ok(0) => return Err("Connexion locale fermée".into()),
            Ok(n) => written += n,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    let mut bytes = vec![];
    let mut buf = [0u8; 8192];
    loop {
        budget()?;
        match stream.read(&mut buf) {
            Ok(0) => return decode_http(&bytes, true)?.ok_or("Réponse locale tronquée".into()),
            Ok(n) => {
                bytes.extend_from_slice(&buf[..n]);
                if bytes.len() > 540_672 {
                    return Err("Réponse HTTP locale trop volumineuse".into());
                }
                if let Some(value) = decode_http(&bytes, false)? {
                    return Ok(value);
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(e) => return Err(e.to_string()),
        }
    }
}

/// Incremental parser accepts only one bounded response, without redirects or compression.
pub fn decode_http(bytes: &[u8], eof: bool) -> DomainResult<Option<Value>> {
    let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") else {
        if bytes.len() > 16_384 || eof {
            return Err("En-tête HTTP local invalide".into());
        }
        return Ok(None);
    };
    if end > 16_384 {
        return Err("En-tête HTTP local trop grand".into());
    }
    let header = std::str::from_utf8(&bytes[..end]).map_err(|_| "En-tête HTTP illisible")?;
    let mut lines = header.split("\r\n");
    let status = lines.next().unwrap_or("");
    if !status.starts_with("HTTP/1.") || status.split_whitespace().nth(1) != Some("200") {
        return Err(format!("Le serveur local a refusé la demande : {status}"));
    }
    let mut length = None;
    let mut chunked = false;
    for line in lines {
        let (k, v) = line.split_once(':').ok_or("En-tête local invalide")?;
        match k.to_ascii_lowercase().as_str() {
            "content-length" => {
                let n = v
                    .trim()
                    .parse::<usize>()
                    .map_err(|_| "Taille HTTP invalide")?;
                if length.is_some() || n > 524_288 {
                    return Err("Taille HTTP ambiguë ou excessive".into());
                }
                length = Some(n);
            }
            "transfer-encoding" => {
                if chunked || v.trim().to_ascii_lowercase() != "chunked" {
                    return Err("Encodage HTTP non pris en charge".into());
                }
                chunked = true;
            }
            "content-encoding" => {
                if v.trim() != "identity" {
                    return Err("Compression HTTP inattendue".into());
                }
            }
            _ => {}
        }
    }
    if chunked && length.is_some() {
        return Err("Encadrement HTTP ambigu".into());
    }
    let body = &bytes[end + 4..];
    let decoded = if chunked {
        let mut at = 0;
        let mut data = Vec::new();
        loop {
            let Some(line_end) = body[at..].windows(2).position(|w| w == b"\r\n") else {
                if eof {
                    return Err("Fragment HTTP tronqué".into());
                }
                return Ok(None);
            };
            let text =
                std::str::from_utf8(&body[at..at + line_end]).map_err(|_| "Fragment invalide")?;
            let size = usize::from_str_radix(text.split(';').next().unwrap_or(""), 16)
                .map_err(|_| "Taille de fragment invalide")?;
            if size > 524_288 || data.len() + size > 524_288 {
                return Err("Réponse fragmentée trop grande".into());
            }
            at += line_end + 2;
            if body.len() < at + size + 2 {
                if eof {
                    return Err("Fragment HTTP tronqué".into());
                }
                return Ok(None);
            }
            data.extend_from_slice(&body[at..at + size]);
            at += size;
            if &body[at..at + 2] != b"\r\n" {
                return Err("Fin de fragment invalide".into());
            }
            at += 2;
            if size == 0 {
                if at != body.len() {
                    return Err("Données HTTP supplémentaires inattendues".into());
                }
                break;
            }
        }
        data
    } else if let Some(n) = length {
        if body.len() < n {
            if eof {
                return Err("Réponse HTTP tronquée".into());
            }
            return Ok(None);
        }
        if body.len() != n {
            return Err("Données HTTP supplémentaires inattendues".into());
        }
        body.to_vec()
    } else {
        if !eof {
            return Ok(None);
        }
        body.to_vec()
    };
    serde_json::from_slice(&decoded)
        .map(Some)
        .map_err(|e| format!("Réponse JSON locale invalide : {e}"))
}
