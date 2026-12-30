use crate::{catalog::*, *};
use std::collections::BTreeSet;

// Give the first explicit ground or DC return a useful simulation reference.
// This only names a newly created net. It never joins separate grounds or
// changes the label of an existing signal, even when adding another GND pin.
fn new_net_name(p: &ProjectSnapshot, a: &PinRef, b: &PinRef) -> String {
    let reference = |pin: &PinRef| {
        p.components
            .iter()
            .find(|c| c.id == pin.component_id)
            .and_then(|c| definition(p, &c.definition_id).ok())
            .is_some_and(|d| {
                d.pins
                    .iter()
                    .any(|pad| pad.id == pin.pin_id && pad.name == "GND")
                    || (matches!(d.kind.as_str(), "source" | "battery" | "bridge")
                        && voltage_port(d, &pin.pin_id) == Some(VoltagePort::Return))
            })
    };
    if !p
        .nets
        .iter()
        .any(|n| matches!(n.name.as_str(), "GND" | "0"))
        && (reference(a) || reference(b))
    {
        "GND".into()
    } else {
        fresh_id("N", p.nets.iter().map(|n| n.name.clone()))
    }
}

pub fn apply_batch(
    project: &ProjectSnapshot,
    batch: &CommandBatch,
    catalog: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    if batch.expected_revision != project.revision {
        return Err("Le projet a changé. Rechargez la version courante avant de réappliquer la modification.".into());
    }
    if batch.commands.is_empty() || batch.commands.len() > 1000 {
        return Err("Une transaction doit contenir entre 1 et 1 000 commandes.".into());
    }
    let mut next = project.clone();
    for cmd in &batch.commands {
        apply(&mut next, cmd, catalog)?;
    }
    if let Some(world) = &mut next.world {
        let ids: BTreeSet<_> = next.components.iter().map(|c| c.id.clone()).collect();
        world.placements.retain(|id, _| ids.contains(id));
        world.water_links.retain(|l| {
            ids.contains(&l.actuator) && l.gate.as_ref().is_none_or(|g| ids.contains(g))
        });
        for a in world.placements.values_mut() {
            if a.target.as_ref().is_some_and(|target| {
                !ids.contains(target)
                    && !world.objects.iter().any(|o| o.id == *target)
                    && !world.water_links.iter().any(|l| l.id == *target)
            }) {
                a.target = None;
            }
        }
    }
    if let Some(recipe) = &mut next.simulation_recipe {
        let ids: BTreeSet<_> = next.components.iter().map(|c| c.id.clone()).collect();
        recipe.physics.retain(|id, _| ids.contains(id));
        if recipe
            .firmware
            .as_ref()
            .is_some_and(|b| !ids.contains(&b.component_id))
        {
            recipe.firmware = None;
        }
        recipe.stimuli.retain(|s| match s {
            SimulationStimulus::Environment { .. } => true,
            SimulationStimulus::MoveObject { object_id, .. } => next
                .world
                .as_ref()
                .is_some_and(|w| w.objects.iter().any(|o| o.id == *object_id)),
            SimulationStimulus::Ambient { .. } | SimulationStimulus::Bench { .. } => true,
            SimulationStimulus::Parameter { component_id, .. }
            | SimulationStimulus::Fault { component_id, .. }
            | SimulationStimulus::Source { component_id, .. } => ids.contains(component_id),
        });
        let nets: BTreeSet<_> = next.nets.iter().map(|n| n.id.clone()).collect();
        recipe.probes.retain(|probe| match probe {
            Probe::Component { component_id, .. } => ids.contains(component_id),
            Probe::Voltage { positive, negative } => {
                nets.contains(positive) && nets.contains(negative)
            }
        });
    }
    crate::assembly::seat_mounted_boards(&mut next, project.assembly.as_ref());
    validate_project(&next)?;
    next.revision = project
        .revision
        .checked_add(1)
        .ok_or("Révision maximale atteinte")?;
    Ok(next)
}

