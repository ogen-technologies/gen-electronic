//! Compact inference input and deterministic resolution into ordinary domain commands.
use gen_domain::commands::apply_batch;
use gen_domain::*;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_CONTEXT_TOKENS: usize = 32_768;
pub const OUTPUT_TOKENS: usize = 4_096;
pub const TOKEN_MARGIN: usize = 64;
pub const SYSTEM_PROMPT: &str = include_str!("../prompts/common.txt");
pub const HELP_PROMPT: &str = include_str!("../prompts/help.txt");
pub const DESIGN_PROMPT: &str = include_str!("../prompts/design.txt");
pub const REPAIR_PROMPT: &str = include_str!("../prompts/repair.txt");
pub const APPLICATION_GUIDE: &str = include_str!("../prompts/application-guide.txt");
pub fn system_prompt(mode: AssistantMode, target: AssistantTarget) -> String {
    match mode {
        AssistantMode::Help => format!(
            "{SYSTEM_PROMPT}\n{HELP_PROMPT}\nGuide de l’application (source de vérité) :\n{APPLICATION_GUIDE}"
        ),
        AssistantMode::Design if target == AssistantTarget::Assembly => format!(
            "{SYSTEM_PROMPT}\n{}",
            include_str!("../prompts/assembly.txt")
        ),
        AssistantMode::Design => format!(
            "{SYSTEM_PROMPT}\n{DESIGN_PROMPT}\n{}",
            if target == AssistantTarget::NewBoard {
                include_str!("../prompts/create.txt")
            } else {
                include_str!("../prompts/edit.txt")
            }
        ),
    }
}
pub fn validate_request(request: &AssistantRequest) -> DomainResult<()> {
    if request.prompt.trim().is_empty()
        || request.prompt.len() > 8000
        || request.history.len() > 8
        || request
            .history
            .iter()
            .any(|t| t.content.trim().is_empty() || t.content.len() > 8000)
        || request
            .history
            .iter()
            .map(|t| t.content.len())
            .sum::<usize>()
            > 32000
    {
        return Err("Demande limitée à 8 Ko et historique à huit messages / 32 Ko".into());
    }
    if request
        .view
        .as_ref()
        .is_some_and(|v| !["3d", "pcb", "schematic", "code", "world"].contains(&v.as_str()))
        || request.selected.as_ref().is_some_and(|s| s.len() > 120)
    {
        return Err("Contexte d’interface invalide".into());
    }
    Ok(())
}

