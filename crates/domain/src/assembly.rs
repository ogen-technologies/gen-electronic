//! Local PCB coordinates and instance-space terminals remain distinct in an assembly.
use crate::*;
use std::collections::BTreeSet;

impl BoardDesign {
    pub fn capture(p: &ProjectSnapshot, id: String, name: String) -> Self {
        Self {
            id,
            name,
            board: p.board.clone(),
            components: p.components.clone(),
            definitions: p.definitions.clone(),
            nets: p.nets.clone(),
            traces: p.traces.clone(),
            vias: p.vias.clone(),
            schematic: p.schematic.clone(),
            thermal_links: p.thermal_links.clone(),
            firmware: p.firmware.clone(),
            simulation_settings: p.simulation_settings.clone(),
            simulation_recipe: p.simulation_recipe.clone(),
            world: p.world.clone(),
        }
    }
    pub fn snapshot(&self, revision: u32) -> ProjectSnapshot {
        ProjectSnapshot {
            assembly: None,
            schema_version: 3,
            revision,
            id: self.id.clone(),
            name: self.name.clone(),
            board: self.board.clone(),
            components: self.components.clone(),
            definitions: self.definitions.clone(),
            nets: self.nets.clone(),
            traces: self.traces.clone(),
            vias: self.vias.clone(),
            schematic: self.schematic.clone(),
            thermal_links: self.thermal_links.clone(),
            firmware: self.firmware.clone(),
            simulation_settings: self.simulation_settings.clone(),
            simulation_recipe: self.simulation_recipe.clone(),
            world: self.world.clone(),
        }
    }
}
pub fn designs(p: &ProjectSnapshot) -> Vec<BoardDesign> {
    match &p.assembly {
        Some(a) => std::iter::once(BoardDesign::capture(
            p,
            a.active.clone(),
            a.active_name.clone(),
        ))
        .chain(a.designs.iter().cloned())
        .collect(),
        None => vec![BoardDesign::capture(p, "main".into(), p.name.clone())],
    }
}
pub fn activate(p: &mut ProjectSnapshot, id: &str) -> DomainResult<()> {
    let mut a = p.assembly.take().ok_or("Montage absent")?;
    let index = a
        .designs
        .iter()
        .position(|d| d.id == id)
        .ok_or("Modèle de carte absent")?;
    let previous = BoardDesign::capture(p, a.active.clone(), a.active_name.clone());
    let chosen = std::mem::replace(&mut a.designs[index], previous);
    let mut next = chosen.snapshot(p.revision);
    a.active = chosen.id;
    a.active_name = chosen.name;
    next.id = p.id.clone();
    next.name = p.name.clone();
    next.schema_version = 4;
    next.assembly = Some(a);
    *p = next;
    Ok(())
}

fn contains_xy(f: &SketchFeature, p: Vector3) -> bool {
    if f.radius > 0. {
        return (p.x - f.center.x).hypot(p.y - f.center.y) <= f.radius;
    }
    let mut inside = false;
    for (a, b) in f.profile.iter().zip(f.profile.iter().cycle().skip(1)) {
        if (a.y > p.y) != (b.y > p.y) && p.x < a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y) {
            inside = !inside;
        }
    }
    inside
}

/// Upper mounting face of a single extrusion, in its own coordinates.
fn mounting_face(part: &AssemblyPart, p: Vector3) -> Option<f64> {
    let (base, cuts) = part.features.split_first()?;
    let top = base.base + base.depth;
    if part.step_source.is_some()
        || base.operation != "add"
        || !p.z.is_finite()
        || p.z < top
        || !contains_xy(base, p)
        || cuts.iter().any(|f| {
            f.operation != "cut" || (f.base < top && f.base + f.depth >= top && contains_xy(f, p))
        })
    {
        return None;
    }
    Some(top)
}

// The PCB origin is the centre of its top face. Project its eight substrate
// corners onto the support normal using the local ZYX rotation.
fn depth_below_origin(board: &Board, rotation: Vector3) -> f64 {
    let (sx, cx) = rotation.x.to_radians().sin_cos();
    let (sy, cy) = rotation.y.to_radians().sin_cos();
    board.width / 2. * sy.abs()
        + board.height / 2. * (cy * sx).abs()
        + board.thickness * (cx * cy).max(0.)
}

