mod desktop_document;
mod pcb_layout;
use desktop_document::{Binding, Recovery};
pub mod laboratory;
use gen_adapters::{
    firmware::{ManagedArduinoToolchain, serial_ports},
    local_assistant::{self, LocalAssistant},
    manufacturing::KiCadAdapter,
    ngspice::NgSpiceAdapter,
    storage::{JsonProjectRepository, atomic_write},
    tools,
};
use gen_application::{Session, ports::*};
use gen_domain::{catalog, commands, generator, simulation, *};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

struct State {
    binding: Option<Binding>,
    session: Session,
    catalog: Vec<ComponentDefinition>,
}
pub struct Runtime {
    state: Mutex<State>,
    root: PathBuf,
    jobs: Mutex<BTreeMap<u64, Arc<AtomicBool>>>,
    machine_previews: Mutex<BTreeMap<u64, MachineSample>>,
    startup_warning: Option<String>,
    bench: Mutex<Option<gen_adapters::plant::hil::Bench>>,
    laboratories: Mutex<BTreeMap<String, gen_adapters::laboratory::LaboratoryWorker>>,
    proposals: Mutex<BTreeMap<String, (String, ChangeProposal)>>,
    layouts: Mutex<pcb_layout::Cache>,
    project_gate: Mutex<()>,
    audit: Mutex<()>,
    studies: Mutex<BTreeMap<String, (String, Arc<StudyResult>)>>,
}