fn fold(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .map(|c| match c {
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'à' | 'â' | 'ä' => 'a',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            _ => c,
        })
        .collect()
}
/// Only an explicit count in the current brief becomes a hard constraint.
pub(crate) fn component_count(prompt: &str) -> Option<usize> {
    let folded = fold(prompt);
    let words: Vec<_> = folded
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .filter(|s| !s.is_empty())
        .collect();
    let names = [
        ("zero", 0),
        ("un", 1),
        ("une", 1),
        ("deux", 2),
        ("trois", 3),
        ("quatre", 4),
        ("cinq", 5),
        ("six", 6),
        ("sept", 7),
        ("huit", 8),
        ("neuf", 9),
        ("dix", 10),
        ("onze", 11),
        ("douze", 12),
        ("treize", 13),
        ("quatorze", 14),
        ("quinze", 15),
        ("seize", 16),
        ("dix-sept", 17),
        ("dix-huit", 18),
        ("dix-neuf", 19),
        ("vingt", 20),
        ("one", 1),
        ("two", 2),
        ("three", 3),
        ("four", 4),
        ("five", 5),
        ("seven", 7),
        ("eight", 8),
        ("nine", 9),
        ("ten", 10),
        ("eleven", 11),
        ("twelve", 12),
    ];
    let mut count = None;
    for i in 0..words.len().saturating_sub(2) {
        if !["exactement", "exactly"].contains(&words[i])
            || (i > 0 && ["pas", "not", "non", "jamais"].contains(&words[i - 1]))
        {
            continue;
        }
        if ![
            "composant",
            "composants",
            "piece",
            "pieces",
            "component",
            "components",
            "part",
            "parts",
        ]
        .contains(&words[i + 2])
        {
            continue;
        }
        count = words[i + 1].parse().ok().or_else(|| {
            names
                .iter()
                .find(|(name, _)| *name == words[i + 1])
                .map(|(_, n)| *n)
        });
    }
    count
}
pub(crate) fn common_ground(prompt: &str) -> bool {
    let folded = fold(prompt);
    let words: Vec<_> = folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    let mut common = false;
    for i in 0..words.len().saturating_sub(1) {
        if (["masse", "masses", "gnd"].contains(&words[i])
            && ["commun", "commune", "communes"].contains(&words[i + 1]))
            || (words[i] == "common" && words[i + 1] == "ground")
        {
            common = !words[i.saturating_sub(3)..i]
                .iter()
                .any(|w| ["sans", "pas", "aucune", "no", "without", "not"].contains(w));
        }
    }
    common
}
fn resistance_calculation_allowed(prompt: &str) -> bool {
    let normalized = fold(prompt);
    !(prompt.contains('Ω') || normalized.contains("ohm"))
        || ["calcul", "dimensionn", "adapte", "adapter"]
            .iter()
            .any(|term| normalized.contains(term))
}
pub(crate) fn decoupling_requested(prompt: &str) -> bool {
    let folded = fold(prompt);
    let mut requested = false;
    for clause in folded.split(|c: char| ".,;!?\n".contains(c)) {
        let words: Vec<_> = clause
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect();
        if words.iter().any(|w| w.starts_with("decoupl")) {
            requested = !words.iter().any(|w| {
                [
                    "pas", "sans", "aucun", "aucune", "not", "no", "without", "avoid", "evite",
                ]
                .contains(w)
            });
        }
    }
    requested
}
pub(crate) fn minimum_resistor_power(prompt: &str) -> Option<f64> {
    let normalized = fold(prompt);
    let words: Vec<_> = normalized
        .split(|c: char| !c.is_alphanumeric() && c != ',' && c != '.')
        .filter(|w| !w.is_empty())
        .collect();
    // Mixed, separately specified resistors need individual roles rather than a global floor.
    if words
        .iter()
        .filter(|w| ["resistance", "resistances", "resistor", "resistors"].contains(w))
        .count()
        != 1
    {
        return None;
    }
    let mut found = None;
    for i in 0..words.len().saturating_sub(2) {
        if !((words[i] == "au" && words[i + 1] == "moins")
            || (words[i] == "at" && words[i + 1] == "least"))
        {
            continue;
        }
        let prefix = &words[..i];
        let target = prefix.iter().rev().take(12).find(|w| {
            [
                "resistance",
                "resistances",
                "resistor",
                "resistors",
                "source",
                "regulateur",
                "regulator",
                "condensateur",
                "capacitor",
                "led",
                "mosfet",
                "fusible",
                "mcu",
                "esp32",
                "alimentation",
            ]
            .contains(w)
        });
        if !target
            .is_some_and(|w| ["resistance", "resistances", "resistor", "resistors"].contains(w))
        {
            continue;
        }
        let token = words[i + 2];
        let n = token
            .chars()
            .take_while(|c| c.is_ascii_digit() || [',', '.'].contains(c))
            .collect::<String>();
        let number = n
            .trim_end_matches('.')
            .replace(',', ".")
            .parse::<f64>()
            .ok()?;
        let suffix = token[n.len()..].trim_end_matches(['.', ',']);
        let unit = if suffix.is_empty() {
            words.get(i + 3)?.trim_end_matches(['.', ','])
        } else {
            suffix
        };
        let scale = match unit {
            "w" | "watt" | "watts" => 1.,
            "mw" => 0.001,
            _ => continue,
        };
        let value = number * scale;
        if !value.is_finite() || value <= 0. || value > 100_000. {
            return None;
        }
        if found.is_some_and(|previous: f64| (previous - value).abs() > 1e-12) {
            return None;
        }
        found = Some(value);
    }
    found
}
fn profile(d: &ComponentDefinition) -> Value {
    json!({"id":d.id,"name":d.name,"kind":d.kind,"sizeMm":[d.width,d.depth],"pins":d.pins.iter().map(|p|json!([p.id,p.name,p.role,crate::assistant_circuit::pin_key(d,p)])).collect::<Vec<_>>(),"requiredPins":crate::assistant_circuit::required_pins(d).iter().map(|p|crate::assistant_circuit::pin_key(d,p)).collect::<Vec<_>>(),"parameters":d.parameters.iter().map(|p|json!({"key":p.key,"label":p.label,"unit":p.unit,"default":p.initial,"min":p.min,"max":p.max})).collect::<Vec<_>>(),"model":d.electrical_model,"thermal":d.thermal})
}
pub fn build_context(request: &str, p: &ProjectSnapshot, catalog: &[ComponentDefinition]) -> Value {
    context_with_limit(request, p, catalog, 20)
}
pub fn context_with_limit(
    request: &str,
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
    detail_limit: usize,
) -> Value {
    let normalized = fold(request);
    let numeric_values: Vec<_> = normalized
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .filter(|s| !s.is_empty() && s.len() < 4 && s.chars().all(|c| c.is_ascii_digit()))
        .collect();
    let terms: Vec<_> = normalized
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .filter(|s| {
            (s.len() >= 3 || ["ac", "dc"].contains(s))
                && (!s.chars().all(|c| c.is_ascii_digit()) || s.len() >= 4)
                && ![
                    "une",
                    "des",
                    "les",
                    "pour",
                    "avec",
                    "dans",
                    "sur",
                    "carte",
                    "cree",
                    "creer",
                    "veux",
                    "voudrais",
                    "circuit",
                    "faire",
                    "comment",
                    "mon",
                    "mes",
                    "est",
                    "qui",
                    "que",
                    "aussi",
                    "comme",
                    "composant",
                    "composants",
                    "piece",
                    "pieces",
                    "exactement",
                    "uniquement",
                    "aucun",
                    "aucune",
                    "ajoute",
                    "ajouter",
                    "nouvelle",
                    "pas",
                    "sans",
                    "serie",
                    "parallele",
                    "branche",
                    "branches",
                ]
                .contains(s)
        })
        .collect();
    let mut ranked: Vec<_> = catalog
        .iter()
        .map(|d| {
            let text = fold(&format!("{} {} {} {}", d.id, d.name, d.category, d.kind));
            let words: Vec<_> = text.split(|c: char| !c.is_alphanumeric()).collect();
            let mut score = terms
                .iter()
                .filter(|term| {
                    if ["ac", "dc"].contains(term) {
                        words.contains(term)
                    } else if term.chars().all(|c| c.is_ascii_digit()) {
                        words.iter().any(|word| {
                            word.trim_end_matches(|c: char| c.is_ascii_alphabetic()) == **term
                        })
                    } else {
                        words.iter().any(|word| {
                            *word == **term || (term.len() > 3 && word.starts_with(**term))
                        })
                    }
                })
                .count();
            if terms.contains(&d.id.as_str()) {
                score += 200;
            }
            // Values can distinguish TVS 24 V from TVS 12 V, but cannot retrieve
            // an unrelated 50 mm actuator merely because the user asked for 50 Hz.
            if score > 0 {
                score += numeric_values
                    .iter()
                    .filter(|term| {
                        words.iter().any(|word| {
                            word.trim_end_matches(|c: char| c.is_ascii_alphabetic()) == **term
                        })
                    })
                    .count();
            }
            // A concrete reference (7805, ESP32, …) must outrank incidental 5/12 V labels.
            score += terms
                .iter()
                .filter(|term| {
                    term.len() >= 4
                        && term.chars().any(|c| c.is_ascii_digit())
                        && words.contains(term)
                })
                .count()
                * 100;
            (score, d)
        })
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
    let used: BTreeSet<_> = p
        .components
        .iter()
        .map(|c| c.definition_id.as_str())
        .collect();
    let embedded: Vec<_> = p
        .definitions
        .iter()
        .filter(|d| used.contains(d.id.as_str()))
        .map(profile)
        .collect();
    let basics = ["supply-dc", "resistor", "led", "capacitor"];
    let mut relevant: Vec<&ComponentDefinition> = Vec::new();
    for id in basics {
        if relevant.len() < detail_limit
            && !used.contains(id)
            && !relevant.iter().any(|d| d.id == id)
        {
            if let Some(d) = catalog.iter().find(|d| d.id == id) {
                relevant.push(d);
            }
        }
    }
    // A catalog with hundreds of resistor values must not crowd out the source or LED.
    for (score, d) in &ranked {
        if relevant.len() >= detail_limit {
            break;
        }
        let exact = normalized.contains(&d.id);
        if *score > 0
            && !used.contains(d.id.as_str())
            && !relevant.iter().any(|v| v.id == d.id)
            && (exact || relevant.iter().filter(|v| v.kind == d.kind).count() < 2)
        {
            relevant.push(d);
        }
    }
    let details: Vec<_> = relevant.iter().map(|d| profile(d)).collect();
    let needs_firmware = [
        "firmware", "code", "esp32", "program", "arduino", "gpio", "pwm",
    ]
    .iter()
    .any(|term| normalized.contains(term));
    let firmware = if needs_firmware && p.firmware.source.len() <= 16_000 {
        json!({"target":p.firmware.target,"filename":p.firmware.filename,"source":p.firmware.source,"complete":true})
    } else {
        json!({"target":p.firmware.target,"filename":p.firmware.filename,"sourceBytes":p.firmware.source.len(),"complete":false})
    };
    let recipe=p.simulation_recipe.as_ref().map(|r|json!({"firmware":r.firmware,"probes":r.probes,"stimuli":r.stimuli,"speed":r.speed,"physics":r.physics.iter().map(|(id,v)|(id,json!({"model":v.model,"estimated":v.estimated,"parameters":v.parameters,"failure":v.failure.as_ref().map(|f|json!({"mode":f.mode,"temperature":f.temperature,"exposure":f.exposure})),"provenanceOmitted":true}))).collect::<BTreeMap<_,_>>(),"readOnly":true}));
    let mut evidence = BTreeMap::new();
    for (id, domains) in gen_domain::qualification::for_project(p) {
        let explicit: BTreeMap<_, _> = domains
            .into_iter()
            .filter(|(_, v)| v.outside_range || v.level != gen_domain::EvidenceLevel::Estimated)
            .collect();
        if !explicit.is_empty() {
            evidence.insert(id, explicit);
        }
    }
    json!({"project":{"id":p.id,"name":p.name,"revision":p.revision,"board":p.board,"components":p.components,"nets":p.nets,"thermalLinks":p.thermal_links,"simulationSettings":p.simulation_settings,"simulationRecipe":recipe,"firmwareSimulation":{"target":"ESP32 LX6","supported":["GPIO 3.3V","ADC 12-bit fixed 11dB","LEDC","UART","display I2C writes"],"unsupported":["arbitrary external peripherals","hardware SPI","RMT","RF"],"timing":"virtual, not cycle-accurate"},"firmware":firmware,"profiles":embedded,"qualification":evidence,"copper":{"traces":p.traces.len(),"vias":p.vias.len()}},"catalogDetails":details,"catalogTotal":catalog.len(),"omitted":"Graphismes, cuivre détaillé, références non détaillées et métadonnées de provenance ; les connexions logiques et les profils utilisés sont complets. Les profils du projet sont figés et peuvent différer du catalogue."})
}