pub(crate) fn seat_mounted_boards(p: &mut ProjectSnapshot, previous: Option<&MachineAssembly>) {
    let Some(a) = &mut p.assembly else { return };
    for m in &mut a.mounts {
        let Some(parent) = m
            .parent_id
            .as_ref()
            .and_then(|id| a.parts.iter().find(|s| &s.id == id))
        else {
            continue;
        };
        let Some(face) = mounting_face(parent, m.position) else {
            continue;
        };
        let board = if m.design_id == a.active {
            &p.board
        } else if let Some(d) = a.designs.iter().find(|d| d.id == m.design_id) {
            &d.board
        } else {
            continue;
        };
        let depth = depth_below_origin(board, m.rotation);
        if let Some(old) = previous.and_then(|prev| {
            prev.mounts.iter().find(|old| {
                old.id == m.id
                    && old.parent_id == m.parent_id
                    && old.design_id == m.design_id
                    && old.position == m.position
                    && old.rotation != m.rotation
            })
        }) {
            // Inspector and native pose commands can specify only a new angle.
            m.position.z += depth - depth_below_origin(board, old.rotation);
        }
        m.position.z = m.position.z.max(face + depth);
    }
}

fn key(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn name(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)
}
fn vector(v: Vector3, max: f64) -> bool {
    [v.x, v.y, v.z]
        .iter()
        .all(|n| n.is_finite() && n.abs() <= max)
}
pub fn validate(p: &ProjectSnapshot) -> DomainResult<()> {
    let Some(a) = &p.assembly else { return Ok(()) };
    if a.qualification.as_ref().is_some_and(|q| {
        q.len() > 128
            || q.iter().any(|(key, e)| {
                key.is_empty()
                    || key.len() > 200
                    || !crate::qualification::valid_source(e)
                    || !e.parameters.is_empty()
            })
    }) {
        return Err("Justificatif du signal de montage invalide".into());
    }
    if p.schema_version != 4
        || !key(&a.active)
        || !name(&a.active_name)
        || a.parts.len() > 256
        || a.designs.len() > 63
        || a.mounts.is_empty()
        || a.mounts.len() > 256
        || a.wires.len() > 2048
    {
        return Err("Format ou taille du montage invalide".into());
    }
    let mut ids = BTreeSet::from([a.active.as_str()]);
    for d in &a.designs {
        if !key(&d.id) || !ids.insert(&d.id) || !name(&d.name) {
            return Err("Modèle de carte invalide ou dupliqué".into());
        }
        crate::commands::validate_project(&d.snapshot(0))?;
    }
    let mut mounts = BTreeSet::new();
    for m in &a.mounts {
        if m.program.as_ref().is_some_and(|f| {
            f.target != "esp32" && f.target != "esp32:esp32:esp32"
                || f.source.len() > 256000
                || f.filename.len() > 160
        }) {
            return Err("Programme de carte invalide".into());
        }
        if !key(&m.id)
            || !name(&m.name)
            || !mounts.insert(&m.id)
            || !ids.contains(m.design_id.as_str())
            || !vector(m.position, 1e6)
            || !vector(m.rotation, 360.)
        {
            return Err("Exemplaire ou transformation de carte invalide".into());
        }
    }
    let terminal_ok = |t: &Terminal| {
        let Some(m) = a.mounts.iter().find(|m| m.id == t.instance_id) else {
            return false;
        };
        let (cs, ds) = if m.design_id == a.active {
            (&p.components, &p.definitions)
        } else {
            let Some(d) = a.designs.iter().find(|d| d.id == m.design_id) else {
                return false;
            };
            (&d.components, &d.definitions)
        };
        cs.iter()
            .find(|c| c.id == t.component_id)
            .and_then(|c| ds.iter().find(|d| d.id == c.definition_id))
            .is_some_and(|d| d.pins.iter().any(|pin| pin.id == t.pin_id))
    };
    if let Some(plant) = &a.plant {
        crate::plant::validate(a, plant)?;
        if plant
            .axes
            .iter()
            .filter_map(|axis| axis.enable_pin.as_ref())
            .any(|pin| !terminal_ok(pin))
        {
            return Err("Borne d’activation mécanique absente".into());
        }
    }
    let mut parents = std::collections::BTreeMap::new();
    for part in &a.parts {
        if !key(&part.id)
            || !name(&part.name)
            || !mounts.insert(&part.id)
            || !vector(part.position, 1e6)
            || !vector(part.rotation, 360.)
            || parents.insert(&part.id, part.parent_id.as_ref()).is_some()
        {
            return Err("Pièce mécanique invalide".into());
        }
        validate_geometry(&part.features, part.step_source.as_deref())?;
        if let Some(j) = &part.joint {
            let norm = j.axis.x.hypot(j.axis.y).hypot(j.axis.z);
            if !["slider", "pivot"].contains(&j.kind.as_str())
                || !(0.999..=1.001).contains(&norm)
                || !(0.001..=1e5).contains(&j.travel)
                || j.pinion_radius_mm
                    .is_some_and(|r| !(0.01..=10_000.).contains(&r))
                || !(1e-6..=1e6).contains(&j.inertia)
                || !(0.0..=1e6).contains(&j.friction)
                || [j.drive.as_ref(), j.sensor.as_ref()]
                    .into_iter()
                    .flatten()
                    .any(|t| !terminal_ok(t))
            {
                return Err("Liaison mécanique ou borne invalide".into());
            }
        }
    }
    for parent in a
        .parts
        .iter()
        .map(|p| p.parent_id.as_ref())
        .chain(a.mounts.iter().map(|m| m.parent_id.as_ref()))
    {
        let mut next = parent;
        let mut seen = BTreeSet::new();
        while let Some(id) = next {
            if !seen.insert(id) {
                return Err("Cycle entre sous-assemblages".into());
            }
            next = *parents.get(id).ok_or("Support mécanique absent")?;
        }
    }
    let mut wires = BTreeSet::new();
    for w in &a.wires {
        if !key(&w.id)
            || !name(&w.name)
            || !wires.insert(&w.id)
            || w.from == w.to
            || !terminal_ok(&w.from)
            || !terminal_ok(&w.to)
        {
            return Err(format!(
                "Bornes du fil {} invalides. Débranchez le fil avant de supprimer sa borne.",
                w.name
            ));
        }
        if !(0.1..=1e7).contains(&w.length_mm)
            || !(0.001..=1000.).contains(&w.section_mm2)
            || w.via.len() > 128
            || !w.via.iter().all(|v| vector(*v, 1e6))
        {
            return Err("Dimensions du conducteur invalides".into());
        }
    }
    Ok(())
}