fn component_mut<'a>(
    p: &'a mut ProjectSnapshot,
    id: &str,
) -> DomainResult<&'a mut ComponentInstance> {
    p.components
        .iter_mut()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("Composant absent : {id}"))
}

fn set_footprint_pose(
    p: &mut ProjectSnapshot,
    id: &str,
    position: Point,
    rotation: f64,
) -> DomainResult<()> {
    let c = component_mut(p, id)?;
    let rotation = rotation.rem_euclid(360.);
    if c.position == position && c.rotation == rotation {
        return Ok(());
    }
    crate::pcb::detach(p, |node| node.component_id == id, false);
    let c = component_mut(p, id)?;
    c.position = position;
    c.rotation = rotation;
    Ok(())
}

pub fn fresh_id(prefix: &str, existing: impl Iterator<Item = String>) -> String {
    let ids: BTreeSet<String> = existing.collect();
    for i in 1..=100000 {
        let id = format!("{prefix}{i}");
        if !ids.contains(&id) {
            return id;
        }
    }
    unreachable!("document limits bound IDs")
}

fn apply(
    p: &mut ProjectSnapshot,
    cmd: &ProjectCommand,
    cat: &[ComponentDefinition],
) -> DomainResult<()> {
    match cmd {
        ProjectCommand::SetMachineDemand {
            part_id,
            time,
            demand,
        } => {
            let plant = p
                .assembly
                .as_mut()
                .and_then(|a| a.plant.as_mut())
                .ok_or("Actionneurs absents")?;
            if !plant.axes.iter().any(|a| &a.part_id == part_id) {
                return Err("Axe du montage inconnu".into());
            }
            plant
                .steps
                .retain(|s| &s.part_id != part_id || s.time != *time);
            plant.steps.push(PlantStep {
                part_id: part_id.clone(),
                time: *time,
                demand: *demand,
            });
            plant.steps.sort_by(|a, b| a.time.total_cmp(&b.time));
        }
        ProjectCommand::SetMountProgram {
            instance_id,
            source,
        } => {
            let a = p.assembly.as_mut().ok_or("Montage absent")?;
            let m = a
                .mounts
                .iter_mut()
                .find(|m| &m.id == instance_id)
                .ok_or("Exemplaire inconnu")?;
            let design = if m.design_id == a.active {
                &p.components
            } else {
                &a.designs
                    .iter()
                    .find(|d| d.id == m.design_id)
                    .ok_or("Carte absente")?
                    .components
            };
            if !design.iter().any(|c| c.definition_id == "esp32-devkit") {
                return Err("Exemplaire sans ESP32 programmable".into());
            }
            m.program = Some(FirmwareSource {
                target: "esp32".into(),
                filename: "main.cpp".into(),
                source: source.clone(),
            });
        }
        ProjectCommand::SetAssemblyPose {
            id,
            position,
            rotation,
        } => {
            let a = p.assembly.as_mut().ok_or("Montage absent")?;
            if let Some(m) = a.mounts.iter_mut().find(|m| &m.id == id) {
                m.position = position.clone();
                m.rotation = rotation.clone();
            } else if let Some(m) = a.parts.iter_mut().find(|m| &m.id == id) {
                m.position = position.clone();
                m.rotation = rotation.clone();
            } else {
                return Err("Entité du montage inconnue".into());
            }
        }
        ProjectCommand::SetAssembly { assembly } => {
            if p.assembly
                .as_ref()
                .is_some_and(|a| a.active != assembly.active)
            {
                return Err("Utilisez la commande de changement de modèle actif".into());
            }
            p.assembly = Some(assembly.clone());
            p.schema_version = 4;
        }
        ProjectCommand::EditBoardDesign { id } => crate::assembly::activate(p, id)?,
        ProjectCommand::TranslateSelection {
            ids,
            dx,
            dy,
            schematic,
        } => crate::selection::translate(p, ids, *dx, *dy, *schematic)?,
        ProjectCommand::RotateSelection { ids, schematic } => {
            crate::selection::rotate(p, ids, *schematic)?
        }
        ProjectCommand::DeleteSelection { ids } => crate::selection::delete(p, ids)?,
        ProjectCommand::DuplicateSelection { ids, dx, dy } => {
            crate::selection::duplicate(p, ids, *dx, *dy)?
        }
        ProjectCommand::SetPlacementLock { id, locked } => {
            component_mut(p, id)?.placement_locked = *locked;
        }
        ProjectCommand::InsertComponent { definition_id } => {
            let d = cat
                .iter()
                .chain(&p.definitions)
                .find(|d| d.id == *definition_id)
                .ok_or("Composant absent du catalogue")?;
            let (at, angle) = crate::pcb::insertion(p, d, &BTreeSet::new())?;
            let symbol = crate::symbols::free_position(p, d, at)?;
            apply(
                p,
                &ProjectCommand::AddComponent {
                    definition_id: definition_id.clone(),
                    x: at.x,
                    y: at.y,
                },
                cat,
            )?;
            let inserted = p.components.last_mut().unwrap();
            inserted.rotation = angle;
            p.schematic.get_mut(&inserted.id).unwrap().position = symbol;
        }
        ProjectCommand::AddComponent {
            definition_id,
            x,
            y,
        } => {
            let incoming = cat
                .iter()
                .find(|d| &d.id == definition_id)
                .or_else(|| p.definitions.iter().find(|d| &d.id == definition_id))
                .ok_or("Composant absent du catalogue")?
                .clone();
            let d = insertion_profile(&p.definitions, &incoming)?;
            let prefix = reference_prefix(&d.kind);
            let reference = fresh_id(prefix, p.components.iter().map(|c| c.reference.clone()));
            let id = fresh_id("part-", p.components.iter().map(|c| c.id.clone()));
            p.components.push(ComponentInstance {
                placement_locked: None,
                id: id.clone(),
                definition_id: d.id.clone(),
                reference,
                position: Point { x: *x, y: *y },
                rotation: 0.0,
                values: d
                    .parameters
                    .iter()
                    .map(|v| (v.key.clone(), v.initial))
                    .collect(),
            });
            p.schematic.insert(
                id,
                SymbolPlacement {
                    position: Point { x: *x, y: *y },
                    rotation: 0.,
                },
            );
            if !p.definitions.iter().any(|v| v.id == d.id) {
                p.definitions.push(d);
            }
        }
        ProjectCommand::MoveComponent { id, x, y } => {
            let rotation = component_mut(p, id)?.rotation;
            set_footprint_pose(p, id, Point { x: *x, y: *y }, rotation)?;
        }
        ProjectCommand::SetComponentPose {
            id,
            position,
            rotation,
        } => {
            set_footprint_pose(p, id, *position, *rotation)?;
        }
        ProjectCommand::RotateComponent { id } => {
            let c = component_mut(p, id)?;
            let (position, rotation) = (c.position, c.rotation + 90.);
            set_footprint_pose(p, id, position, rotation)?;
        }
        ProjectCommand::MoveSymbol { id, x, y } => {
            let symbol = p.schematic.get_mut(id).ok_or("Symbole absent")?;
            symbol.position = Point { x: *x, y: *y };
        }
        ProjectCommand::RotateSymbol { id } => {
            let symbol = p.schematic.get_mut(id).ok_or("Symbole absent")?;
            symbol.rotation = (symbol.rotation + 90.) % 360.;
        }
        ProjectCommand::SetParameter { id, key, value } => {
            let c = p
                .components
                .iter()
                .find(|c| &c.id == id)
                .ok_or("Composant absent")?;
            let spec = definition(p, &c.definition_id)?
                .parameters
                .iter()
                .find(|s| &s.key == key)
                .ok_or("Paramètre inconnu")?;
            if !value.is_finite() || *value < spec.min || *value > spec.max {
                return Err(format!(
                    "{} doit être compris entre {} et {} {}",
                    spec.label, spec.min, spec.max, spec.unit
                ));
            }
            component_mut(p, id)?.values.insert(key.clone(), *value);
        }
        ProjectCommand::DeleteComponent { id } => {
            crate::selection::delete(p, std::slice::from_ref(id))?;
        }
        ProjectCommand::ConnectPins { from, to } => {
            if from == to {
                return Err("Sélectionnez deux broches distinctes.".into());
            }
            if pin_position(p, from).is_none() || pin_position(p, to).is_none() {
                return Err("Broche inconnue".into());
            }
            let a = p.nets.iter().position(|n| n.nodes.contains(from));
            let b = p.nets.iter().position(|n| n.nodes.contains(to));
            match (a, b) {
                (Some(a), Some(b)) if a == b => {}
                (Some(a), Some(b)) => {
                    let other = p.nets[b].clone();
                    let target = p.nets[a].id.clone();
                    if ["GND", "0"].contains(&other.name.as_str()) {
                        p.nets[a].name = other.name.clone();
                    }
                    p.nets[a].nodes.extend(other.nodes);
                    p.nets.remove(b);
                    for t in &mut p.traces {
                        if t.net_id == other.id {
                            t.net_id = target.clone();
                        }
                    }
                    for via in &mut p.vias {
                        if via.net_id == other.id {
                            via.net_id = target.clone();
                        }
                    }
                }
                (Some(a), None) => p.nets[a].nodes.push(to.clone()),
                (None, Some(b)) => p.nets[b].nodes.push(from.clone()),
                (None, None) => {
                    let id = fresh_id("net-", p.nets.iter().map(|n| n.id.clone()));
                    p.nets.push(Net {
                        name: new_net_name(p, from, to),
                        id,
                        nodes: vec![from.clone(), to.clone()],
                    });
                }
            }
        }
        ProjectCommand::DisconnectPin { pin } => {
            if !p.nets.iter().any(|n| n.nodes.contains(pin)) {
                return Err("Broche non connectée".into());
            }
            crate::pcb::detach(p, |node| node == pin, true);
            for n in &mut p.nets {
                n.nodes.retain(|node| node != pin);
            }
            p.nets.retain(|n| n.nodes.len() > 1);
        }
        ProjectCommand::RenameNet { id, name } => {
            let n = p
                .nets
                .iter_mut()
                .find(|n| n.id == *id)
                .ok_or("Réseau absent")?;
            n.name = name.trim().into();
        }
        ProjectCommand::RenameProject { name } => p.name = name.trim().into(),
        ProjectCommand::UpgradeModels {
            definition_ids,
            thermal,
        } => crate::upgrades::apply(p, cat, definition_ids, *thermal)?,
        ProjectCommand::SetThermalStack { stack } => {
            stack.validate()?;
            p.board.thermal_stack = Some(stack.clone());
        }
        ProjectCommand::SetBoard { width, height } => {
            p.board.width = *width;
            p.board.height = *height;
        }
        ProjectCommand::SetFirmware { source } => {
            if source.len() > 256_000 {
                return Err("Firmware limité à 256 Ko.".into());
            }
            p.firmware.source = source.clone();
        }
        ProjectCommand::SetWorld { world } => {
            crate::world::validate(p, world)?;
            p.world = Some(world.clone());
            p.schema_version = p.schema_version.max(3);
        }
        ProjectCommand::SetSimulationRecipe { recipe } => {
            crate::simulation::validate_recipe(p, recipe)?;
            p.simulation_recipe = Some(recipe.clone());
            p.schema_version = p.schema_version.max(3);
        }
        ProjectCommand::SetSimulation { settings } => {
            validate_settings(settings)?;
            p.simulation_settings = settings.clone();
        }
        ProjectCommand::AddTrace {
            net_id,
            layer,
            width,
            points,
        } => {
            let id = fresh_id("trace-", p.traces.iter().map(|t| t.id.clone()));
            let mut points = points.clone();
            points.dedup_by(|a, b| crate::checks::distance(*a, *b) < crate::pcb::EPS);
            if points.len() < 2 {
                return Err("Une piste nécessite deux points distincts.".into());
            }
            p.traces.push(Trace {
                id,
                net_id: net_id.clone(),
                layer: layer.clone(),
                width: *width,
                points,
            });
        }
        ProjectCommand::DeleteTrace { id } => {
            p.traces.retain(|t| &t.id != id);
        }
        ProjectCommand::AddVia {
            net_id,
            x,
            y,
            diameter,
            drill,
        } => {
            let id = fresh_id("via-", p.vias.iter().map(|v| v.id.clone()));
            p.vias.push(Via {
                id,
                net_id: net_id.clone(),
                position: Point { x: *x, y: *y },
                diameter: *diameter,
                drill: *drill,
            });
        }
        ProjectCommand::DeleteVia { id } => p.vias.retain(|v| v.id != *id),
        ProjectCommand::AddThermalLink {
            from,
            to,
            resistance,
        } => {
            let id = fresh_id("thermal-", p.thermal_links.iter().map(|l| l.id.clone()));
            p.thermal_links.push(ThermalLink {
                id,
                from: from.clone(),
                to: to.clone(),
                resistance: *resistance,
            });
        }
        ProjectCommand::DeleteThermalLink { id } => p.thermal_links.retain(|l| l.id != *id),
        ProjectCommand::ReplaceRouting { traces, vias } => {
            p.traces = traces.clone();
            p.vias = vias.clone();
        }
        ProjectCommand::ClearRouting {} => {
            p.traces.clear();
            p.vias.clear();
        }
    }
    Ok(())
}