impl Runtime {
    pub fn new(root: PathBuf) -> DomainResult<Self> {
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let mut catalog = catalog::builtin_catalog();
        let mut warnings = Vec::new();
        let catalog_path = root.join("catalog.json");
        if catalog_path.exists() {
            let loaded = (|| -> DomainResult<Vec<ComponentDefinition>> {
                use std::io::Read;
                let mut bytes = Vec::new();
                std::fs::File::open(&catalog_path)
                    .map_err(|e| e.to_string())?
                    .take(16_000_001)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
                if bytes.len() > 16_000_000 {
                    return Err("Catalogue trop volumineux".into());
                }
                let definitions = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                validate_catalog(&definitions)?;
                Ok(definitions)
            })();
            match loaded {
                Ok(extra) => {
                    if extra.iter().any(|d| catalog.iter().any(|c| c.id == d.id)) {
                        return Err("Le catalogue local utilise un identifiant réservé au catalogue fourni.".into());
                    }
                    catalog.extend(extra);
                }
                Err(e) => {
                    let backup = quarantine(&catalog_path)?;
                    warnings.push(format!(
                        "Catalogue local illisible : {e}. Original conservé dans {}.",
                        backup.display()
                    ));
                }
            }
        }
        let repo = JsonProjectRepository {
            path: root.join("recovery.genelec.json"),
        };
        let recovered = match Recovery::load(&repo.path) {
            Ok(entry) => entry,
            Err(e) => {
                let backup = quarantine(&repo.path)?;
                warnings.push(format!(
                    "Récupération impossible : {e}. Original conservé dans {}.",
                    backup.display()
                ));
                None
            }
        };
        let (session, binding) = if let Some(entry) = recovered {
            let mut session = Session::new(entry.project)?;
            session.restore_fingerprint(entry.saved);
            (session, entry.binding)
        } else {
            let fallback = JsonProjectRepository {
                path: root.join("project.genelec.json"),
            };
            let project = match fallback.load() {
                Ok(Some(project)) => project,
                Ok(None) => generator::demo(&catalog),
                Err(e) => {
                    let original = quarantine(&fallback.path)?;
                    warnings.push(format!(
                        "Projet local illisible : {e}. Original conservé dans {}.",
                        original.display()
                    ));
                    generator::demo(&catalog)
                }
            };
            (Session::new(project)?, None)
        };
        Ok(Self {
            state: Mutex::new(State {
                session,
                binding,
                catalog,
            }),
            root,
            jobs: Mutex::new(BTreeMap::new()),
            machine_previews: Mutex::new(BTreeMap::new()),
            laboratories: Mutex::new(BTreeMap::new()),
            proposals: Mutex::new(BTreeMap::new()),
            layouts: Mutex::new(pcb_layout::Cache::default()),
            project_gate: Mutex::new(()),
            bench: Mutex::new(None),
            audit: Mutex::new(()),
            studies: Mutex::new(BTreeMap::new()),
            startup_warning: if warnings.is_empty() {
                None
            } else {
                Some(warnings.join("\n"))
            },
        })
    }
    fn snapshot(&self, board: Option<&str>) -> DomainResult<ProjectSnapshot> {
        self.state
            .lock()
            .map_err(|_| "Session indisponible")?
            .session
            .snapshot_for(board)
    }
    fn persist(&self, session: &Session, binding: &Option<Binding>) -> DomainResult<()> {
        let record = Recovery {
            project: session.project.clone(),
            saved: session.saved_fingerprint().to_owned(),
            binding: binding.clone(),
        };
        atomic_write(
            &self.root.join("recovery.genelec.json"),
            &serde_json::to_vec(&record).map_err(|e| e.to_string())?,
        )
    }
    pub fn shutdown(&self) {
        if let Ok(jobs) = self.jobs.lock() {
            for cancel in jobs.values() {
                cancel.store(true, Ordering::Relaxed);
            }
        }
        if let Ok(mut slot) = self.bench.lock() {
            slot.take();
        }
        if let Ok(mut labs) = self.laboratories.lock() {
            labs.clear();
        }
    }
    pub fn execute(&self, method: &str, mut params: Value, id: u64) -> DomainResult<Value> {
        if method.starts_with("desktop") && !std::env::args().any(|v| v == "--desktop-files") {
            return Err("Opération réservée au processus de bureau".into());
        }
        // Board selection is a read projection. Document-wide operations always use the stored project.
        let target = match method {
            "session"
            | "apply"
            | "previewModelUpgrade"
            | "previewPcbLayout"
            | "applyPcbLayout"
            | "previewCopperImpact"
            | "simulate"
            | "route"
            | "simulationStart"
            | "simulationRecipe"
            | "assistantAsk"
            | "assistantApply"
            | "designReview"
            | "optimizePlacement"
            | "reviewRoutingImport"
            | "runStudy"
            | "studyPropose"
            | "compile"
            | "flash"
            | "emulate"
            | "exportDesign"
            | "exportLocal"
            | "manufacture"
            | "validateSchematic" => params
                .as_object_mut()
                .and_then(|v| v.remove("boardId"))
                .map(serde_json::from_value::<String>)
                .transpose()
                .map_err(|_| "Identifiant de carte invalide")?,
            _ => None,
        };
        let board = target.as_deref();
        match method {
            "machinePreview" => {
                let job = params["jobId"].as_u64().ok_or("Essai absent")?;
                let previews = self
                    .machine_previews
                    .lock()
                    .map_err(|_| "Mesure indisponible")?;
                return Ok(json!(previews.get(&job)));
            }
            "hilStatus" => {
                return Ok(self
                    .bench
                    .lock()
                    .map_err(|_| "Banc indisponible")?
                    .as_ref()
                    .map_or(json!({"phase":"idle"}), |b| b.status()));
            }
            "hilStop" => {
                self.bench.lock().map_err(|_| "Banc indisponible")?.take();
                return Ok(json!({"phase":"idle"}));
            }
            _ => {}
        }
        let _project_guard = if [
            "apply",
            "applyPcbLayout",
            "desktopOpen",
            "createProject",
            "generate",
            "import",
            "undo",
            "redo",
            "route",
            "assistantApply",
            "applyReview",
            "simulationStart",
            "hilStart",
            "save",
            "desktopSave",
        ]
        .contains(&method)
        {
            Some(
                self.project_gate
                    .lock()
                    .map_err(|_| "Projet indisponible")?,
            )
        } else {
            None
        };
        if [
            "apply",
            "applyPcbLayout",
            "desktopOpen",
            "createProject",
            "generate",
            "import",
            "undo",
            "redo",
            "route",
            "assistantApply",
            "applyReview",
        ]
        .contains(&method)
        {
            if self
                .bench
                .lock()
                .map_err(|_| "Banc indisponible")?
                .as_ref()
                .is_some_and(|b| b.status()["phase"] != "stopped")
            {
                return Err("Arrêtez le banc connecté avant de modifier le montage".into());
            }
            let mut labs = self
                .laboratories
                .lock()
                .map_err(|_| "Laboratoire indisponible")?;
            for worker in labs.values_mut() {
                let frame = worker.request(json!({"method":"frame"}))?;
                if ["running", "paused", "stepping"]
                    .contains(&frame["status"].as_str().unwrap_or("failed"))
                {
                    let metadata = method == "apply"
                        && params["commands"].as_array().is_some_and(|commands| {
                            commands.iter().all(|c| {
                                ["renameProject", "setFirmware", "setSimulationRecipe"]
                                    .contains(&c["type"].as_str().unwrap_or(""))
                            })
                        });
                    if !metadata {
                        return Err("Arrêtez le laboratoire avant de modifier le circuit. Les réglages de l’essai se font dans le panneau Laboratoire.".into());
                    }
                }
            }
        }
        match method {
            "firmwareStatus" => {
                return Ok(gen_adapters::managed_toolchain::status(
                    &self.root.join("firmware"),
                ));
            }
            "simulationRecipe" => {
                let project = self.snapshot(board)?;
                return Ok(json!(
                    project
                        .simulation_recipe
                        .clone()
                        .unwrap_or_else(|| gen_domain::physics::recipe(&project))
                ));
            }
            "simulationStart" => {
                let mut labs = self
                    .laboratories
                    .lock()
                    .map_err(|_| "Laboratoire indisponible")?;
                if labs.len() >= 1 {
                    return Err("Arrêtez le laboratoire courant avant d’en ouvrir un autre".into());
                }
                let p = self.snapshot(board)?;
                if params["expectedRevision"].as_u64() != Some(p.revision as u64) {
                    return Err("Le projet a changé avant le démarrage".into());
                }
                let recipe: Option<SimulationRecipe> =
                    serde_json::from_value(params["recipe"].clone()).map_err(|e| e.to_string())?;
                let session_id = format!("lab-{}-{id}", p.revision);
                let image = if recipe
                    .as_ref()
                    .and_then(|r| r.firmware.as_ref())
                    .is_some_and(|b| b.mode == "program")
                {
                    Some(
                        ManagedArduinoToolchain {
                            root: self.root.join("firmware"),
                        }
                        .last_build(&p)?
                        .join("build/merged-binary.bin"),
                    )
                } else {
                    None
                };
                let (worker, frame) = gen_adapters::laboratory::LaboratoryWorker::start(
                    &session_id,
                    &p,
                    recipe,
                    image.as_deref(),
                    &self.root.join("jobs"),
                )?;
                labs.insert(session_id, worker);
                return Ok(json!(frame));
            }
            "simulationRead" | "simulationControl" | "simulationTrace" | "simulationExport"
            | "simulationClose" => {
                let session_id = params["sessionId"]
                    .as_str()
                    .ok_or("Session de laboratoire absente")?;
                let mut labs = self
                    .laboratories
                    .lock()
                    .map_err(|_| "Laboratoire indisponible")?;
                if method == "simulationClose" {
                    labs.remove(session_id)
                        .ok_or("Session de laboratoire expirée")?;
                    return Ok(json!({"closed":true}));
                }
                let worker = labs
                    .get_mut(session_id)
                    .ok_or("Session de laboratoire expirée")?;
                let request = match method {
                    "simulationRead" => json!({"method":"frame"}),
                    "simulationControl" => {
                        json!({"method":"control","control":params["control"],"immediate":params["immediate"]})
                    }
                    "simulationExport" => {
                        json!({"method":"export","start":params["start"],"end":params["end"],"format":params["format"]})
                    }
                    _ => {
                        json!({"method":"trace","start":params["start"],"end":params["end"],"pixels":params["pixels"]})
                    }
                };
                return worker.request(request);
            }
            "bootstrap" => {
                let state = self.state.lock().map_err(|_| "Session indisponible")?;
                return Ok(
                    json!({"session":state.session.view(),"catalog":state.catalog,"engines":tools::statuses(),"serialPorts":serial_ports(),"startupWarning":self.startup_warning,"assistant":local_assistant::status()}),
                );
            }
            "session" => {
                return Ok(json!(
                    self.state
                        .lock()
                        .map_err(|_| "Session indisponible")?
                        .session
                        .view_board(board)?
                ));
            }
            "engines" => {
                return Ok(
                    json!({"engines":tools::statuses(),"serialPorts":serial_ports(),"assistant":local_assistant::status()}),
                );
            }
            "assistantStatus" => return Ok(json!(local_assistant::status())),
            "assistantProbe" => {
                return Ok(json!(LocalAssistant.probe(&AtomicBool::new(false))?));
            }
            "applyPcbLayout" => {
                let request = serde_json::from_value(params).map_err(|e| e.to_string())?;
                return Ok(json!(self.apply_pcb(board, request)?));
            }
            "assistantApply" => {
                let token = params["proposalId"].as_str().ok_or("Proposition absente")?;
                let mut state = self.state.lock().map_err(|_| "Session indisponible")?;
                let (origin, proposal) = self
                    .proposals
                    .lock()
                    .map_err(|_| "Propositions indisponibles")?
                    .get(token)
                    .cloned()
                    .ok_or("Proposition expirée. Relancez l’analyse.")?;
                let mut next = state.session.clone();
                if board.is_some_and(|id| id != origin) {
                    return Err("Ouvrez la carte de cette proposition avant de l’appliquer.".into());
                }
                let view = next.execute_on(Some(&origin), &proposal.batch, &state.catalog)?;
                self.persist(&next, &state.binding)?;
                state.session = next;
                self.proposals
                    .lock()
                    .map_err(|_| "Propositions indisponibles")?
                    .remove(token);
                let warning = self.audit_event("applied", &proposal).err();
                return Ok(json!(ProposalApplication {
                    session: view,
                    audit_warning: warning
                }));
            }
            "assistantDismiss" => {
                let token = params["proposalId"].as_str().ok_or("Proposition absente")?;
                if let Some((_, proposal)) = self
                    .proposals
                    .lock()
                    .map_err(|_| "Propositions indisponibles")?
                    .remove(token)
                {
                    self.audit_event("dismissed", &proposal)?;
                }
                return Ok(json!({"dismissed":true}));
            }
            "cancel" => {
                let job = params["jobId"]
                    .as_u64()
                    .ok_or("Identifiant de tâche invalide")?;
                if let Some(flag) = self
                    .jobs
                    .lock()
                    .map_err(|_| "Gestionnaire indisponible")?
                    .get(&job)
                {
                    flag.store(true, Ordering::Relaxed);
                }
                return Ok(json!({"cancelled":true}));
            }
            "desktopInfo" => {
                let state = self.state.lock().map_err(|_| "Session indisponible")?;
                return Ok(
                    json!({"bound":state.binding.is_some(),"dirty":state.session.view().dirty,
                    "revision":state.session.project.revision,"name":state.session.project.name}),
                );
            }
            "desktopOpen" | "desktopSave" => {
                let mut state = self.state.lock().map_err(|_| "Session indisponible")?;
                if params["expectedRevision"].as_u64()
                    != Some(state.session.project.revision as u64)
                {
                    return Err("Le projet a changé, recommencez l’opération.".into());
                }
                let path = params["path"].as_str().map(std::path::Path::new);
                let mut next = state.session.clone();
                let binding = if method == "desktopOpen" {
                    let (opened, binding) = Binding::open(path.ok_or("Fichier absent")?)?;
                    next.open(opened)?;
                    binding
                } else {
                    let binding = Binding::save(&next.project, path, state.binding.as_ref())?;
                    next.mark_saved();
                    Some(binding)
                };
                let result = self.persist(&next, &binding);
                if method == "desktopOpen" {
                    result.as_ref().map_err(String::clone)?;
                }
                state.binding = binding;
                state.session = next;
                return Ok(
                    json!({"session":state.session.view(),"warning":result.err().map(|e|format!("Fichier enregistré. Échec de la copie de récupération : {e}"))}),
                );
            }
            "apply" | "createProject" | "generate" | "import" | "undo" | "redo" | "save" => {
                let mut state = self.state.lock().map_err(|_| "Session indisponible")?;
                let mut next = state.session.clone();
                let result = match method {
                    "apply" => {
                        let batch: CommandBatch =
                            serde_json::from_value(params).map_err(|e| e.to_string())?;
                        let catalog = state.catalog.clone();
                        next.execute_on(board, &batch, &catalog)?
                    }
                    "createProject" => {
                        let request = serde_json::from_value(params).map_err(|e| e.to_string())?;
                        next.create_project(request, &state.catalog)?
                    }
                    "generate" => {
                        let intent: DesignIntent =
                            serde_json::from_value(params).map_err(|e| e.to_string())?;
                        let p = generator::generate(&intent, &state.catalog)?;
                        next.replace(p)?
                    }
                    "import" => {
                        let p = gen_domain::document::decode(
                            &serde_json::to_vec(&params).map_err(|e| e.to_string())?,
                        )?;
                        next.replace(p)?
                    }
                    "undo" => next.undo()?,
                    "redo" => next.redo()?,
                    "save" => {
                        JsonProjectRepository {
                            path: self.root.join("project.genelec.json"),
                        }
                        .save(&next.project)?;
                        next.mark_saved();
                        next.view()
                    }
                    _ => unreachable!(),
                };
                let binding = if matches!(method, "createProject" | "import" | "generate") {
                    None
                } else {
                    state.binding.clone()
                };
                self.persist(&next, &binding)?;
                state.binding = binding;
                state.session = next;
                return Ok(json!(result));
            }
            "importCatalog" => {
                let incoming: Vec<ComponentDefinition> =
                    serde_json::from_value(params).map_err(|e| e.to_string())?;
                if incoming.len() > 2000 {
                    return Err("Pack limité à 2 000 composants.".into());
                }
                let mut state = self.state.lock().map_err(|_| "Session indisponible")?;
                validate_catalog(&incoming)?;
                for d in &incoming {
                    if state.catalog.iter().any(|e| e.id == d.id) {
                        return Err(format!(
                            "Identifiant déjà présent : {}. Importez une nouvelle version avec un identifiant distinct.",
                            d.id
                        ));
                    }
                }
                let builtin = catalog::builtin_catalog();
                let mut extra: Vec<_> = state
                    .catalog
                    .iter()
                    .filter(|d| !builtin.iter().any(|b| b.id == d.id))
                    .cloned()
                    .collect();
                extra.extend(incoming.clone());
                if extra.len() > 2000 {
                    return Err("Bibliothèque personnelle limitée à 2 000 références.".into());
                }
                atomic_write(
                    &self.root.join("catalog.json"),
                    &serde_json::to_vec_pretty(&extra).map_err(|e| e.to_string())?,
                )?;
                state.catalog.extend(incoming);
                return Ok(json!(state.catalog));
            }
            "assistantTools" => {
                return Ok(
                    json!({"version":3,"localOnly":true,"tools":[{"name":"designReview","readOnly":true},{"name":"assistantAsk","input":"prompt","requiresReview":true},{"name":"assistantApply","input":"proposalId"}],"policy":{"modes":["help","design"],"targets":["currentProject","newBoard"],"maxCommands":12,"maxCompiledCommands":512,"maxTokens":4096,"maxContextTokens":32768,"timeoutSeconds":300,"shell":false,"externalNetwork":false,"flash":false}}),
                );
            }
            _ => {}
        }
        let p = self.snapshot(board)?;
        if method == "previewCopperImpact" {
            let batch: CommandBatch = serde_json::from_value(params).map_err(|e| e.to_string())?;
            let state = self.state.lock().map_err(|_| "Catalogue indisponible")?;
            let next = commands::apply_batch(&p, &batch, &state.catalog)?;
            return Ok(json!(pcb_layout::impact(&p, &next)));
        }
        if method == "previewModelUpgrade" {
            let state = self.state.lock().map_err(|_| "Catalogue indisponible")?;
            return Ok(json!(gen_domain::upgrades::preview(&p, &state.catalog)));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut jobs = self.jobs.lock().map_err(|_| "Gestionnaire indisponible")?;
            if jobs.len() >= 4 {
                return Err("Quatre calculs simultanés au maximum.".into());
            }
            if jobs.contains_key(&id) {
                return Err("Identifiant de tâche déjà actif.".into());
            }
            jobs.insert(id, cancel.clone());
        }
        let result = (|| match method {
            "previewPcbLayout" => {
                let request = serde_json::from_value(params).map_err(|e| e.to_string())?;
                Ok(json!(self.preview_pcb(&p, request, &cancel)?))
            }
            "runStudy" => {
                let request: StudyRequest =
                    serde_json::from_value(params).map_err(|e| e.to_string())?;
                let mut result =
                    gen_application::studies::run(&p, request, &p.definitions, &cancel)?;
                let nonce = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(|e| e.to_string())?
                    .as_nanos();
                result.id = format!("study-{nonce}");
                let mut studies = self.studies.lock().map_err(|_| "Études indisponibles")?;
                if studies.len() >= 8 {
                    if let Some(first) = studies.keys().next().cloned() {
                        studies.remove(&first);
                    }
                }
                studies.insert(result.id.clone(), (board_key(&p), Arc::new(result.clone())));
                Ok(json!(result))
            }
            "studyPropose" => {
                let token = params["studyId"].as_str().ok_or("Étude absente")?;
                let index = params["pointIndex"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .ok_or("Numéro de variante invalide")?;
                let (origin, result) = self
                    .studies
                    .lock()
                    .map_err(|_| "Études indisponibles")?
                    .get(token)
                    .cloned()
                    .ok_or("Étude expirée. Relancez le calcul.")?;
                if origin != board_key(&p) {
                    return Err("Cette étude appartient à une autre carte.".into());
                }
                let answer = gen_application::studies::proposal(&p, &result, index)?;
                let mut proposal =
                    gen_application::assistant::preview(&p, answer, &p.definitions, "Étude")?;
                self.register_proposal(&p, &mut proposal)?;
                Ok(json!(DesignReview {
                    revision: p.revision,
                    summary: proposal.title.clone(),
                    diagnostics: proposal.diagnostics.clone(),
                    proposals: vec![proposal],
                    warnings: result.warnings.clone()
                }))
            }
            "assistantAsk" | "designReview" | "optimizePlacement" | "reviewRoutingImport" => {
                let catalog = self
                    .state
                    .lock()
                    .map_err(|_| "Session indisponible")?
                    .catalog
                    .clone();
                let mut review = if method == "reviewRoutingImport" {
                    let source = params["source"].as_str().ok_or("Fichier KiCad absent")?;
                    let answer =
                        gen_adapters::routing_exchange::proposal_cancellable(&p, source, &cancel)?;
                    let proposal =
                        gen_application::assistant::preview(&p, answer, &catalog, "KiCad")?;
                    DesignReview{revision:p.revision,summary:proposal.title.clone(),diagnostics:proposal.diagnostics.clone(),proposals:vec![proposal],warnings:vec!["Le DRC interne complète les contrôles du fichier ; relancez également le DRC KiCad après toute modification.".into()]}
                } else if method == "optimizePlacement" {
                    let proposal = gen_application::placement::propose(&p, &catalog, &cancel)?;
                    DesignReview {
                        revision: p.revision,
                        summary: proposal.title.clone(),
                        diagnostics: proposal.diagnostics.clone(),
                        proposals: vec![proposal],
                        warnings: vec![],
                    }
                } else if method == "designReview" {
                    gen_application::assistant::analyze(&p, &catalog, &cancel)?
                } else {
                    let mut payload = params.clone();
                    let selection = payload
                        .as_object_mut()
                        .and_then(|v| v.remove("recordedSample"));
                    let evidence = selection
                        .filter(|v| !v.is_null())
                        .map(|s| {
                            gen_adapters::machine_trace::evidence(
                                &self.root,
                                s["recording"].as_str().ok_or("Trace absente")?,
                                &p,
                                s["time"].as_f64().ok_or("Instant absent")?,
                            )
                        })
                        .transpose()?;
                    let request: AssistantRequest = serde_json::from_value(payload)
                        .map_err(|e| format!("Demande assistant invalide : {e}"))?;
                    let answer = LocalAssistant.respond_grounded(
                        &request,
                        &p,
                        &catalog,
                        &cancel,
                        evidence.as_ref(),
                    )?;
                    let summary = answer.summary.clone();
                    let proposals = if answer.commands.is_empty() {
                        vec![]
                    } else {
                        vec![gen_application::assistant::preview(
                            &p,
                            answer,
                            &catalog,
                            "llama.cpp",
                        )?]
                    };
                    DesignReview{revision:p.revision,summary,diagnostics:vec![],proposals,warnings:vec!["Réponse produite par votre modèle local. Les références physiques et les conclusions doivent être vérifiées.".into()]}
                };
                for proposal in &mut review.proposals {
                    self.register_proposal(&p, proposal)?;
                }
                Ok(json!(review))
            }
            "simulate" => {
                let mut settings = p.simulation_settings.clone();
                if let Some(mode) = params["mode"].as_str() {
                    if !matches!(mode, "interactive" | "detailed") {
                        return Err("Mode d’analyse inconnu".into());
                    }
                    settings.mode = mode.into();
                }
                let settings = &settings;
                if settings.mode == "detailed" {
                    Ok(json!(
                        NgSpiceAdapter {
                            root: self.root.join("jobs")
                        }
                        .run(&p, settings, &cancel)?
                    ))
                } else {
                    Ok(json!(simulation::simulate(&p, settings, &cancel)?))
                }
            }
            "route" => {
                let routed = gen_application::routing::route(&p, &cancel)?;
                let mut state = self.state.lock().map_err(|_| "Session indisponible")?;
                if state.session.project.revision != p.revision {
                    return Err(
                        "Le projet a changé pendant le routage. Le résultat a été écarté.".into(),
                    );
                }
                if routed.traces == p.traces && routed.vias == p.vias {
                    return Ok(json!(state.session.view_board(board)?));
                }
                let mut next = state.session.clone();
                let view = next.replace(routed)?;
                if view.diagnostics.iter().any(|d| d.severity == "error") {
                    return Err(
                        "Les contrôles ont rejeté le routage. La carte est inchangée.".into(),
                    );
                }
                self.persist(&next, &state.binding)?;
                state.session = next;
                Ok(json!(view))
            }
            "hilStart" => {
                if params["expectedRevision"].as_u64() != Some(p.revision as u64) {
                    return Err("Le montage a changé".into());
                }
                let mut slot = self.bench.lock().map_err(|_| "Banc indisponible")?;
                if slot
                    .as_ref()
                    .is_some_and(|b| b.status()["phase"] != "stopped")
                {
                    return Err("Un banc est déjà ouvert".into());
                }
                let addr = |key: &str| {
                    params[key]
                        .as_str()
                        .ok_or("Adresse absente")?
                        .parse()
                        .map_err(|_| "Adresse IPv4 invalide")
                };
                let bench = gen_adapters::plant::hil::Bench::start(
                    &p,
                    &self.root,
                    addr("bind")?,
                    addr("peer")?,
                    u16::try_from(params["port"].as_u64().ok_or("Port absent")?)
                        .map_err(|_| "Port invalide")?,
                )?;
                let state = bench.status();
                *slot = Some(bench);
                Ok(state)
            }
            "machineRecordings" => Ok(json!(gen_adapters::machine_trace::list(&self.root, &p)?)),
            "machineReopen" => Ok(json!(gen_adapters::machine_trace::reopen(
                &self.root,
                params["recording"].as_str().ok_or("Trace absente")?,
                &p
            )?)),
            "machineChannel" => Ok(json!(gen_adapters::machine_trace::channel_csv(
                &self.root,
                params["recording"].as_str().ok_or("Trace absente")?,
                params["channel"].as_str().ok_or("Signal absent")?
            )?)),
            "machineTrace" => gen_adapters::machine_trace::page(
                &self.root,
                params["recording"].as_str().ok_or("Trace absente")?,
                params["start"].as_u64().unwrap_or(0) as usize,
                params["count"].as_u64().unwrap_or(64) as usize,
            ),
            "solveRobotPose" => {
                let target: MeasuredPose =
                    serde_json::from_value(params["target"].clone()).map_err(|e| e.to_string())?;
                let seed =
                    serde_json::from_value(params["seed"].clone()).map_err(|e| e.to_string())?;
                Ok(json!(gen_adapters::plant::robot::inverse(
                    p.assembly.as_ref().ok_or("Montage absent")?,
                    &target,
                    &seed
                )?))
            }
            "machineRun" => {
                if params["expectedRevision"].as_u64() != Some(p.revision as u64) {
                    return Err("Le montage a changé avant l’essai".into());
                }
                let mut next = std::time::Instant::now();
                let observe = |sample: &MachineSample| {
                    let now = std::time::Instant::now();
                    if now >= next {
                        if let Ok(mut previews) = self.machine_previews.lock() {
                            previews.insert(id, sample.clone());
                        }
                        next = now + std::time::Duration::from_millis(100);
                    }
                };
                if params["mechanicalOnly"].as_bool() == Some(true) {
                    return Ok(json!(gen_adapters::plant::mechanical_run(
                        &p,
                        &self.root,
                        params["duration"].as_f64().ok_or("Durée absente")?,
                        params["blocked"].as_bool().unwrap_or(false),
                        &cancel,
                        observe,
                    )?));
                }
                Ok(json!(gen_adapters::machine::run(
                    &p,
                    &self.root,
                    params["duration"].as_f64().ok_or("Durée absente")?,
                    params["blocked"].as_bool().unwrap_or(false),
                    params["unplug"].as_str(),
                    &cancel,
                    observe,
                )?))
            }
            "meshPart" | "stepPart" | "structuralStudy" => {
                let features: Vec<SketchFeature> =
                    serde_json::from_value(params["features"].clone())
                        .map_err(|e| e.to_string())?;
                let root = self.root.join("jobs");
                let source = params["stepSource"].as_str();
                if method == "structuralStudy" {
                    let size = params["sizeMm"]
                        .as_f64()
                        .ok_or("Taille de maille absente")?;
                    let load = serde_json::from_value(params["load"].clone())
                        .map_err(|e| e.to_string())?;
                    Ok(json!(gen_adapters::structural::study(
                        &features, source, size, load, &root, &cancel
                    )?))
                } else if method == "stepPart" {
                    Ok(json!(gen_adapters::cad::step(
                        &features, source, &root, &cancel
                    )?))
                } else {
                    Ok(json!(gen_adapters::cad::mesh(
                        &features, source, &root, &cancel
                    )?))
                }
            }
            "exportPortable" => {
                if params["expectedRevision"].as_u64() != Some(p.revision as u64) {
                    return Err("Le projet a changé avant l’export".into());
                }
                Ok(json!(gen_adapters::project_file::encode(&p)?))
            }
            "readPortable" => Ok(json!(gen_adapters::project_file::decode(
                params["archive"]
                    .as_str()
                    .ok_or("Archive .genelec absente")?,
            )?)),
            "exportLocal" => {
                let dir = tools::work_dir(&self.root.join("exports"), "design", p.revision)?;
                let bundle = KiCadAdapter {
                    root: self.root.join("jobs"),
                }
                .export_project(&p)?;
                for file in bundle.files {
                    atomic_write(&dir.join(file.name), file.content.as_bytes())?;
                }
                Ok(json!(ToolResult {
                    success: true,
                    output: format!(
                        "Dossier de conception exporté.\n{}",
                        bundle.warnings.join("\n")
                    ),
                    artifacts: vec![dir.display().to_string()]
                }))
            }
            "exportDesign" => Ok(json!(
                KiCadAdapter {
                    root: self.root.join("jobs")
                }
                .export_project(&p)?
            )),
            "manufacture" => Ok(json!(
                KiCadAdapter {
                    root: self.root.join("jobs")
                }
                .manufacture_project(&p, &cancel)?
            )),
            "validateSchematic" => Ok(json!(
                KiCadAdapter {
                    root: self.root.join("jobs")
                }
                .validate_schematic(&p, &cancel)?
            )),
            "compile" => Ok(json!(
                ManagedArduinoToolchain {
                    root: self.root.join("firmware")
                }
                .compile(&p, &cancel)?
            )),
            "emulate" => Ok(json!(
                ManagedArduinoToolchain {
                    root: self.root.join("firmware")
                }
                .emulate(&p, &cancel)?
            )),
            "flash" => {
                let port = params["port"]
                    .as_str()
                    .ok_or("Sélectionnez un port série")?;
                Ok(json!(
                    ManagedArduinoToolchain {
                        root: self.root.join("firmware")
                    }
                    .flash(&p, port, &cancel)?
                ))
            }
            _ => Err(format!("Opération inconnue : {method}")),
        })();
        if method == "machineRun" {
            self.machine_previews
                .lock()
                .map_err(|_| "Mesure indisponible")?
                .remove(&id);
        }
        self.jobs
            .lock()
            .map_err(|_| "Gestionnaire indisponible")?
            .remove(&id);
        result
    }

    fn register_proposal(
        &self,
        project: &ProjectSnapshot,
        proposal: &mut ChangeProposal,
    ) -> DomainResult<()> {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos();
        proposal.id = format!("proposal-{nonce}");
        self.audit_event("proposed", proposal)?;
        let mut proposals = self
            .proposals
            .lock()
            .map_err(|_| "Propositions indisponibles")?;
        if proposals.len() >= 32 {
            if let Some(first) = proposals.keys().next().cloned() {
                proposals.remove(&first);
            }
        }
        proposals.insert(proposal.id.clone(), (board_key(project), proposal.clone()));
        Ok(())
    }
    fn audit_event(&self, action: &str, proposal: &ChangeProposal) -> DomainResult<()> {
        let _guard = self.audit.lock().map_err(|_| "Journal indisponible")?;
        let path = self.root.join("assistant-audit.json");
        let mut events: Vec<Value> = if path.exists() {
            use std::io::Read;
            let mut bytes = vec![];
            std::fs::File::open(&path)
                .map_err(|e| e.to_string())?
                .take(2_000_001)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            if bytes.len() > 2_000_000 {
                return Err("Journal local trop volumineux".into());
            }
            serde_json::from_slice(&bytes).map_err(|_| "Journal local illisible")?
        } else {
            vec![]
        };
        if events.len() >= 100 {
            events.drain(0..events.len() - 99);
        }
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_secs();
        let changes: Vec<String> = proposal
            .changes
            .iter()
            .take(32)
            .map(|change| change.chars().take(256).collect())
            .collect();
        events.push(json!({"at":timestamp,"action":action,"proposalId":proposal.id,"provider":proposal.provider,"revision":proposal.batch.expected_revision,"changeCount":proposal.changes.len(),"changes":changes}));
        // Bound bytes as well as entries: bulk edits can contain thousands of changes.
        let bytes = loop {
            let bytes = serde_json::to_vec_pretty(&events).map_err(|e| e.to_string())?;
            if bytes.len() <= 1_500_000 {
                break bytes;
            }
            events.remove(0);
        };
        atomic_write(&path, &bytes)
    }
}

fn validate_catalog(definitions: &Vec<ComponentDefinition>) -> DomainResult<()> {
    let mut probe = generator::demo(&catalog::builtin_catalog());
    probe.components.clear();
    probe.nets.clear();
    probe.traces.clear();
    probe.vias.clear();
    probe.schematic.clear();
    probe.thermal_links.clear();
    probe.definitions = definitions.clone();
    commands::validate_project(&probe)
}
fn quarantine(path: &std::path::Path) -> DomainResult<PathBuf> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let backup = path.with_extension(format!("corrupt-{stamp}.json"));
    std::fs::rename(path, &backup)
        .map_err(|e| format!("Impossible de préserver le fichier original : {e}"))?;
    Ok(backup)
}

fn board_key(project: &ProjectSnapshot) -> String {
    project
        .assembly
        .as_ref()
        .map_or_else(|| "main".into(), |a| a.active.clone())
}