pub fn request_context(
    request: &AssistantRequest,
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
    limit: usize,
) -> Value {
    if request.target == AssistantTarget::Assembly {
        return match p.assembly.as_ref() {
            None => json!({"assembly":null,"revision":p.revision}),
            Some(a) => {
                json!({"revision":p.revision,"activeDesign":a.active,"selected":request.selected,"units":"local mm, deg, seconds; demand 0..1",
                "mounts":a.mounts.iter().take(limit.max(4)).map(|m|json!({"id":m.id,"name":m.name,"model":m.design_id,"parent":m.parent_id,"position":m.position,"rotation":m.rotation,"ownProgram":m.program.is_some()})).collect::<Vec<_>>(),
                "parts":a.parts.iter().take(limit.max(6)).map(|m|json!({"id":m.id,"name":m.name,"parent":m.parent_id,"position":m.position,"rotation":m.rotation,"joint":m.joint})).collect::<Vec<_>>(),
                "axes":a.plant.as_ref().map(|p|&p.axes),"steps":a.plant.as_ref().map(|p|p.steps.iter().take(24).collect::<Vec<_>>()),
                "harness":a.wires.iter().take(limit.max(3)).collect::<Vec<_>>()})
            }
        };
    }
    if request.mode == AssistantMode::Help {
        let selected = request
            .selected
            .as_ref()
            .and_then(|id| p.components.iter().find(|c| &c.id == id));
        return json!({"project":{"name":p.name,"revision":p.revision,"board":p.board,"componentCount":p.components.len(),"netCount":p.nets.len(),"hasWorld":p.world.is_some(),"hasRecipe":p.simulation_recipe.is_some(),"selected":selected},"view":request.view,"readOnly":true});
    }
    let search = request
        .history
        .iter()
        .filter(|t| t.role == AssistantRole::User)
        .map(|t| t.content.as_str())
        .chain(std::iter::once(request.prompt.as_str()))
        .collect::<Vec<_>>()
        .join(" ");
    if request.target == AssistantTarget::NewBoard {
        let mut blank = p.clone();
        blank.components.clear();
        blank.definitions.clear();
        blank.nets.clear();
        blank.thermal_links.clear();
        blank.simulation_recipe = None;
        blank.world = None;
        blank.firmware.source.clear();
        let mut context = context_with_limit(&search, &blank, catalog, limit);
        context["project"] = json!({"revision":p.revision,"profiles":[],"firmware":{"complete":false},"purpose":"Une NOUVELLE carte : dimensions et nom du projet courant non pertinents"});
        context["replacing"] = json!({"components":p.components.len(),"nets":p.nets.len(),"copperTraces":p.traces.len(),"world":p.world.is_some(),"explicitTarget":"newBoard","applyRequired":true});
        if let Some(count) = component_count(&request.prompt) {
            context["constraints"] = json!({"exactComponentCount":count});
        }
        if common_ground(&request.prompt) {
            context["constraints"]["commonGround"] = json!(true);
        }
        if decoupling_requested(&request.prompt) {
            context["constraints"]["mcuDecoupling"] = json!(true);
        }
        if let Some(power) = minimum_resistor_power(&request.prompt) {
            context["constraints"]["minimumResistorPowerWatts"] = json!(power);
        }
        return context;
    }
    context_with_limit(&search, p, catalog, limit)
}
pub fn response_schema(mode: AssistantMode, target: AssistantTarget) -> DomainResult<Value> {
    if mode == AssistantMode::Help {
        return Ok(
            json!({"type":"object","additionalProperties":false,"properties":{"summary":{"type":"string","minLength":1,"maxLength":6000},"commands":{"type":"array","maxItems":0,"items":{"type":"object"}},"circuit":if mode==AssistantMode::Help {json!({"type":"null"})}else{json!({"anyOf":[crate::assistant_circuit::schema(),{"type":"null"}]})}},"required":["summary","commands","circuit"]}),
        );
    }
    if target == AssistantTarget::NewBoard {
        let envelope = |action: &str, circuit: Value| json!({"type":"object","additionalProperties":false,"properties":{"action":{"type":"string","const":action},"circuit":circuit,"commands":{"type":"array","maxItems":0,"items":{"type":"object"}},"summary":{"type":"string","minLength":1,"maxLength":1800}},"required":["action","circuit","commands","summary"]});
        return Ok(
            json!({"oneOf":[envelope("clarify",json!({"type":"null"})),envelope("explain",json!({"type":"null"})),envelope("propose",crate::assistant_circuit::schema())]}),
        );
    }
    if target == AssistantTarget::Assembly {
        let point = json!({"type":"object","additionalProperties":false,"properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"]});
        let cmd = |typ: &str, fields: Value| {
            let mut props = fields.as_object().unwrap().clone();
            props.insert("action".into(), json!({"const":typ}));
            json!({"type":"object","additionalProperties":false,"required":props.keys().collect::<Vec<_>>(),"properties":props})
        };
        let commands = json!({"type":"array","maxItems":12,"items":{"oneOf":[
            cmd("setMachineDemand",json!({"partId":{"type":"string"},"time":{"type":"number","minimum":0,"maximum":3600},"demand":{"type":"number","minimum":0,"maximum":1}})),
            cmd("setAssemblyPose",json!({"id":{"type":"string"},"position":point,"rotation":point})),
            cmd("setMountProgram",json!({"instanceId":{"type":"string"},"source":{"type":"string","maxLength":16000}}))]}});
        return Ok(
            json!({"type":"object","additionalProperties":false,"properties":{"summary":{"type":"string"},"commands":commands,"circuit":{"type":"null"}},"required":["summary","commands","circuit"]}),
        );
    }
    let mut schema = answer_schema()?;
    // Put the discriminator first in the JSON object's lexical order for small models.
    if let Some(variants) = schema["$defs"]["ProjectCommand"]["oneOf"].as_array_mut() {
        for variant in variants {
            let properties = variant["properties"].as_object_mut().unwrap();
            let tag = properties.remove("type").unwrap();
            properties.insert("action".into(), tag);
            for name in variant["required"].as_array_mut().unwrap() {
                if name == "type" {
                    *name = json!("action");
                }
            }
        }
    }
    schema["properties"]["circuit"] = json!({"type":"null"});
    schema["required"]
        .as_array_mut()
        .unwrap()
        .push(json!("circuit"));
    schema["properties"]["action"] = json!({"type":"string","const":"propose"});
    schema["required"]
        .as_array_mut()
        .unwrap()
        .push(json!("action"));
    schema["properties"]["commands"]["minItems"] = json!(1);
    let definitions = schema.as_object_mut().unwrap().remove("$defs").unwrap();
    let readonly = |action: &str| json!({"type":"object","additionalProperties":false,"properties":{"action":{"type":"string","const":action},"circuit":{"type":"null"},"commands":{"type":"array","maxItems":0,"items":{"type":"object"}},"summary":{"type":"string","minLength":1,"maxLength":1800}},"required":["action","circuit","commands","summary"]});
    Ok(json!({"$defs":definitions,"oneOf":[readonly("clarify"),readonly("explain"),schema]}))
}