fn bounded(n: f64, min: f64, max: f64) -> bool {
    n.is_finite() && n >= min && n <= max
}
pub fn validate_settings(s: &SimulationSettings) -> DomainResult<()> {
    if !bounded(s.duration, 0.001, 3600.0)
        || !bounded(s.ambient, -40.0, 125.0)
        || !bounded(s.duty, 0.0, 1.0)
        || !bounded(s.frequency, 0.1, 10000.0)
        || s.max_time_step.is_some_and(|dt| !bounded(dt, 1e-9, 0.1))
    {
        return Err("Paramètres de simulation hors limites.".into());
    }
    if !["none", "short", "reverse", "stall"].contains(&s.fault.as_str())
        || !["interactive", "detailed"].contains(&s.mode.as_str())
    {
        return Err("Mode de simulation inconnu.".into());
    }
    Ok(())
}

pub fn validate_project(p: &ProjectSnapshot) -> DomainResult<()> {
    if let Some(s) = &p.board.thermal_stack {
        s.validate()?;
    }
    if let Some(world) = &p.world {
        crate::world::validate(p, world)?;
    }
    crate::assembly::validate(p)?;
    if ![2, 3, 4].contains(&p.schema_version) {
        return Err(format!(
            "Format de projet v{} non pris en charge.",
            p.schema_version
        ));
    }
    if let Some(recipe) = &p.simulation_recipe {
        crate::simulation::validate_recipe(p, recipe)?;
    }
    if p.name.trim().is_empty() || p.name.len() > 160 || p.id.is_empty() || p.id.len() > 80 {
        return Err("Nom ou identifiant de projet invalide.".into());
    }
    if !bounded(p.board.width, 20.0, 1000.0)
        || !bounded(p.board.height, 20.0, 1000.0)
        || !bounded(p.board.thickness, 0.4, 6.0)
        || p.board.layers != 2
        || !bounded(p.board.clearance, 0.1, 5.0)
        || !bounded(p.board.min_trace_width, 0.1, 10.0)
    {
        return Err("Dimensions ou règles de carte invalides.".into());
    }
    if p.components.len() > 2000
        || p.nets.len() > 6000
        || p.traces.len() > 20000
        || p.vias.len() > 10000
        || p.definitions.len() > 2000
        || p.firmware.source.len() > 256_000
    {
        return Err("Projet trop volumineux.".into());
    }
    validate_settings(&p.simulation_settings)?;
    if p.schematic.len() != p.components.len() {
        return Err(
            "Le placement schématique doit contenir exactement un symbole par composant.".into(),
        );
    }
    if p.thermal_links.len() > 2000 {
        return Err("Trop de liaisons thermiques".into());
    }
    let mut links = BTreeSet::new();
    let mut pairs = BTreeSet::new();
    for l in &p.thermal_links {
        let pair = if l.from < l.to {
            (&l.from, &l.to)
        } else {
            (&l.to, &l.from)
        };
        if l.id.is_empty()
            || l.id.len() > 80
            || !links.insert(&l.id)
            || !pairs.insert(pair)
            || l.from == l.to
            || !bounded(l.resistance, 0.01, 1e6)
        {
            return Err("Liaison thermique invalide ou dupliquée".into());
        }
        for id in [&l.from, &l.to] {
            let c = p
                .components
                .iter()
                .find(|c| &c.id == id)
                .ok_or("Composant thermique absent")?;
            if definition(p, &c.definition_id)?.thermal.is_none() {
                return Err("Chaque extrémité thermique nécessite une capacité et une résistance thermique.".into());
            }
        }
    }
    let mut defs = BTreeSet::new();
    for d in &p.definitions {
        if d.id.is_empty()
            || !d
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            || d.color.len() != 7
            || !d.color.starts_with('#')
            || !d.color[1..].chars().all(|c| c.is_ascii_hexdigit())
        {
            return Err("Identifiant ou couleur de composant invalide.".into());
        }
        if !defs.insert(&d.id)
            || d.id.len() > 100
            || d.name.len() > 200
            || d.pins.len() > 256
            || d.parameters.len() > 32
            || !bounded(d.width, 0.1, 500.0)
            || !bounded(d.depth, 0.1, 500.0)
            || !bounded(d.height, 0.01, 300.0)
        {
            return Err("Définition de composant invalide.".into());
        }
        crate::qualification::validate(d)?;
        let mut pins = BTreeSet::new();
        for pin in &d.pins {
            if let Some(g) = &pin.pad {
                if !bounded(g.width, 0.05, 100.)
                    || !bounded(g.height, 0.05, 100.)
                    || !matches!(g.shape.as_str(), "circle" | "rect" | "oval")
                    || g.shape == "circle" && (g.width - g.height).abs() > 1e-6
                    || g.drill
                        .is_some_and(|v| !bounded(v, 0.05, g.width.min(g.height) - 0.02))
                {
                    return Err("Dimensions de pastille ou de perçage invalides".into());
                }
            }
            if !pins.insert(&pin.id)
                || pin.id.is_empty()
                || pin.id.len() > 40
                || !bounded(pin.x, -500.0, 500.0)
                || !bounded(pin.y, -500.0, 500.0)
            {
                return Err("Brochage invalide.".into());
            }
        }
        let mut params = BTreeSet::new();
        for s in &d.parameters {
            if !params.insert(&s.key)
                || !bounded(s.initial, s.min, s.max)
                || !s.min.is_finite()
                || !s.max.is_finite()
            {
                return Err("Paramètre de définition invalide.".into());
            }
        }
        if let Some(t) = &d.thermal {
            if !bounded(t.resistance, 0.001, 1e6)
                || !bounded(t.capacity, 1e-8, 1e6)
                || !bounded(t.max_temperature, -40.0, 2000.0)
            {
                return Err("Modèle thermique invalide.".into());
            }
        }
    }
    let mut ids = BTreeSet::new();
    let mut refs = BTreeSet::new();
    for c in &p.components {
        if !ids.insert(&c.id)
            || !refs.insert(&c.reference)
            || c.id.is_empty()
            || c.reference.is_empty()
            || c.id.len() > 80
            || c.reference.len() > 20
            || !c
                .reference
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return Err("Identifiant ou référence de composant invalide ou dupliqué.".into());
        }
        if !bounded(c.position.x, 0.0, p.board.width)
            || !bounded(c.position.y, 0.0, p.board.height)
            || !(0.0..360.0).contains(&c.rotation)
        {
            return Err(format!("{} : position hors carte.", c.reference));
        }
        let d = definition(p, &c.definition_id)?;
        let symbol = p
            .schematic
            .get(&c.id)
            .ok_or("Placement de symbole manquant")?;
        if !bounded(symbol.position.x, 0., 2000.)
            || !bounded(symbol.position.y, 0., 2000.)
            || !bounded(symbol.rotation, 0., 359.999)
        {
            return Err("Position de symbole invalide".into());
        }
        for (k, v) in &c.values {
            let s = d
                .parameters
                .iter()
                .find(|s| s.key == *k)
                .ok_or_else(|| format!("{} : paramètre inconnu {k}", c.reference))?;
            if !bounded(*v, s.min, s.max) {
                return Err(format!("{} : valeur hors limites pour {k}", c.reference));
            }
        }
        if d.parameters.iter().any(|s| !c.values.contains_key(&s.key)) {
            return Err(format!("{} : paramètres manquants", c.reference));
        }
        if d.kind == "bjt"
            && d.electrical_model != "geometry"
            && ![-1., 1.].contains(&value(c, "polarity", 1.))
        {
            return Err("La polarité BJT doit être +1 ou −1.".into());
        }
        if d.kind == "relay"
            && d.electrical_model != "geometry"
            && value(c, "dropoutVoltage", 1.5) >= value(c, "pickupVoltage", 3.5)
        {
            return Err(
                "Le seuil de relâchement doit être inférieur au seuil d’attraction.".into(),
            );
        }
        if d.electrical_model != "geometry" {
            validate_catalog_device(d, c)?;
        }
    }
    let mut netids = BTreeSet::new();
    let mut netnames = BTreeSet::new();
    let mut usedpins = BTreeSet::new();
    for n in &p.nets {
        if !netids.insert(&n.id)
            || !netnames.insert(if n.name == "0" {
                "GND"
            } else {
                n.name.as_str()
            })
            || n.id.is_empty()
            || n.name.trim().is_empty()
            || n.id.len() > 80
            || n.name.len() > 80
            || n.nodes.len() > 512
            || n.nodes.len() < 2
        {
            return Err("Réseau invalide ou dupliqué.".into());
        }
        for pin in &n.nodes {
            if !usedpins.insert(pin) || pin_position(p, pin).is_none() {
                return Err("Broche absente ou attribuée à plusieurs réseaux.".into());
            }
        }
    }
    let mut traceids = BTreeSet::new();
    for t in &p.traces {
        if !traceids.insert(&t.id)
            || t.id.is_empty()
            || !netids.contains(&t.net_id)
            || !["F.Cu", "B.Cu"].contains(&t.layer.as_str())
            || !bounded(t.width, p.board.min_trace_width, 20.0)
            || t.points.len() < 2
            || t.points.len() > 1000
            || t.points
                .iter()
                .any(|v| !bounded(v.x, 0.0, p.board.width) || !bounded(v.y, 0.0, p.board.height))
        {
            return Err("Piste invalide.".into());
        }
    }
    let mut viaids = BTreeSet::new();
    for v in &p.vias {
        if v.id.is_empty()
            || v.id.len() > 80
            || !viaids.insert(&v.id)
            || !netids.contains(&v.net_id)
            || !bounded(v.diameter, 0.4, 6.)
            || !bounded(v.drill, 0.2, v.diameter - 0.2)
            || !bounded(v.position.x, 0., p.board.width)
            || !bounded(v.position.y, 0., p.board.height)
        {
            return Err("Via invalide : réseau, position ou anneau de cuivre.".into());
        }
    }
    if p.firmware.target != "esp32" || p.firmware.filename != "main.cpp" {
        return Err("Cible de firmware non prise en charge.".into());
    }
    Ok(())
}

