//! A compact model-authored netlist becomes an ordinary, reviewed domain transaction.
use gen_domain::{commands::apply_batch, *};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) fn pin_key(profile: &ComponentDefinition, pin: &PinDefinition) -> String {
    if profile.pins.len() > 2 {
        format!("{} [{}]", pin.name, pin.id)
    } else {
        pin.id.clone()
    }
}
pub(crate) fn required_pins(profile: &ComponentDefinition) -> Vec<&PinDefinition> {
    if let Some(ports) = gen_domain::devices::pins(&profile.kind) {
        let optional = gen_domain::devices::optional_pins(&profile.kind);
        return profile
            .pins
            .iter()
            .filter(|p| ports.contains(&p.id.as_str()) && !optional.contains(&p.id.as_str()))
            .collect();
    }
    if profile.kind == "mosfet"
        || (profile.pins.len() == 2
            && [
                "source",
                "source_ac",
                "current_source",
                "resistor",
                "thermistor",
                "photoresistor",
                "capacitor",
                "inductor",
                "led",
                "diode",
                "zener",
                "fuse",
                "motor",
            ]
            .contains(&profile.kind.as_str()))
    {
        return profile.pins.iter().collect();
    }
    vec![]
}
pub(crate) fn resolve_pin(project: &ProjectSnapshot, pin: &PinRef) -> DomainResult<PinRef> {
    let component = project
        .components
        .iter()
        .find(|c| c.id == pin.component_id)
        .ok_or("Composant de broche introuvable")?;
    let profile = project
        .definitions
        .iter()
        .find(|d| d.id == component.definition_id)
        .ok_or("Profil de broche introuvable")?;
    let physical = profile
        .pins
        .iter()
        .find(|p| p.id == pin.pin_id || pin_key(profile, p) == pin.pin_id)
        .ok_or_else(|| {
            format!(
                "Broche {} inconnue dans {} : utilisez la clé fournie dans le profil",
                pin.pin_id, profile.id
            )
        })?;
    Ok(PinRef {
        component_id: pin.component_id.clone(),
        pin_id: physical.id.clone(),
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CircuitPlan {
    pub name: String,
    pub width: f64,
    pub height: f64,
    pub parts: Vec<CircuitPart>,
    pub nets: Vec<CircuitNet>,
    pub firmware: Option<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CircuitPart {
    pub alias: String,
    pub definition_id: String,
    pub values: BTreeMap<String, f64>,
    pub resistance_for_current: Option<crate::assistant_calculations::ResistanceForCurrent>,
    pub pin_nets: Option<BTreeMap<String, String>>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub rotation: Option<u32>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CircuitNet {
    pub name: String,
    pub nodes: Vec<PinRef>,
}
pub(crate) struct PinAssignment {
    pub component: String,
    pub pin: String,
    pub net: String,
}
/// A requested decoupler is unambiguous for one MCU and one capacitor.
pub(crate) fn decoupling_faults(
    plan: &CircuitPlan,
    catalog: &[ComponentDefinition],
) -> Vec<PinAssignment> {
    let family = |kind: &str| {
        plan.parts
            .iter()
            .filter(|p| {
                catalog
                    .iter()
                    .any(|d| d.id == p.definition_id && d.kind == kind)
            })
            .collect::<Vec<_>>()
    };
    let mcus = family("mcu");
    let caps = family("capacitor");
    if mcus.len() != 1 || caps.len() != 1 {
        return vec![];
    }
    let mcu = mcus[0];
    let cap = caps[0];
    let md = catalog.iter().find(|d| d.id == mcu.definition_id).unwrap();
    let cd = catalog.iter().find(|d| d.id == cap.definition_id).unwrap();
    if cd.pins.len() != 2 {
        return vec![];
    }
    let net = |alias: &str, d: &ComponentDefinition, pin: &PinDefinition| {
        plan.nets
            .iter()
            .find(|n| {
                n.nodes.iter().any(|r| {
                    r.component_id == alias && (r.pin_id == pin.id || r.pin_id == pin_key(d, pin))
                })
            })
            .map(|n| n.name.as_str())
    };
    let Some(power) = md
        .pins
        .iter()
        .find(|p| p.name == "3V3")
        .and_then(|p| net(&mcu.alias, md, p))
    else {
        return vec![];
    };
    let Some(ground) = md
        .pins
        .iter()
        .filter(|p| p.name == "GND")
        .find_map(|p| net(&mcu.alias, md, p))
    else {
        return vec![];
    };
    if power == ground {
        return vec![];
    }
    let a = net(&cap.alias, cd, &cd.pins[0]);
    let b = net(&cap.alias, cd, &cd.pins[1]);
    if (a == Some(power) && b == Some(ground)) || (a == Some(ground) && b == Some(power)) {
        return vec![];
    }
    let desired = if a == Some(ground) || b == Some(power) {
        [ground, power]
    } else {
        [power, ground]
    };
    cd.pins
        .iter()
        .zip(desired)
        .filter(|(p, target)| net(&cap.alias, cd, p) != Some(*target))
        .map(|(p, target)| PinAssignment {
            component: cap.alias.clone(),
            pin: pin_key(cd, p),
            net: target.into(),
        })
        .collect()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrderedCircuit {
    pub board: CircuitBoard,
    pub components: Vec<CircuitPart>,
    pub connections: Option<Vec<CircuitNet>>,
    pub firmware: Option<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CircuitBoard {
    pub name: String,
    pub width: f64,
    pub height: f64,
}
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum DraftCircuit {
    Ordered(OrderedCircuit),
    Legacy(CircuitPlan),
}
impl DraftCircuit {
    pub fn into_plan(self) -> DomainResult<CircuitPlan> {
        Ok(match self {
            Self::Ordered(c) => {
                let nets = if let Some(nets) = c.connections {
                    if c.components.iter().any(|p| p.pin_nets.is_some()) {
                        return Err(
                            "Utilisez pinNets uniquement, sans mélanger deux formats de connexion"
                                .into(),
                        );
                    }
                    nets
                } else {
                    let mut groups: BTreeMap<String, Vec<PinRef>> = BTreeMap::new();
                    for part in &c.components {
                        let pins = part.pin_nets.as_ref().ok_or("Chaque composant doit fournir pinNets, éventuellement vide pour une implantation seule")?;
                        for (pin, net) in pins {
                            groups.entry(net.clone()).or_default().push(PinRef {
                                component_id: part.alias.clone(),
                                pin_id: pin.clone(),
                            });
                        }
                    }
                    groups
                        .into_iter()
                        .map(|(name, nodes)| CircuitNet { name, nodes })
                        .collect()
                };
                CircuitPlan {
                    name: c.board.name,
                    width: c.board.width,
                    height: c.board.height,
                    parts: c.components,
                    nets,
                    firmware: c.firmware,
                }
            }
            Self::Legacy(p) => p,
        })
    }
}

pub fn schema() -> Value {
    let pins = json!({"type":"object","maxProperties":64,"additionalProperties":{"type":"string","minLength":1,"maxLength":80}});
    let part = json!({"type":"object","additionalProperties":false,"properties":{"alias":{"type":"string","pattern":"^\\$[A-Za-z][A-Za-z0-9_]{0,31}$"},"definitionId":{"type":"string"},"pinNets":pins,"values":{"type":"object","additionalProperties":{"type":"number"}},"resistanceForCurrent":crate::assistant_calculations::ResistanceForCurrent::schema()},"required":["alias","definitionId","pinNets","values"]});
    let board = json!({"type":"object","additionalProperties":false,"properties":{"name":{"type":"string","minLength":1,"maxLength":120},"width":{"type":"number","minimum":20,"maximum":1000},"height":{"type":"number","minimum":20,"maximum":1000}},"required":["name","width","height"]});
    json!({"type":"object","additionalProperties":false,"properties":{"board":board,"components":{"type":"array","minItems":1,"maxItems":48,"items":part},"firmware":{"anyOf":[{"type":"string","maxLength":16000},{"type":"null"}]}},"required":["board","components","firmware"]})
}

fn valid_alias(alias: &str) -> bool {
    alias.strip_prefix('$').is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 32
            && s.as_bytes()[0].is_ascii_alphabetic()
            && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

// Join ground returns only when the brief explicitly requests a common ground.
fn normalize_reference(plan: &mut CircuitPlan, catalog: &[ComponentDefinition], common: bool) {
    if plan
        .nets
        .iter()
        .any(|n| ["GND", "0"].contains(&n.name.as_str()))
        && !common
    {
        return;
    }
    let mut ground = BTreeSet::new();
    let mut source_returns = BTreeSet::new();
    for (index, net) in plan.nets.iter().enumerate() {
        let name = net.name.to_uppercase();
        if ["GND", "GROUND", "0"].contains(&name.as_str())
            || name.starts_with("GND_")
            || name.starts_with("GND-")
        {
            ground.insert(index);
        }
        for node in &net.nodes {
            let Some(part) = plan.parts.iter().find(|p| p.alias == node.component_id) else {
                continue;
            };
            let Some(profile) = catalog.iter().find(|d| d.id == part.definition_id) else {
                continue;
            };
            let Some(pin) = profile
                .pins
                .iter()
                .find(|p| p.id == node.pin_id || pin_key(profile, p) == node.pin_id)
            else {
                continue;
            };
            if pin.name == "GND"
                || (profile.kind == "bridge" && ["−", "-"].contains(&pin.name.as_str()))
            {
                ground.insert(index);
            }
            if profile.kind == "source" && pin.role == "negative" {
                source_returns.insert(index);
            }
        }
    }
    if common && ground.len() > 1 {
        let nodes = plan
            .nets
            .iter()
            .enumerate()
            .filter(|(i, _)| ground.contains(i))
            .flat_map(|(_, n)| n.nodes.clone())
            .collect();
        plan.nets = std::mem::take(&mut plan.nets)
            .into_iter()
            .enumerate()
            .filter_map(|(i, n)| (!ground.contains(&i)).then_some(n))
            .collect();
        plan.nets.push(CircuitNet {
            name: "GND".into(),
            nodes,
        });
        return;
    }
    let candidates = if ground.is_empty() {
        source_returns
    } else {
        ground
    };
    if candidates.len() == 1 {
        plan.nets[*candidates.first().unwrap()].name = "GND".into();
    }
}
pub fn add_position(
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
    id: &str,
    removed: &BTreeSet<String>,
) -> DomainResult<(Point, f64)> {
    let d = catalog
        .iter()
        .chain(&p.definitions)
        .find(|d| d.id == id)
        .ok_or("Profil absent pour l’implantation")?;
    pcb::insertion(p, d, removed)
}
fn place(
    plan: &CircuitPlan,
    catalog: &[ComponentDefinition],
) -> DomainResult<BTreeMap<String, Point>> {
    let mut order = Vec::new();
    for part in &plan.parts {
        let d = catalog
            .iter()
            .find(|d| d.id == part.definition_id)
            .ok_or_else(|| format!("Profil absent : {}", part.definition_id))?;
        let rotation = part.rotation.unwrap_or(0);
        if ![0, 90, 180, 270].contains(&rotation) {
            return Err("Rotation attendue : 0, 90, 180 ou 270°".into());
        }
        let bounds = pcb::footprint(d, rotation as f64);
        if part.x.is_some() != part.y.is_some() {
            return Err("Fournissez X et Y ensemble, ou laissez Rust placer la pièce".into());
        }
        order.push((
            part,
            (bounds.max.x - bounds.min.x) * (bounds.max.y - bounds.min.y),
            bounds,
        ));
    }
    // Explicit placements first, then the largest footprints; all choices are deterministic.
    order.sort_by(|a, b| {
        b.0.x
            .is_some()
            .cmp(&a.0.x.is_some())
            .then_with(|| b.1.total_cmp(&a.1))
            .then_with(|| a.0.alias.cmp(&b.0.alias))
    });
    let board = document::empty("layout".into(), String::new(), plan.width, plan.height).board;
    let holes = catalog::mounting_holes(&board);
    let mut occupied = vec![];
    let mut positions = BTreeMap::new();
    for (part, _, bounds) in order {
        let at = if let (Some(x), Some(y)) = (part.x, part.y) {
            Point { x, y }
        } else {
            let origin = Point {
                x: 3. - bounds.min.x,
                y: 3. - bounds.min.y,
            };
            pcb::find_space(&board,&[bounds],&occupied,origin,2.,|at|bounds.at(at).inside(&board,3.))
                .ok_or_else(||format!("La carte {} × {} mm ne peut pas accueillir {} avec les marges. Augmentez ses dimensions.",plan.width,plan.height,part.alias))?
        };
        let area = bounds.at(at);
        if !area.inside(&board, 3.)
            || !area.clear_of_holes(&holes, board.clearance)
            || occupied.iter().any(|b| area.overlaps(*b, 2.))
        {
            return Err(format!(
                "Implantation hors carte ou chevauchement pour {}",
                part.alias
            ));
        }
        occupied.push(area);
        positions.insert(part.alias.clone(), at);
    }
    Ok(positions)
}
fn replay(
    p: &ProjectSnapshot,
    commands: &[ProjectCommand],
    catalog: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    if commands.len() > MAX_ASSISTANT_COMMANDS {
        return Err("Plan limité à 512 commandes compilées".into());
    }
    apply_batch(
        p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: commands.to_vec(),
        },
        catalog,
    )
}

pub fn compile(
    mut plan: CircuitPlan,
    p: &ProjectSnapshot,
    catalog: &[ComponentDefinition],
    summary: String,
    common: bool,
    decouple: bool,
) -> DomainResult<AssistantAnswer> {
    for part in &mut plan.parts {
        if let Some(target) = &part.resistance_for_current {
            if !catalog
                .iter()
                .any(|d| d.id == part.definition_id && d.kind == "resistor")
            {
                return Err("resistanceForCurrent est réservé aux résistances".into());
            }
            if part.values.contains_key("resistance") {
                return Err(
                    "Choisissez resistanceForCurrent OU values.resistance, pas les deux".into(),
                );
            }
            part.values
                .insert("resistance".into(), target.resistance()?);
        }
        if let Some(profile) = catalog.iter().find(|d| d.id == part.definition_id) {
            for key in crate::assistant_calculations::operating_parameters(&profile.kind) {
                if !part.values.contains_key(*key) {
                    return Err(format!(
                        "{} : indiquez explicitement values.{key}. Une valeur calculée ne doit pas être laissée au défaut du profil ; pour une résistance calculée utilisez resistanceForCurrent",
                        part.alias
                    ));
                }
            }
        }
    }
    if plan.parts.is_empty()
        || plan.parts.len() > 48
        || plan.nets.len() > 96
        || plan.nets.iter().map(|n| n.nodes.len()).sum::<usize>() > 384
        || plan.parts.iter().map(|c| c.values.len()).sum::<usize>() > 256
    {
        return Err(
            "Plan trop grand : au plus 48 pièces, 96 réseaux, 384 broches et 256 paramètres".into(),
        );
    }
    if !plan.width.is_finite()
        || !plan.height.is_finite()
        || !(20.0..=1000.).contains(&plan.width)
        || !(20.0..=1000.).contains(&plan.height)
        || plan.name.trim().is_empty()
        || plan.name.len() > 120
    {
        return Err("Nom ou dimensions de carte invalides".into());
    }
    let mut aliases = BTreeMap::new();
    let mut seen = BTreeSet::new();
    for part in &plan.parts {
        if !valid_alias(&part.alias) || !seen.insert(part.alias.clone()) {
            return Err("Alias de plan invalide ou dupliqué".into());
        }
    }
    normalize_reference(&mut plan, catalog, common);
    if decouple {
        let faults = decoupling_faults(&plan, catalog);
        if !faults.is_empty() {
            return Err(format!(
                "DECOUPLING: Le condensateur de découplage demandé doit relier l’alimentation du MCU à sa masse, pas un signal. Corrigez {}",
                faults
                    .iter()
                    .map(|p| format!("{}.{} → {}", p.component, p.pin, p.net))
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
    }
    let positions = place(&plan, catalog)?;
    let mut commands = vec![];
    if !p.components.is_empty() {
        commands.push(ProjectCommand::DeleteSelection {
            ids: p.components.iter().map(|c| c.id.clone()).collect(),
        });
    }
    commands.push(ProjectCommand::RenameProject {
        name: plan.name.trim().into(),
    });
    commands.push(ProjectCommand::SetBoard {
        width: plan.width,
        height: plan.height,
    });
    commands.push(ProjectCommand::SetSimulation {
        settings: SimulationSettings::default(),
    });
    if p.world.is_some() {
        commands.push(ProjectCommand::SetWorld {
            world: WorldScene::default(),
        });
    }
    let firmware = plan
        .firmware
        .unwrap_or_else(|| "#include <Arduino.h>\nvoid setup() {}\nvoid loop() {}\n".into());
    if firmware.len() > 16000 {
        return Err("Le programme proposé dépasse 16 Ko".into());
    }
    commands.push(ProjectCommand::SetFirmware { source: firmware });
    let mut working = replay(p, &commands, catalog)?;
    for part in &plan.parts {
        let pos = positions[&part.alias];
        commands.push(ProjectCommand::AddComponent {
            definition_id: part.definition_id.clone(),
            x: pos.x,
            y: pos.y,
        });
        let next = replay(p, &commands, catalog)?;
        let id = next
            .components
            .iter()
            .find(|c| !working.components.iter().any(|before| before.id == c.id))
            .ok_or("Ajout de composant absent")?
            .id
            .clone();
        aliases.insert(part.alias.clone(), id.clone());
        for _ in 0..part.rotation.unwrap_or(0) / 90 {
            commands.push(ProjectCommand::RotateComponent { id: id.clone() });
        }
        for (key, value) in &part.values {
            commands.push(ProjectCommand::SetParameter {
                id: id.clone(),
                key: key.clone(),
                value: *value,
            });
        }
        working = next;
    }
    let mut used_pins = BTreeSet::new();
    let mut names = BTreeSet::new();
    for net in &plan.nets {
        if net.name.trim().is_empty() || net.name.len() > 80 {
            return Err("Un réseau exige un nom de 1 à 80 caractères".into());
        }
        if net.nodes.len() < 2
            || net
                .nodes
                .iter()
                .map(|n| n.component_id.as_str())
                .collect::<BTreeSet<_>>()
                .len()
                < 2
        {
            return Err(format!(
                "NET_INCOMPLETE: Réseau {} incomplet, affecté seulement à {}. Corrigez ces pinNets pour partager le réseau correspondant à leur fonction avec une autre pièce. Une alimentation positive ne doit pas être reliée à GND. Corrigez le JSON, pas seulement summary",
                net.name,
                net.nodes
                    .iter()
                    .map(|p| format!("{}.{}", p.component_id, p.pin_id))
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
        if !names.insert(net.name.trim().to_string()) {
            return Err(format!(
                "Réseau {} dupliqué : chaque nom désigne un seul réseau. Chaque broche doit apparaître une seule fois dans connections ; retirez les connexions redondantes sans fusionner les autres réseaux",
                net.name
            ));
        }
        let mut nodes = vec![];
        for pin in &net.nodes {
            let id = aliases
                .get(&pin.component_id)
                .ok_or_else(|| format!("Alias de réseau inconnu : {}", pin.component_id))?;
            let resolved = resolve_pin(
                &working,
                &PinRef {
                    component_id: id.clone(),
                    pin_id: pin.pin_id.clone(),
                },
            )?;
            if !used_pins.insert((id.clone(), resolved.pin_id.clone())) {
                return Err(format!(
                    "Broche {}.{} présente dans plusieurs réseaux",
                    pin.component_id, pin.pin_id
                ));
            }
            nodes.push(resolved);
        }
        for pin in nodes.iter().skip(1) {
            commands.push(ProjectCommand::ConnectPins {
                from: nodes[0].clone(),
                to: pin.clone(),
            });
        }
        working = replay(p, &commands, catalog)?;
        let id = working
            .nets
            .iter()
            .find(|n| n.nodes.contains(&nodes[0]))
            .ok_or("Réseau compilé absent")?
            .id
            .clone();
        commands.push(ProjectCommand::RenameNet {
            id,
            name: net.name.trim().into(),
        });
    }
    if !plan.nets.is_empty() && !names.contains("GND") && !names.contains("0") {
        return Err(
            "Le plan doit identifier son retour de référence par un réseau GND ou 0".into(),
        );
    }
    working = replay(p, &commands, catalog)?;
    commands.push(ProjectCommand::SetSimulationRecipe {
        recipe: gen_domain::physics::recipe(&working),
    });
    let candidate = replay(p, &commands, catalog)?;
    let errors: Vec<_> = gen_domain::checks::check(&candidate)
        .into_iter()
        .filter(|d| d.severity == "error")
        .map(|d| d.title)
        .take(4)
        .collect();
    if !errors.is_empty() {
        return Err(format!(
            "Contrôles de la nouvelle carte : {}",
            errors.join(" ; ")
        ));
    }
    for part in &candidate.components {
        let d = candidate
            .definitions
            .iter()
            .find(|d| d.id == part.definition_id)
            .unwrap();
        for pin in required_pins(d) {
            if !candidate.nets.iter().any(|n| {
                n.nodes
                    .iter()
                    .any(|r| r.component_id == part.id && r.pin_id == pin.id)
            }) {
                return Err(format!(
                    "{} : la borne fonctionnelle {} doit être reliée au circuit ; les bornes optionnelles du modèle peuvent rester libres",
                    part.reference,
                    pin_key(d, pin)
                ));
            }
        }
        if d.kind == "mcu" {
            let network = |pin: &PinDefinition| {
                candidate.nets.iter().find(|n| {
                    n.nodes
                        .iter()
                        .any(|r| r.component_id == part.id && r.pin_id == pin.id)
                })
            };
            let ground = d.pins.iter().filter(|p| p.name == "GND").find_map(network);
            let power = d.pins.iter().find(|p| p.name == "3V3").and_then(network);
            if ground.is_none()
                || power.is_none()
                || ground.zip(power).is_some_and(|(g, v)| g.id == v.id)
            {
                return Err(format!(
                    "{} : connectez 3V3 et une vraie broche GND à deux réseaux distincts. Clés du profil : {}. EN est une entrée de reset, pas une masse",
                    part.reference,
                    d.pins
                        .iter()
                        .filter(|p| ["3V3", "GND"].contains(&p.name.as_str()))
                        .map(|p| pin_key(d, p))
                        .collect::<Vec<_>>()
                        .join(", ")
                ));
            }
        }
        if d.pins.len() == 2
            && [
                "source",
                "source_ac",
                "resistor",
                "led",
                "capacitor",
                "diode",
                "fuse",
                "motor",
            ]
            .contains(&d.kind.as_str())
        {
            let nets: Vec<_> = d
                .pins
                .iter()
                .map(|pin| {
                    candidate.nets.iter().find(|n| {
                        n.nodes
                            .iter()
                            .any(|r| r.component_id == part.id && r.pin_id == pin.id)
                    })
                })
                .collect();
            if nets.iter().any(|n| n.is_none()) {
                return Err(format!(
                    "Les deux bornes de {} doivent être connectées au circuit",
                    part.reference
                ));
            }
            if nets[0].unwrap().id == nets[1].unwrap().id {
                return Err(format!(
                    "Les deux bornes de {} sont court-circuitées dans le même réseau",
                    part.reference
                ));
            }
        }
    }
    if let Some(error) = crate::assistant_validation::direct_led_faults(&candidate)
        .iter()
        .next()
    {
        return Err(error.clone());
    }
    Ok(AssistantAnswer { summary, commands })
}