/// Close pin and parameter dictionaries against the detailed profiles actually supplied.
/// This also prevents small constrained decoders from inventing an endless dictionary.
fn literal_demand(request: &AssistantRequest, axes: &[String]) -> Option<Value> {
    let prompt = fold(&request.prompt);
    if !prompt.contains("consigne") && !prompt.contains("setpoint") {
        return None;
    }
    let words: Vec<_> = prompt
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .collect();
    let named: Vec<_> = axes
        .iter()
        .filter(|id| words.contains(&id.to_lowercase().as_str()))
        .collect();
    let id = match named.as_slice() {
        [one] => one.as_str(),
        [] => request
            .selected
            .as_deref()
            .filter(|s| axes.iter().any(|a| a == s))?,
        _ => return None,
    };
    let chars: Vec<char> = prompt.chars().collect();
    let mut time = vec![];
    let mut demand = vec![];
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        if i > 0 && (chars[i - 1].is_alphanumeric() || chars[i - 1] == '-') {
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len() && chars[i].is_ascii_digit() {
            i += 1
        }
        if i + 1 < chars.len() && matches!(chars[i], '.' | ',') && chars[i + 1].is_ascii_digit() {
            i += 1;
            while i < chars.len() && chars[i].is_ascii_digit() {
                i += 1
            }
        }
        let v = chars[start..i]
            .iter()
            .collect::<String>()
            .replace(',', ".")
            .parse::<f64>()
            .ok()?;
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1
        }
        let unit_start = i;
        while i < chars.len() && (chars[i].is_alphabetic() || chars[i] == '%') {
            i += 1
        }
        match chars[unit_start..i].iter().collect::<String>().as_str() {
            "s" | "seconde" | "secondes" | "second" | "seconds" => time.push(v),
            "ms" | "millisecondes" => time.push(v / 1000.),
            "%" | "pourcent" | "percent" => demand.push(v / 100.),
            _ => {}
        }
    }
    if time.len() != 1
        || demand.len() != 1
        || !(0.0..=3600.).contains(&time[0])
        || !(0.0..=1.).contains(&demand[0])
    {
        return None;
    }
    Some(json!({"action":"setMachineDemand","partId":id,"time":time[0],"demand":demand[0]}))
}
fn literal_schema(edit: &Value) -> Value {
    let fields = edit.as_object().unwrap();
    let props = fields
        .iter()
        .map(|(k, v)| {
            (
                k.clone(),
                json!({"type":if v.is_number(){"number"}else{"string"},"const":v}),
            )
        })
        .collect::<serde_json::Map<_, _>>();
    json!({"type":"array","minItems":1,"maxItems":1,"items":{"type":"object","properties":props,"required":fields.keys().collect::<Vec<_>>(),"additionalProperties":false}})
}
fn assembly_actions(prompt: &str) -> Vec<&'static str> {
    let text = fold(prompt);
    let clauses: Vec<_> = text
        .split([',', ';', '.', '!', '?'])
        .flat_map(|s| s.split(" sans "))
        .map(str::trim)
        .filter(|s| {
            !s.starts_with("ne ")
                && !s.starts_with("sans ")
                && !s.starts_with("aucun")
                && !s.starts_with("no ")
                && !s.starts_with("do not")
        })
        .collect();
    let mut allowed = Vec::new();
    let whole = clauses.join(" ");
    if ["consigne", "sequence", "demand", "setpoint", "cycle"]
        .iter()
        .any(|w| whole.contains(w))
    {
        allowed.push("setMachineDemand");
    }
    if [
        "deplace",
        "positionne",
        "place ",
        "pivote",
        "oriente",
        "rotation",
        "translate",
        "move ",
        "rotate ",
        "pose de",
    ]
    .iter()
    .any(|w| whole.contains(w))
    {
        allowed.push("setAssemblyPose");
    }
    if clauses.iter().any(|c| {
        ["programme", "firmware", "sketch", "code embarque"]
            .iter()
            .any(|w| c.contains(w))
            && [
                "ecris",
                "reecris",
                "modifie",
                "change",
                "remplace",
                "programme ",
                "write ",
                "update ",
                "replace ",
            ]
            .iter()
            .any(|w| c.contains(w))
    }) {
        allowed.push("setMountProgram");
    }
    if text.contains("sans modifier le firmware")
        || text.contains("sans changer le programme")
        || text.contains("sans modifier le programme")
    {
        allowed.retain(|op| *op != "setMountProgram")
    }
    allowed
}
fn explicit_edit(request: &AssistantRequest, context: &Value) -> Option<Value> {
    if request.mode != AssistantMode::Design || request.target != AssistantTarget::CurrentProject {
        return None;
    }
    let q = fold(&request.prompt);
    let terms: Vec<_> = q.split_whitespace().collect();
    let components = context["project"]["components"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| Some((c["id"].as_str()?, c["reference"].as_str()?)));
    if let Some(id) = crate::assistant_edits::deletion_target(&q, components) {
        return Some(json!({"action":"deleteComponent","id":id}));
    }
    if q.starts_with("propose de renommer exactement ce projet")
        || q.starts_with("renomme ce projet")
        || q.starts_with("renomme le projet")
    {
        let (_, r) = request.prompt.split_once('«')?;
        let (name, tail) = r.split_once('»')?;
        if name.trim().is_empty()
            || name.len() > 128
            || tail.contains('«')
            || (!tail.trim_matches([' ', '.']).is_empty() && !fold(tail).contains("aucune autre"))
        {
            return None;
        }
        return Some(json!({"action":"renameProject","name":name.trim()}));
    }
    if !["porte", "regle", "modifie", "change", "fixe"].contains(terms.first()?)
        || !q.contains("resistance")
        || !(q.contains("uniquement") || q.contains("sans modifier autre chose"))
    {
        return None;
    }
    let values: Vec<_> = terms
        .windows(2)
        .filter_map(|w| match w[1].trim_end_matches(['.', ',', ';']) {
            "ohm" | "ohms" | "ω" => w[0].replace(',', ".").parse::<f64>().ok(),
            _ => None,
        })
        .collect();
    if values.len() != 1 {
        return None;
    }
    let parts: Vec<_> = context["project"]["components"]
        .as_array()?
        .iter()
        .filter(|c| {
            [c["id"].as_str(), c["reference"].as_str()]
                .into_iter()
                .flatten()
                .any(|id| {
                    terms.iter().any(|x| {
                        x.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_')
                            == id.to_lowercase()
                    })
                })
        })
        .collect();
    if parts.len() != 1 || !parts[0]["values"]["resistance"].is_number() {
        return None;
    }
    Some(json!({"action":"setParameter","id":parts[0]["id"],"key":"resistance","value":values[0]}))
}
// A fully specified DC indicator has no missing supply or load specification.
fn specified_led_series(request: &AssistantRequest) -> bool {
    let mut brief = fold(&request.prompt);
    if !brief.contains("led") || !brief.contains("resist") {
        if let Some(previous) = request
            .history
            .iter()
            .rev()
            .find(|h| h.role == AssistantRole::User)
        {
            brief.push(' ');
            brief.push_str(&fold(&previous.content));
        }
    }
    if component_count(&brief).is_some_and(|n| n != 3)
        || [
            "condensateur",
            "capacitor",
            "transistor",
            "mosfet",
            "regulateur",
            "capteur",
            "esp32",
            "moteur",
            "autre resistance",
            "deux resistances",
            "deux led",
            "plusieurs",
            "parallele",
        ]
        .iter()
        .any(|w| brief.contains(w))
    {
        return false;
    }
    let ambiguous = [
        "je ne connais",
        "a determiner",
        "pas encore",
        "inconnu",
        "peut-etre",
        "unknown",
        "what voltage",
        "quelle tension",
    ];
    if ambiguous.iter().any(|w| brief.contains(w)) {
        return false;
    }
    let words: Vec<_> = brief
        .split(|c: char| !c.is_alphanumeric() && c != '.' && c != ',')
        .filter(|w| !w.is_empty())
        .collect();
    let voltages = words
        .windows(2)
        .filter(|w| {
            w[0].trim_end_matches([',', '.'])
                .replace(',', ".")
                .parse::<f64>()
                .is_ok()
                && matches!(w[1].trim_end_matches([',', '.']), "v" | "volt" | "volts")
        })
        .count();
    brief.contains("led")
        && brief.contains("resist")
        && brief.contains("serie")
        && (brief.contains("ohm") || brief.contains('ω'))
        && voltages >= 2
}