fn validate_catalog_device(d: &ComponentDefinition, c: &ComponentInstance) -> DomainResult<()> {
    let get = |key: &str, default| value(c, key, default);
    if d.kind == "rs485"
        && c.values.contains_key("receiverRising")
        && get("receiverRising", -0.07) <= get("receiverFalling", -0.15)
    {
        return Err("Le seuil montant doit dépasser le seuil descendant.".into());
    }
    if d.kind == "battery"
        && (!(get("emptyVoltage", 0.9) > 0.
            && get("emptyVoltage", 0.9) <= get("nominalVoltage", 1.5)
            && get("nominalVoltage", 1.5) <= get("fullVoltage", 1.6)
            && (get("emptyVoltage", 0.9)..=get("fullVoltage", 1.6))
                .contains(&get("midpointVoltage", get("nominalVoltage", 1.5))))
            || get("capacity", 9000.) <= 0.
            || get("internalResistance", 0.2) <= 0.
            || !bounded(get("stateOfCharge", 1.), 0., 1.)
            || ![0., 1.].contains(&get("rechargeable", 0.)))
    {
        return Err("Pile/batterie : vérifier 0 < tension vide ≤ nominale ≤ pleine, capacité et résistance positives, état de charge 0–1 et recharge 0/1.".into());
    }
    if d.kind == "photoresistor"
        && (get("resistance", 10000.) <= 0.
            || get("darkResistance", 1e6) <= 0.
            || get("illuminance", 10.) < 0.
            || get("gamma", 0.7) <= 0.)
    {
        return Err("Photorésistance : paramètres de lumière ou de résistance invalides.".into());
    }
    if d.kind == "zener"
        && (get("breakdownVoltage", 5.1) <= 0.
            || get("forwardVoltage", 0.7) <= 0.
            || get("dynamicResistance", 5.) <= 0.)
    {
        return Err("Zener : seuils et résistance dynamique strictement positifs requis.".into());
    }
    if d.kind == "potentiometer"
        && (get("resistance", 10000.) <= 0.
            || get("contactResistance", 0.05) <= 0.
            || !bounded(get("position", 0.5), 0., 1.))
    {
        return Err(
            "Potentiomètre : résistance positive et position entre 0 et 1 requises.".into(),
        );
    }
    if d.kind.starts_with("switch") {
        let valid_binary = |key: &str| [0., 1.].contains(&get(key, 0.));
        let valid_position = |maximum| {
            let p = get("position", 0.);
            bounded(p, 0., maximum) && p.fract() == 0.
        };
        let valid = match d.kind.as_str() {
            "switch_spdt" | "switch_dpdt" => valid_position(2.),
            "switch_rotary3" => valid_position(3.) && get("position", 0.) >= 1.,
            "switch_rotary6" => valid_position(6.) && get("position", 0.) >= 1.,
            "switch_dip2" | "switch_dip4" | "switch_dip8" => {
                let count = match d.kind.as_str() {
                    "switch_dip2" => 2,
                    "switch_dip4" => 4,
                    _ => 8,
                };
                (1..=count).all(|i| valid_binary(&format!("closed{i}")))
            }
            "switch_dpst" | "switch_tactile" => valid_binary("closed"),
            // Preserve the threshold behavior of frozen legacy SPST definitions.
            "switch" if c.values.contains_key("contactResistance") => valid_binary("closed"),
            _ => true,
        };
        if !valid
            || get("contactResistance", 0.001) <= 0.
            || get("offResistance", 1e12) < get("contactResistance", 0.001)
        {
            return Err("Interrupteur : position discrète, résistance de contact positive et résistance ouverte supérieure requises.".into());
        }
    }
    Ok(())
}
