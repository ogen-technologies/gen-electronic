//! Units in the document are mm, degrees, seconds, kg and relative bar.
//! An actuator demand is normalized to [0,1] (target travel or valve spool).
use crate::*;
use std::collections::{BTreeMap, BTreeSet};

pub fn validate(assembly: &MachineAssembly, plant: &MachinePlant) -> DomainResult<()> {
    if plant.axes.len() > 32 || plant.bodies.len() > 256 || plant.steps.len() > 4096 {
        return Err("Capacité du banc dépassée".into());
    }
    if [
        plant.tool_offset.x,
        plant.tool_offset.y,
        plant.tool_offset.z,
    ]
    .iter()
    .any(|v| !v.is_finite() || v.abs() > 1e5)
    {
        return Err("Repère outil invalide".into());
    }
    let parts: BTreeMap<_, _> = assembly.parts.iter().map(|p| (p.id.as_str(), p)).collect();
    let mut bodies = BTreeSet::new();
    for b in &plant.bodies {
        if !parts.contains_key(b.part_id.as_str())
            || !bodies.insert(&b.part_id)
            || !(0.0001..=10000.).contains(&b.mass_kg)
            || !(0.0..=2.).contains(&b.friction)
        {
            return Err("Masse, frottement ou pièce mobile invalide".into());
        }
    }
    let mut axes = BTreeSet::new();
    for a in &plant.axes {
        let p = parts
            .get(a.part_id.as_str())
            .ok_or("Pièce d’actionneur absente")?;
        let valid = match a.drive {
            PlantDrive::Servo {
                stiffness,
                damping,
                max_effort,
            } => {
                p.joint.is_some()
                    && (0.001..=1e7).contains(&stiffness)
                    && (0.0..=1e5).contains(&damping)
                    && (0.001..=1e6).contains(&max_effort)
            }
            PlantDrive::Cylinder {
                bore_mm,
                rod_mm,
                dead_cm3,
                supply_bar,
                orifice_mm2,
                leak_mm2,
            } => {
                p.joint.as_ref().is_some_and(|j| j.kind == "slider")
                    && (1.0..=500.).contains(&bore_mm)
                    && (0.0..bore_mm).contains(&rod_mm)
                    && (0.01..=10000.).contains(&dead_cm3)
                    && (0.1..=12.).contains(&supply_bar)
                    && (0.001..=200.).contains(&orifice_mm2)
                    && (0.0..=100.).contains(&leak_mm2)
            }
            PlantDrive::Belt { speed_mm_s } => {
                p.joint.is_none()
                    && !bodies.contains(&p.id)
                    && (0.01..=20000.).contains(&speed_mm_s)
            }
        };
        if !valid || !axes.insert(&p.id) {
            return Err("Actionneur ou paramètres physiques invalides".into());
        }
    }
    let mut last = 0.;
    for s in &plant.steps {
        if !(last..=3600.).contains(&s.time)
            || !(0.0..=1.).contains(&s.demand)
            || !axes.contains(&s.part_id)
        {
            return Err(
                "Séquence invalide. Triez les commandes par temps et utilisez un axe déclaré."
                    .into(),
            );
        }
        last = s.time;
    }
    let mut previous = None;
    if !plant.robot_chain.is_empty() && plant.robot_chain.len() != 6 {
        return Err("Le bras demande six axes".into());
    }
    for joint in &plant.robot_chain {
        let p = parts.get(joint.as_str()).ok_or("Axe du bras absent")?;
        if !matches!(p.joint.as_ref(), Some(j) if j.kind == "pivot")
            || !axes.contains(joint)
            || previous.is_some_and(|parent| p.parent_id.as_ref() != Some(parent))
        {
            return Err("Les six pivots du bras doivent former une chaîne parent-enfant".into());
        }
        previous = Some(joint);
    }
    Ok(())
}
