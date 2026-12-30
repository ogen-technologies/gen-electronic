//! Electrical projection of placed boards. A copper net belongs to one instance.
//! Only a conductor bridges two instances, through its finite copper resistance.
use gen_domain::{assembly, catalog, *};
use std::collections::BTreeMap;

pub struct Processor {
    pub instance: String,
    pub component: String,
    pub board: ProjectSnapshot,
    pub transceiver: Option<String>,
}
pub struct AssemblyCircuit {
    pub project: ProjectSnapshot,
    pub processors: Vec<Processor>,
    pub components: BTreeMap<(String, String), String>,
    pub thermal_boards: Vec<(ProjectSnapshot, BTreeMap<String, String>)>,
    pub cables: BTreeMap<String, String>,
    bridges: Vec<(String, String)>,
}
fn attach(p: &mut ProjectSnapshot, pin: PinRef, lead: PinRef) -> String {
    if let Some(net) = p.nets.iter_mut().find(|n| n.nodes.contains(&pin)) {
        net.nodes.push(lead);
        return net.id.clone();
    }
    let id = format!("j{}", p.nets.len());
    p.nets.push(Net {
        id: id.clone(),
        name: id.clone(),
        nodes: vec![pin, lead],
    });
    id
}
impl AssemblyCircuit {
    pub fn pin(&self, t: &Terminal) -> DomainResult<PinRef> {
        Ok(PinRef {
            component_id: self
                .components
                .get(&(t.instance_id.clone(), t.component_id.clone()))
                .ok_or("Borne du montage absente")?
                .clone(),
            pin_id: t.pin_id.clone(),
        })
    }
    pub fn linked(&self, a: Option<&Net>, b: Option<&Net>) -> bool {
        let (Some(a), Some(b)) = (a, b) else {
            return false;
        };
        let mut seen = std::collections::BTreeSet::from([&a.id]);
        let mut todo = vec![&a.id];
        while let Some(id) = todo.pop() {
            if id == &b.id {
                return true;
            }
            for (x, y) in &self.bridges {
                let next = if x == id {
                    y
                } else if y == id {
                    x
                } else {
                    continue;
                };
                if seen.insert(next) {
                    todo.push(next);
                }
            }
        }
        false
    }
    pub fn build(source: &ProjectSnapshot, unplug: Option<&str>) -> DomainResult<Self> {
        gen_domain::commands::validate_project(source)?;
        let a = source
            .assembly
            .as_ref()
            .ok_or("Placez au moins une carte dans le montage.")?;
        if unplug.is_some_and(|id| !a.wires.iter().any(|w| w.id == id)) {
            return Err("Conducteur du défaut absent".into());
        }
        let designs = assembly::designs(source);
        let mut p = designs[0].snapshot(source.revision);
        p.board.width = 1000.;
        p.board.height = 1000.;
        p.board.thermal_stack = None;
        p.components.clear();
        p.definitions.clear();
        p.nets.clear();
        p.schematic.clear();
        p.traces.clear();
        p.vias.clear();
        p.thermal_links.clear();
        p.world = None;
        p.simulation_recipe = None;
        let mut components = BTreeMap::new();
        let mut processors = vec![];
        let mut thermal_boards = vec![];
        let mut has_ground = false;
        for (i, m) in a.mounts.iter().enumerate() {
            let d = designs
                .iter()
                .find(|d| d.id == m.design_id)
                .ok_or("Modèle absent")?;
            let mut local = BTreeMap::new();
            for (j, c) in d.components.iter().enumerate() {
                let id = format!("b{i}c{j}");
                let mut part = c.clone();
                let def = d
                    .definitions
                    .iter()
                    .find(|v| v.id == c.definition_id)
                    .ok_or("Définition absente")?;
                let stored = catalog::insertion_profile(&p.definitions, def)?;
                if !p.definitions.iter().any(|v| v.id == stored.id) {
                    p.definitions.push(stored.clone())
                }
                part.definition_id = stored.id;
                part.id = id.clone();
                part.reference = format!("B{i}C{j}");
                local.insert(c.id.clone(), id.clone());
                components.insert((m.id.clone(), c.id.clone()), id.clone());
                p.schematic.insert(id.clone(), d.schematic[&c.id].clone());
                p.components.push(part);
                if def.kind == "mcu" {
                    let mut board = d.snapshot(source.revision);
                    if let Some(f) = &m.program {
                        board.firmware = f.clone()
                    }
                    processors.push(Processor {
                        instance: m.id.clone(),
                        component: id,
                        board,
                        transceiver: None,
                    });
                }
            }
            for (j, n) in d.nets.iter().enumerate() {
                let id = format!("b{i}n{j}");
                let ground = !has_ground && matches!(n.name.as_str(), "GND" | "0");
                has_ground |= ground;
                p.nets.push(Net {
                    id: id.clone(),
                    name: if ground { "GND".into() } else { id },
                    nodes: n
                        .nodes
                        .iter()
                        .map(|node| PinRef {
                            component_id: local[&node.component_id].clone(),
                            pin_id: node.pin_id.clone(),
                        })
                        .collect(),
                });
            }
            for (j, link) in d.thermal_links.iter().enumerate() {
                p.thermal_links.push(ThermalLink {
                    id: format!("b{i}t{j}"),
                    from: local[&link.from].clone(),
                    to: local[&link.to].clone(),
                    resistance: link.resistance,
                });
            }
            if d.board.thermal_stack.is_some() {
                thermal_boards.push((d.snapshot(source.revision), local));
            }
        }
        let mut out = Self {
            project: p,
            components,
            processors,
            thermal_boards,
            cables: BTreeMap::new(),
            bridges: vec![],
        };
        let mut copper = catalog::builtin_catalog()
            .into_iter()
            .find(|d| d.id == "shunt")
            .ok_or("Modèle cuivre absent")?;
        copper.id = "assembly-conductor".into();
        let resistance = copper
            .parameters
            .iter_mut()
            .find(|s| s.key == "resistance")
            .ok_or("Paramètre cuivre absent")?;
        resistance.min = 1e-9;
        resistance.max = 1e8;
        for (i, w) in a.wires.iter().enumerate() {
            if Some(w.id.as_str()) == unplug {
                continue;
            }
            if !out.project.definitions.iter().any(|d| d.id == copper.id) {
                out.project.definitions.push(copper.clone());
            }
            let id = format!("w{i}");
            let mut values = copper
                .parameters
                .iter()
                .map(|s| (s.key.clone(), s.initial))
                .collect::<BTreeMap<_, _>>();
            values.insert(
                "resistance".into(),
                0.0175 * w.length_mm / 1000. / w.section_mm2,
            );
            out.project.components.push(ComponentInstance {
                placement_locked: None,
                id: id.clone(),
                reference: format!("W{i}"),
                definition_id: copper.id.clone(),
                position: Point::default(),
                rotation: 0.,
                values,
            });
            out.project.schematic.insert(
                id.clone(),
                SymbolPlacement {
                    position: Point::default(),
                    rotation: 0.,
                },
            );
            let from = out.pin(&w.from)?;
            let to = out.pin(&w.to)?;
            let x = attach(
                &mut out.project,
                from,
                PinRef {
                    component_id: id.clone(),
                    pin_id: "1".into(),
                },
            );
            let y = attach(
                &mut out.project,
                to,
                PinRef {
                    component_id: id.clone(),
                    pin_id: "2".into(),
                },
            );
            out.bridges.push((x, y));
            out.cables.insert(w.id.clone(), id);
        }
        for cpu in &mut out.processors {
            let net = |c: &str, pin: &str| catalog::net_for(&out.project, c, pin).map(|n| &n.id);
            cpu.transceiver = out
                .project
                .components
                .iter()
                .find(|c| {
                    catalog::definition(&out.project, &c.definition_id)
                        .is_ok_and(|d| d.kind == "rs485")
                        && net(&c.id, "4").is_some()
                        && net(&c.id, "1").is_some()
                        && net(&c.id, "4") == net(&cpu.component, "30")
                        && net(&c.id, "1") == net(&cpu.component, "31")
                })
                .map(|c| c.id.clone());
        }
        gen_domain::commands::validate_project(&out.project)?;
        Ok(out)
    }
}
