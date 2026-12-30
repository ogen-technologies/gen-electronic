//! A dangling-net repair changes bounded assignments, rather than regenerating a whole board.
use gen_domain::{ComponentDefinition, DomainResult};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) struct PinNetRepair {
    original: Value,
    pins: Vec<(usize, String, String, String)>,
    nets: BTreeSet<String>,
    forbidden: BTreeMap<(String, String), BTreeSet<String>>,
    members: BTreeMap<String, Vec<Value>>,
}
impl PinNetRepair {
    pub fn for_decoupling(content: &str, catalog: &[ComponentDefinition]) -> Option<Self> {
        let original: Value = serde_json::from_str(content).ok()?;
        let plan = serde_json::from_value::<crate::assistant_circuit::DraftCircuit>(
            original["circuit"].clone(),
        )
        .ok()?
        .into_plan()
        .ok()?;
        let mut faults = crate::assistant_circuit::decoupling_faults(&plan, catalog);
        if faults.len() != 1 {
            return None;
        }
        let change = faults.pop()?;
        let (index, part) = original["circuit"]["components"]
            .as_array()?
            .iter()
            .enumerate()
            .find(|(_, p)| p["alias"] == change.component)?;
        let old = part["pinNets"][&change.pin].as_str()?.to_string();
        Some(Self {
            original,
            pins: vec![(index, change.component, change.pin, old)],
            nets: BTreeSet::from([change.net]),
            forbidden: BTreeMap::new(),
            members: BTreeMap::new(),
        })
    }
    pub fn for_answer(content: &str, catalog: &[ComponentDefinition]) -> Option<Self> {
        let original: Value = serde_json::from_str(content).ok()?;
        let parts = original["circuit"]["components"].as_array()?;
        if parts.is_empty() || parts.len() > 48 {
            return None;
        }
        let mut owners: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let mut pins = Vec::new();
        let mut aliases = BTreeSet::new();
        let mut forbidden = BTreeMap::new();
        let mut members: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for (index, part) in parts.iter().enumerate() {
            let alias = part["alias"].as_str()?;
            if !aliases.insert(alias) {
                return None;
            }
            let entries = part["pinNets"].as_object()?;
            if entries.len() > 64 {
                return None;
            }
            for (pin, net) in entries {
                let net = net.as_str()?;
                if net.is_empty() || net.len() > 80 {
                    return None;
                }
                owners.entry(net.into()).or_default().insert(alias.into());
                pins.push((index, alias.into(), pin.clone(), net.into()));
                members.entry(net.into()).or_default().push(json!({"component":alias,"pin":pin,"definitionId":part["definitionId"],"sourceVoltage":part["values"]["voltage"]}));
                if catalog.iter().any(|d| {
                    part["definitionId"] == d.id
                        && d.pins.len() == 2
                        && d.kind != "connector"
                        && d.electrical_model != "geometry"
                }) {
                    forbidden.insert(
                        (alias.to_string(), pin.clone()),
                        entries
                            .iter()
                            .filter(|(other, _)| *other != pin)
                            .filter_map(|(_, v)| v.as_str().map(str::to_string))
                            .collect(),
                    );
                }
            }
        }
        if pins.len() > 384 {
            return None;
        }
        pins.retain(|(_, _, _, net)| owners[net].len() < 2);
        let nets = owners.into_keys().collect::<BTreeSet<_>>();
        if pins.is_empty() || pins.len() > 8 || nets.len() < 2 {
            return None;
        }
        let repair = Self {
            original,
            pins,
            nets,
            forbidden,
            members,
        };
        if repair.pins.iter().any(|p| repair.choices(p).is_empty()) {
            return None;
        }
        Some(repair)
    }
    fn choices(&self, pin: &(usize, String, String, String)) -> Vec<String> {
        self.nets
            .iter()
            .filter(|net| {
                **net != pin.3
                    && !self
                        .forbidden
                        .get(&(pin.1.clone(), pin.2.clone()))
                        .is_some_and(|set| set.contains(*net))
            })
            .cloned()
            .collect()
    }
    pub fn context(&self) -> Value {
        json!({"pins":self.pins.iter().map(|p|json!({"component":p.1,"pin":p.2,"oldNetwork":p.3,"allowedNetworks":self.choices(p)})).collect::<Vec<_>>(),"networkMembers":self.members})
    }
    pub fn schema(&self) -> Value {
        let variants:Vec<_>=self.pins.iter().map(|p|json!({"type":"object","additionalProperties":false,"properties":{"component":{"const":p.1},"pin":{"const":p.2},"net":{"type":"string","enum":self.choices(p)}},"required":["component","pin","net"]})).collect();
        let response = |action: &str, repairs: Value| json!({"type":"object","additionalProperties":false,"properties":{"action":{"const":action},"repairs":repairs,"summary":{"type":"string","minLength":1,"maxLength":1200}},"required":["action","repairs","summary"]});
        json!({"oneOf":[response("repair",json!({"type":"array","minItems":1,"maxItems":self.pins.len(),"items":{"oneOf":variants}})),response("clarify",json!({"type":"array","maxItems":0,"items":{"type":"object"}}))]})
    }
    pub fn apply(&self, content: &str) -> DomainResult<String> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Reply {
            action: String,
            repairs: Vec<Assignment>,
            summary: String,
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Assignment {
            component: String,
            pin: String,
            net: String,
        }
        let reply: Reply = serde_json::from_str(content)
            .map_err(|e| format!("Correction de réseaux invalide : {e}"))?;
        if reply.summary.trim().is_empty() || reply.summary.len() > 6000 || reply.repairs.len() > 8
        {
            return Err("Correction hors budget".into());
        }
        if reply.action == "clarify" && reply.repairs.is_empty() {
            return Ok(
                json!({"action":"clarify","commands":[],"circuit":null,"summary":reply.summary})
                    .to_string(),
            );
        }
        if reply.action != "repair" || reply.repairs.is_empty() {
            return Err("Une correction exige au moins une affectation modifiée".into());
        }
        let mut corrected = self.original.clone();
        let mut seen = BTreeSet::new();
        for change in reply.repairs {
            let target = self
                .pins
                .iter()
                .find(|(_, a, p, _)| *a == change.component && *p == change.pin)
                .ok_or("La correction vise une broche qui n’était pas dans le défaut signalé")?;
            if !seen.insert((change.component, change.pin.clone()))
                || !self.choices(target).contains(&change.net)
            {
                return Err("Affectation de correction dupliquée, inconnue ou sans effet".into());
            }
            corrected["circuit"]["components"][target.0]["pinNets"][&change.pin] =
                json!(change.net);
        }
        corrected["summary"] = json!(reply.summary);
        Ok(corrected.to_string())
    }
}