// A fully dimensioned passive network with its three named nets can be previewed immediately.
fn specified_passive_network(prompt: &str) -> Option<crate::assistant_quantities::PassiveNominals> {
    let brief = fold(prompt);
    let complete = ["vin", "vout", "gnd", "source dc", "resist"]
        .iter()
        .all(|term| brief.contains(term))
        && (brief.contains("ω") || brief.contains("ohm"))
        && (brief.contains("pont diviseur")
            || brief.contains("voltage divider")
            || ((brief.contains("passe-bas") || brief.contains("low-pass"))
                && (brief.contains("condensateur") || brief.contains("capacitor"))
                && ["µf", "μf", "uf", "nf", "pf"]
                    .iter()
                    .any(|u| brief.contains(u))))
        && (component_count(prompt) == Some(3) || brief.contains("aucune autre piece"));
    let specified = complete
        && ["cree ", "concois ", "create ", "design "]
            .iter()
            .any(|p| brief.trim_start().starts_with(p))
        && ![
            "inconnu",
            "a determiner",
            "je ne sais",
            "pas encore",
            "quelle valeur",
            "unknown",
            "?",
        ]
        .iter()
        .any(|w| brief.contains(w));
    if !specified {
        return None;
    }
    let filter = brief.contains("passe-bas") || brief.contains("low-pass");
    crate::assistant_quantities::PassiveNominals::parse(&brief, filter)
}
pub fn constrain_creation_schema(
    mut schema: Value,
    request: &AssistantRequest,
    context: &Value,
) -> Value {
    if request.mode == AssistantMode::Design && request.target == AssistantTarget::Assembly {
        let allowed = assembly_actions(&request.prompt);
        let commands = &mut schema["properties"]["commands"];
        let axes: Vec<_> = context["axes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|a| a["partId"].as_str().map(str::to_owned))
            .collect();
        if allowed == ["setMachineDemand"] {
            if let Some(edit) = literal_demand(request, &axes) {
                *commands = literal_schema(&edit);
                return schema;
            }
        }
        if allowed.is_empty() {
            *commands = json!({"type":"array","maxItems":0,"items":{"type":"object"}});
        } else if let Some(variants) = commands["items"]["oneOf"].as_array_mut() {
            variants.retain(|v| {
                v["properties"]["action"]["const"]
                    .as_str()
                    .is_some_and(|n| allowed.contains(&n))
            });
        }
        return schema;
    }
    if let Some(edit) = explicit_edit(request, context) {
        let mut proposal = schema["oneOf"]
            .as_array()
            .and_then(|v| v.last())
            .cloned()
            .unwrap_or(Value::Null);
        if proposal.is_object() {
            proposal["properties"]["commands"] = literal_schema(&edit);
            return proposal;
        }
    }
    if request.mode != AssistantMode::Design || request.target != AssistantTarget::NewBoard {
        return schema;
    }
    let passives = specified_passive_network(&request.prompt);
    let series = specified_led_series(request)
        .then(|| crate::assistant_quantities::SeriesLed::from_request(request));
    let variants: Vec<_> = context["catalogDetails"].as_array().into_iter().flatten().flat_map(|profile| {
        let mut pins = serde_json::Map::new();
        let required = profile["requiredPins"].as_array().cloned().unwrap_or_default();
        for pin in profile["pins"].as_array().into_iter().flatten() {
            if let Some(id) = pin[3].as_str().or_else(||pin[0].as_str()) {
                pins.insert(id.into(), json!({"type":"string","minLength":1,"maxLength":80}));
            }
        }
        let values = profile["parameters"].as_array().into_iter().flatten().filter_map(|v| v["key"].as_str().map(|key| (key.to_string(),json!({"type":"number","minimum":v["min"],"maximum":v["max"]})))).collect::<serde_json::Map<_,_>>();
        let mut part = json!({"type":"object","additionalProperties":false,"properties":{"alias":{"type":"string","pattern":"^\\$[A-Za-z][A-Za-z0-9_]{0,31}$"},"definitionId":{"const":profile["id"]},"pinNets":{"type":"object","additionalProperties":false,"properties":pins,"required":required},"values":{"type":"object","additionalProperties":false,"properties":values}},"required":["alias","definitionId","pinNets","values"]});
        if let Some(network) = &passives {
            network.constrain_pins(profile["id"].as_str().unwrap_or(""), &mut part);
        }
        let passive_value = passives.as_ref().and_then(|p| p.parameter(profile["kind"].as_str().unwrap_or("")));
        if passives.is_some() && passive_value.is_none() {return vec![];}
        if let Some((key,value))=passive_value.or_else(||series.as_ref().and_then(|s|s.parameter(profile["id"].as_str().unwrap_or("")))){
            if let Some(spec)=part["properties"]["values"]["properties"].get_mut(key){
                if spec["minimum"].as_f64().is_none_or(|min|value>=min) && spec["maximum"].as_f64().is_none_or(|max|value<=max){
                    *spec=json!({"type":"number","const":value});
                    part["properties"]["values"]["required"]=json!([key]);
                }
            }
        }
        if profile["kind"]=="resistor" {
            if let Some(minimum)=minimum_resistor_power(&request.prompt) {
                if let Some(spec)=profile["parameters"].as_array().and_then(|p|p.iter().find(|v|v["key"]=="ratedPower")) {
                    let max=spec["max"].as_f64().unwrap_or(0.);
                    if minimum>max {return vec![];}
                    let mut ratings=vec![minimum];
                    ratings.extend([0.125,0.25,0.5,1.,2.,5.,10.,25.,50.,100.].into_iter().filter(|v|*v>=minimum && *v<=max));
                    if let Some(default)=spec["default"].as_f64().filter(|v|*v>=minimum && *v<=max) {ratings.push(default);}
                    ratings.sort_by(f64::total_cmp);ratings.dedup();
                    part["properties"]["values"]["properties"]["ratedPower"]=json!({"type":"number","enum":ratings});
                    if spec["default"].as_f64().is_some_and(|v|v<minimum) {let mut names=part["properties"]["values"]["required"].as_array().cloned().unwrap_or_default();names.push(json!("ratedPower"));part["properties"]["values"]["required"]=json!(names);}
                }
            }
        }
        let operating = crate::assistant_calculations::operating_parameters(profile["kind"].as_str().unwrap_or(""));
        if !operating.is_empty() {
            let mut needed=part["properties"]["values"]["required"].as_array().cloned().unwrap_or_default();
            needed.extend(operating.iter().map(|v|json!(v)));
            part["properties"]["values"]["required"] = json!(needed);
        }
        if profile["kind"] == "resistor" {
            if !resistance_calculation_allowed(&request.prompt) {return vec![part];}
            let mut calculated = part.clone();
            let rating_requirements=calculated["properties"]["values"]["required"].as_array().cloned().unwrap_or_default().into_iter().filter(|v|v!="resistance").collect::<Vec<_>>();
            if rating_requirements.is_empty(){calculated["properties"]["values"].as_object_mut().unwrap().remove("required");} else {calculated["properties"]["values"]["required"]=json!(rating_requirements);}
            calculated["properties"]["values"]["properties"].as_object_mut().unwrap().remove("resistance");
            calculated["properties"]["resistanceForCurrent"] = crate::assistant_calculations::ResistanceForCurrent::schema();
            calculated["required"].as_array_mut().unwrap().push(json!("resistanceForCurrent"));
            if request.prompt.contains('Ω') || fold(&request.prompt).contains("ohm") {vec![part,calculated]} else {vec![calculated,part]}
        } else { vec![part] }
    }).collect();
    if variants.is_empty() {
        schema["oneOf"].as_array_mut().unwrap().truncate(2);
    } else {
        schema["oneOf"][2]["properties"]["circuit"]["properties"]["components"]["items"] =
            json!({"oneOf":variants});
        if let Some(count) =
            component_count(&request.prompt).or_else(|| passives.as_ref().map(|_| 3))
        {
            if !(1..=48).contains(&count) {
                schema["oneOf"].as_array_mut().unwrap().truncate(2);
            } else {
                schema["oneOf"][2]["properties"]["circuit"]["properties"]["components"]["minItems"] =
                    json!(count);
                schema["oneOf"][2]["properties"]["circuit"]["properties"]["components"]["maxItems"] =
                    json!(count);
            }
        }
    }
    if (series.is_some() || passives.is_some())
        && schema["oneOf"].as_array().is_some_and(|v| v.len() == 3)
    {
        return schema["oneOf"][2].take();
    }
    schema
}

pub fn answer_schema() -> DomainResult<Value> {
    let schema: Value = serde_json::from_str(include_str!(
        "../../../packages/contracts/project.schema.json"
    ))
    .map_err(|e| e.to_string())?;
    let mut definitions = schema["$defs"]
        .as_object()
        .ok_or("Contrats absents")?
        .clone();
    let variants = definitions
        .get_mut("ProjectCommand")
        .and_then(|d| d.get_mut("oneOf"))
        .and_then(Value::as_array_mut)
        .ok_or("Commandes absentes")?;
    variants.retain(|v| {
        matches!(
            v["properties"]["type"]["const"].as_str(),
            Some(
                "renameProject"
                    | "setBoard"
                    | "addComponent"
                    | "moveComponent"
                    | "rotateComponent"
                    | "deleteComponent"
                    | "setParameter"
                    | "connectPins"
                    | "disconnectPin"
                    | "renameNet"
                    | "addThermalLink"
                    | "deleteThermalLink"
                    | "setSimulation"
                    | "setFirmware"
            )
        )
    });
    variants.insert(0, json!({"type":"object","additionalProperties":false,"description":"Dimensionne uniquement la résistance R=U/I, sans changer son calibre ni le reste du circuit. À utiliser quand le besoin donne un courant visé plutôt qu’une valeur en ohms.","properties":{"type":{"const":"setResistanceForCurrent"},"id":{"type":"string"},"target":crate::assistant_calculations::ResistanceForCurrent::schema()},"required":["type","id","target"]}));
    variants.insert(0, json!({"type":"object","additionalProperties":false,"description":"Remplacement littéral unique dans le programme existant complet. Préserve chaque autre octet ; idéal pour modifier une constante sans réécrire le programme.","properties":{"type":{"const":"patchFirmware"},"find":{"type":"string","minLength":1,"maxLength":8000},"replace":{"type":"string","maxLength":16000}},"required":["type","find","replace"]}));
    for variant in variants {
        if variant["properties"]["type"]["const"] == "deleteComponent" {
            variant["description"] = json!(
                "Supprime la pièce ET ses broches dans les réseaux, sans modifier les connexions des pièces conservées. Suffit pour supprimer une branche ; aucun disconnectPin de nettoyage."
            );
        }
        if variant["properties"]["type"]["const"] == "disconnectPin" {
            variant["description"] = json!(
                "Débranche réellement la broche ciblée d’une pièce conservée. Ne sert PAS à nettoyer deleteComponent : cela casserait le circuit conservé."
            );
        }
        if variant["properties"]["type"]["const"] == "addComponent" {
            variant["description"] = json!(
                "Ajoute une pièce placée automatiquement par Rust sans chevauchement. Utilisez ensuite moveComponent uniquement si l’utilisateur impose des coordonnées."
            );
            variant["properties"].as_object_mut().unwrap().remove("x");
            variant["properties"].as_object_mut().unwrap().remove("y");
            variant["properties"]["alias"] =
                json!({"type":"string","pattern":"^\\$[A-Za-z][A-Za-z0-9_]{0,31}$"});
            variant["required"]
                .as_array_mut()
                .ok_or("Contrat d’ajout invalide")?
                .push(json!("alias"));
            variant["required"]
                .as_array_mut()
                .unwrap()
                .retain(|v| v != "x" && v != "y");
        }
    }
    let mut needed = std::collections::BTreeSet::from(["ProjectCommand".to_string()]);
    let mut todo = vec!["ProjectCommand".to_string()];
    fn refs(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                if let Some(s) = m
                    .get("$ref")
                    .and_then(Value::as_str)
                    .and_then(|s| s.strip_prefix("#/$defs/"))
                {
                    out.push(s.into());
                }
                for v in m.values() {
                    refs(v, out);
                }
            }
            Value::Array(a) => {
                for v in a {
                    refs(v, out);
                }
            }
            _ => {}
        }
    }
    while let Some(name) = todo.pop() {
        let def = definitions
            .get(&name)
            .ok_or("Référence de contrat absente")?;
        let mut found = vec![];
        refs(def, &mut found);
        for r in found {
            if needed.insert(r.clone()) {
                todo.push(r);
            }
        }
    }
    let defs: serde_json::Map<_, _> = needed
        .iter()
        .map(|name| (name.clone(), definitions[name].clone()))
        .collect();
    Ok(
        json!({"type":"object","additionalProperties":false,"properties":{"summary":{"type":"string","maxLength":6000},"commands":{"type":"array","maxItems":12,"items":{"$ref":"#/$defs/ProjectCommand"}}},"required":["summary","commands"],"$defs":defs}),
    )
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DraftAnswer {
    action: Option<ResponseIntent>,
    summary: String,
    commands: Vec<Value>,
    circuit: Option<crate::assistant_circuit::DraftCircuit>,
}
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum ResponseIntent {
    Clarify,
    Explain,
    Propose,
}
impl DraftAnswer {
    fn validate_intent(&self) -> DomainResult<()> {
        let has_changes = !self.commands.is_empty() || self.circuit.is_some();
        match self.action {
            Some(ResponseIntent::Clarify | ResponseIntent::Explain) if has_changes => Err("Une clarification ou explication ne peut proposer aucune opération ni circuit".into()),
            Some(ResponseIntent::Propose) if !has_changes => Err("Une proposition doit contenir un circuit ou des opérations ; sinon choisissez clarify ou explain".into()),
            _ => Ok(())
        }
    }
}
fn resolve_id(id: &mut String, aliases: &BTreeMap<String, String>) -> DomainResult<()> {
    if id.starts_with('$') {
        *id = aliases
            .get(id)
            .ok_or_else(|| format!("Alias de composant inconnu : {id}"))?
            .clone();
    }
    Ok(())
}
fn resolve_command(
    command: &mut ProjectCommand,
    aliases: &BTreeMap<String, String>,
) -> DomainResult<()> {
    use ProjectCommand::*;
    match command {
        MoveComponent { id, .. }
        | MoveSymbol { id, .. }
        | RotateComponent { id }
        | RotateSymbol { id }
        | SetParameter { id, .. }
        | DeleteComponent { id } => resolve_id(id, aliases)?,
        TranslateSelection { ids, .. }
        | RotateSelection { ids, .. }
        | DeleteSelection { ids }
        | DuplicateSelection { ids, .. } => {
            for id in ids {
                resolve_id(id, aliases)?;
            }
        }
        ConnectPins { from, to } => {
            resolve_id(&mut from.component_id, aliases)?;
            resolve_id(&mut to.component_id, aliases)?;
        }
        DisconnectPin { pin } => resolve_id(&mut pin.component_id, aliases)?,
        AddThermalLink { from, to, .. } => {
            resolve_id(from, aliases)?;
            resolve_id(to, aliases)?;
        }
        _ => {}
    }
    Ok(())
}
/// Replay prefixes against the same revision as the final atomic transaction.
/// No changes are persisted, and the generated IDs are the domain's own IDs.
pub fn resolve_answer(
    content: &str,
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
) -> DomainResult<AssistantAnswer> {
    if content.len() > 32_000 {
        return Err("Réponse locale trop volumineuse".into());
    }
    let draft: DraftAnswer =
        serde_json::from_str(content).map_err(|e| format!("Proposition JSON invalide : {e}"))?;
    draft.validate_intent()?;
    if draft.summary.trim().is_empty() || draft.summary.len() > 6000 || draft.commands.len() > 12 {
        return Err("Réponse hors budget".into());
    }
    if draft.circuit.is_some() {
        return Err("Un plan complet nécessite la cible Nouvelle carte".into());
    }
    let mut aliases = BTreeMap::new();
    let mut seen_aliases = BTreeSet::new();
    let mut commands = Vec::new();
    let mut working = p.clone();
    let removed: BTreeSet<_> = draft
        .commands
        .iter()
        .filter(|v| v["type"] == "deleteComponent")
        .filter_map(|v| v["id"].as_str().map(str::to_string))
        .collect();
    for (index, mut value) in draft.commands.into_iter().enumerate() {
        if value["type"] == "patchFirmware" {
            #[derive(serde::Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Patch {
                r#type: String,
                find: String,
                replace: String,
            }
            let patch: Patch = serde_json::from_value(value)
                .map_err(|e| format!("Patch firmware invalide : {e}"))?;
            debug_assert_eq!(patch.r#type, "patchFirmware");
            let source = &working.firmware.source;
            if patch.find.trim().is_empty()
                || patch.find.len() > 8000
                || patch.replace.len() > 16000
                || source.len() > 16000
                || source.find(&patch.find).is_none()
                || source.find(&patch.find) != source.rfind(&patch.find)
            {
                return Err("patchFirmware attend un extrait littéral présent exactement une fois dans le programme complet ; copiez une ligne ou un contexte unique".into());
            }
            if patch.find == patch.replace {
                return Err("Le patch firmware ne change rien".into());
            }
            value = json!({"type":"setFirmware","source":source.replacen(&patch.find,&patch.replace,1)});
        }
        if value["type"] == "setResistanceForCurrent" {
            #[derive(serde::Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Sizing {
                r#type: String,
                id: String,
                target: crate::assistant_calculations::ResistanceForCurrent,
            }
            let sizing: Sizing = serde_json::from_value(value)
                .map_err(|e| format!("Dimensionnement invalide : {e}"))?;
            debug_assert_eq!(sizing.r#type, "setResistanceForCurrent");
            let id = aliases.get(&sizing.id).unwrap_or(&sizing.id);
            if !working.components.iter().any(|c| {
                c.id == *id
                    && working
                        .definitions
                        .iter()
                        .any(|d| d.id == c.definition_id && d.kind == "resistor")
            }) {
                return Err("Le dimensionnement R=U/I doit viser une résistance existante".into());
            }
            value = json!({"type":"setParameter","id":id,"key":"resistance","value":sizing.target.resistance()?});
        }
        if value["type"] == "setSimulationRecipe" {
            return Err(
                "Les recettes de laboratoire ne sont pas modifiables par l’assistant".into(),
            );
        }
        let mut rotations = 0;
        let alias = if value["type"] == "addComponent" {
            if value.get("x").is_none() && value.get("y").is_none() {
                let id = value["definitionId"]
                    .as_str()
                    .ok_or("Définition d’ajout absente")?;
                let (point, angle) =
                    crate::assistant_circuit::add_position(&working, catalog, id, &removed)?;
                rotations = (angle / 90.) as u8;
                value["x"] = json!(point.x);
                value["y"] = json!(point.y);
            }
            Some(
                value
                    .as_object_mut()
                    .and_then(|m| m.remove("alias"))
                    .ok_or("Un ajout doit déclarer un alias de composant")?
                    .as_str()
                    .ok_or("Alias de composant invalide")?
                    .to_owned(),
            )
        } else {
            None
        };
        if let Some(alias) = &alias {
            let suffix = alias
                .strip_prefix('$')
                .ok_or("Un alias doit commencer par $")?;
            if suffix.is_empty()
                || suffix.len() > 32
                || !suffix.as_bytes()[0].is_ascii_alphabetic()
                || !suffix
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_')
                || !seen_aliases.insert(alias.clone())
            {
                return Err("Alias de composant invalide ou dupliqué".into());
            }
        }
        let mut command: ProjectCommand = serde_json::from_value(value)
            .map_err(|e| format!("Commande {} invalide : {e}", index + 1))?;
        if matches!(
            &command,
            ProjectCommand::AddTrace { .. }
                | ProjectCommand::DeleteTrace { .. }
                | ProjectCommand::AddVia { .. }
                | ProjectCommand::DeleteVia { .. }
                | ProjectCommand::ClearRouting {}
                | ProjectCommand::ReplaceRouting { .. }
        ) {
            return Err(
                "Le cuivre détaillé n’est pas exposé au modèle ; utilisez le routeur du projet"
                    .into(),
            );
        }
        if !matches!(
            &command,
            ProjectCommand::RenameProject { .. }
                | ProjectCommand::SetBoard { .. }
                | ProjectCommand::AddComponent { .. }
                | ProjectCommand::MoveComponent { .. }
                | ProjectCommand::RotateComponent { .. }
                | ProjectCommand::DeleteComponent { .. }
                | ProjectCommand::SetParameter { .. }
                | ProjectCommand::ConnectPins { .. }
                | ProjectCommand::DisconnectPin { .. }
                | ProjectCommand::RenameNet { .. }
                | ProjectCommand::AddThermalLink { .. }
                | ProjectCommand::DeleteThermalLink { .. }
                | ProjectCommand::SetSimulation { .. }
                | ProjectCommand::SetFirmware { .. }
        ) {
            return Err("Cette opération n’est pas exposée à l’assistant".into());
        }
        resolve_command(&mut command, &aliases)?;
        match &mut command {
            ProjectCommand::ConnectPins { from, to } => {
                *from = crate::assistant_circuit::resolve_pin(&working, from)?;
                *to = crate::assistant_circuit::resolve_pin(&working, to)?;
            }
            ProjectCommand::DisconnectPin { pin } => {
                *pin = crate::assistant_circuit::resolve_pin(&working, pin)?
            }
            _ => {}
        }
        if matches!(&command,ProjectCommand::SetFirmware{source} if source.len()>16_000) {
            return Err("Firmware proposé limité à 16 Ko".into());
        }
        commands.push(command);
        let next = apply_batch(
            p,
            &CommandBatch {
                expected_revision: p.revision,
                commands: commands.clone(),
            },
            catalog,
        )
        .map_err(|e| {
            let note = if matches!(commands.last(), Some(ProjectCommand::DisconnectPin { .. })) {
                " deleteComponent retire déjà les connexions de la pièce supprimée. Retirez les disconnectPin de nettoyage : ils débranchent les pièces conservées."
            } else { "" };
            format!("Commande {} refusée : {e}.{note}", index + 1)
        })?;
        let mut next = next;
        aliases.retain(|_, id| next.components.iter().any(|c| c.id == *id));
        if let Some(alias) = alias {
            let added = next
                .components
                .iter()
                .find(|c| !working.components.iter().any(|before| before.id == c.id))
                .ok_or("Identifiant du composant ajouté absent")?;
            let id = added.id.clone();
            aliases.insert(alias, id.clone());
            if rotations > 0 {
                for _ in 0..rotations {
                    commands.push(ProjectCommand::RotateComponent { id: id.clone() });
                }
                next = apply_batch(
                    p,
                    &CommandBatch {
                        expected_revision: p.revision,
                        commands: commands.clone(),
                    },
                    catalog,
                )?;
            }
        }
        working = next;
    }
    Ok(AssistantAnswer {
        summary: draft.summary,
        commands,
    })
}