pub fn validate_features(features: &[SketchFeature]) -> DomainResult<()> {
    validate_geometry(features, None)
}
pub fn validate_geometry(features: &[SketchFeature], step: Option<&str>) -> DomainResult<()> {
    if let Some(source) = step {
        if source.len() > 2_000_000
            || !source.trim_start().starts_with("ISO-10303-21;")
            || !source.trim_end().ends_with("END-ISO-10303-21;")
        {
            return Err("Source STEP invalide ou supérieure à 2 Mo".into());
        }
    }
    if features.len() > 128
        || (step.is_none() && features.first().is_none_or(|f| f.operation != "add"))
    {
        return Err("Commencez la pièce par une extrusion de matière.".into());
    }
    for f in features {
        if !["add", "cut"].contains(&f.operation.as_str())
            || !(0.01..=10000.).contains(&f.depth)
            || !f.base.is_finite()
            || f.base.abs() > 1e5
            || !(0.0..=10000.).contains(&f.radius)
            || !f.center.x.is_finite()
            || !f.center.y.is_finite()
            || f.center.x.abs() > 1e5
            || f.center.y.abs() > 1e5
            || (f.radius > 0. && !f.profile.is_empty())
            || (f.radius == 0. && !(3..=256).contains(&f.profile.len()))
            || f.profile
                .iter()
                .any(|p| !p.x.is_finite() || !p.y.is_finite() || p.x.abs() > 1e5 || p.y.abs() > 1e5)
        {
            return Err("Esquisse ou profondeur invalide.".into());
        }
    }
    Ok(())
}