/// Modes are enforced after inference as well as by the constrained output schema.
pub fn resolve_response(
    content: &str,
    request: &AssistantRequest,
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
) -> DomainResult<AssistantAnswer> {
    if content.len() > 32000 {
        return Err("Réponse locale trop volumineuse".into());
    }
    let draft: DraftAnswer =
        serde_json::from_str(content).map_err(|e| format!("Proposition JSON invalide : {e}"))?;
    draft.validate_intent()?;
    if draft.summary.trim().is_empty() || draft.summary.len() > 6000 {
        return Err("Résumé absent ou trop long".into());
    }
    if request.mode == AssistantMode::Help {
        if !draft.commands.is_empty() || draft.circuit.is_some() {
            return Err("Le mode Aide est strictement en lecture seule".into());
        }
        let prompt = fold(&request.prompt);
        let first = prompt.trim_start().split_whitespace().next().unwrap_or("");
        let asks_to_apply = [
            "renomme", "supprime", "modifie", "change", "ajoute", "remplace", "cree", "deplace",
            "regle", "applique", "rename", "delete", "remove", "add", "create", "replace", "apply",
        ]
        .contains(&first)
            || prompt.contains("fais-le directement");
        let summary = if asks_to_apply {
            "Le mode Aide laisse votre projet en lecture seule. Pour demander cette modification, ouvrez Conception électronique, choisissez le projet actuel et examinez la proposition avant de l’appliquer.".to_string()
        } else {
            draft.summary
        };
        return Ok(AssistantAnswer {
            summary,
            commands: vec![],
        });
    }
    if request.target == AssistantTarget::NewBoard {
        if !draft.commands.is_empty() {
            return Err(
                "Nouvelle carte attend un plan de circuit, pas des commandes brutes".into(),
            );
        }
        return match draft.circuit {
            Some(plan) => {
                let plan = plan.into_plan()?;
                if let Some(minimum) = minimum_resistor_power(&request.prompt) {
                    for part in &plan.parts {
                        if let Some(profile) = catalog
                            .iter()
                            .find(|d| d.id == part.definition_id && d.kind == "resistor")
                        {
                            let rating = part
                                .values
                                .get("ratedPower")
                                .copied()
                                .or_else(|| {
                                    profile
                                        .parameters
                                        .iter()
                                        .find(|p| p.key == "ratedPower")
                                        .map(|p| p.initial)
                                })
                                .unwrap_or(0.);
                            if rating < minimum {
                                return Err(format!(
                                    "{} : ratedPower={rating} W est inférieur au calibre minimal demandé {minimum} W. Le calibre nominal doit respecter le minimum, indépendamment de la dissipation calculée",
                                    part.alias
                                ));
                            }
                        }
                    }
                }
                if !resistance_calculation_allowed(&request.prompt)
                    && plan
                        .parts
                        .iter()
                        .any(|part| part.resistance_for_current.is_some())
                {
                    return Err("La demande impose une résistance en ohms : fournissez values.resistance sans resistanceForCurrent. Conservez la valeur demandée au lieu de viser le courant nominal du profil".into());
                }
                if let Some(count) = component_count(&request.prompt) {
                    if plan.parts.len() != count {
                        return Err(format!(
                            "Le brief impose exactement {count} composants, le plan en contient {}. Corrigez la liste complète sans doublon",
                            plan.parts.len()
                        ));
                    }
                }
                crate::assistant_circuit::compile(
                    plan,
                    p,
                    catalog,
                    draft.summary,
                    common_ground(&request.prompt),
                    decoupling_requested(&request.prompt),
                )
            }
            None => Ok(AssistantAnswer {
                summary: draft.summary,
                commands: vec![],
            }),
        };
    }
    let mut commands = draft.commands;
    for command in &mut commands {
        if let Some(object) = command.as_object_mut() {
            if let Some(action) = object.remove("action") {
                if object.contains_key("type") {
                    return Err("Une opération ne peut pas déclarer action et type ensemble".into());
                }
                object.insert("type".into(), action);
            }
        }
    }
    if request.target == AssistantTarget::CurrentProject {
        let components = p
            .components
            .iter()
            .map(|c| (c.id.as_str(), c.reference.as_str()));
        if let Some(id) =
            crate::assistant_edits::deletion_target(&fold(&request.prompt), components)
        {
            if commands.as_slice() != [json!({"type":"deleteComponent","id":id})] {
                return Err(format!(
                    "La suppression demandée porte uniquement sur {id}. Proposez cette unique opération."
                ));
            }
        }
    }
    if request.target == AssistantTarget::Assembly {
        if draft.circuit.is_some()
            || commands.len() > 12
            || p.assembly.is_none() && !commands.is_empty()
        {
            return Err("Proposition de montage invalide".into());
        }
        let allowed = assembly_actions(&request.prompt);
        if commands
            .iter()
            .any(|v| !v["type"].as_str().is_some_and(|n| allowed.contains(&n)))
        {
            return Err("Cette proposition inclut une opération étrangère à la demande. Retirez-la et conservez uniquement la modification demandée.".into());
        }
        if !commands.is_empty() && allowed == ["setMachineDemand"] {
            let axes: Vec<_> = p
                .assembly
                .as_ref()
                .and_then(|a| a.plant.as_ref())
                .map(|m| m.axes.iter().map(|a| a.part_id.clone()).collect())
                .unwrap_or_default();
            if let Some(expected) = literal_demand(request, &axes) {
                let matches = commands.len() == 1
                    && commands[0]["partId"] == expected["partId"]
                    && ["time", "demand"]
                        .iter()
                        .all(|k| commands[0][k].as_f64() == expected[k].as_f64());
                if !matches {
                    return Err(format!(
                        "La consigne doit respecter l’axe, l’instant et la valeur explicites : {expected}"
                    ));
                }
            }
        }
        let commands: Vec<ProjectCommand> =
            serde_json::from_value(json!(commands)).map_err(|e| e.to_string())?;
        if commands.iter().any(|c| {
            !matches!(
                c,
                ProjectCommand::SetMachineDemand { .. }
                    | ProjectCommand::SetAssemblyPose { .. }
                    | ProjectCommand::SetMountProgram { .. }
            ) || matches!(c,ProjectCommand::SetMountProgram{source,..} if source.len()>16000)
        }) {
            return Err("Opération hors du périmètre du montage".into());
        }
        if !commands.is_empty() {
            apply_batch(
                p,
                &CommandBatch {
                    expected_revision: p.revision,
                    commands: commands.clone(),
                },
                catalog,
            )?;
        }
        return Ok(AssistantAnswer {
            summary: draft.summary,
            commands,
        });
    }
    if commands.iter().any(|c| {
        matches!(
            c["type"].as_str(),
            Some(
                "setMachineDemand"
                    | "setAssemblyPose"
                    | "setMountProgram"
                    | "setAssembly"
                    | "editBoardDesign"
            )
        )
    }) {
        return Err("Choisissez explicitement la cible Montage".into());
    }
    resolve_answer(
        &json!({"summary":draft.summary,"commands":commands}).to_string(),
        p,
        catalog,
    )
}
