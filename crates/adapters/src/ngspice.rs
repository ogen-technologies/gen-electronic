use crate::tools;
use gen_application::ports::SimulationBackend;
use gen_domain::{catalog::*, spice, *};
use std::{collections::BTreeMap, fs, path::PathBuf, sync::atomic::AtomicBool, time::Duration};

pub struct NgSpiceAdapter {
    pub root: PathBuf,
}
impl SimulationBackend for NgSpiceAdapter {
    fn status(&self) -> EngineStatus {
        EngineStatus {
            id: "ngspice".into(),
            name: "ngspice".into(),
            available: tools::executable("ngspice").is_some(),
            detail: "Analyse électrique transitoire".into(),
        }
    }
    fn run(
        &self,
        p: &ProjectSnapshot,
        s: &SimulationSettings,
        cancel: &AtomicBool,
    ) -> DomainResult<SimulationRun> {
        gen_domain::commands::validate_settings(s)?;
        if !p.thermal_links.is_empty() {
            return Err("Les échanges thermiques entre composants sont disponibles dans le moteur interactif ; cet adaptateur ngspice est électrique uniquement.".into());
        }
        if !self.status().available {
            return Err("ngspice est absent. Le mode interactif reste disponible ; configurez GEN_NGSPICE pour l’analyse détaillée.".into());
        }
        if s.duration / spice::time_step(s) > 300000. {
            return Err("Analyse limitée à 300 000 pas. Réduisez durée ou fréquence, ou augmentez le pas maximal.".into());
        }
        let dir = tools::work_dir(&self.root, "spice", p.revision)?;
        fs::write(dir.join("circuit.cir"), spice::netlist(p, s)?).map_err(|e| e.to_string())?;
        let r = tools::run(
            "ngspice",
            &[
                "-n".into(),
                "-b".into(),
                "-a".into(),
                "-r".into(),
                "result.raw".into(),
                "circuit.cir".into(),
            ],
            &dir,
            &[("SPICE_ASCIIRAWFILE", "1".into())],
            Duration::from_secs(120),
            cancel,
        )?;
        if !r.success {
            return Err(format!("Erreur ngspice : {}", r.output));
        }
        let file = dir.join("result.raw");
        if fs::metadata(&file).map_err(|e| e.to_string())?.len() > 64_000_000 {
            return Err("Résultat SPICE trop volumineux.".into());
        }
        let raw = fs::read_to_string(file).map_err(|e| e.to_string())?;
        let (vars, rows) = parse_raw(&raw)?;
        let mut mappings = BTreeMap::new();
        for n in &p.nets {
            mappings.insert(
                n.id.clone(),
                if n.name == "GND" || n.name == "0" {
                    "0".into()
                } else {
                    format!("n{}", mappings.len() + 1)
                },
            );
        }
        for name in mappings.values() {
            if name != "0" && !vars.iter().any(|v| v == &format!("v({name})") || v == name) {
                return Err(format!(
                    "Le résultat SPICE ne contient pas le réseau {name}."
                ));
            }
        }
        let stride = (rows.len() / 600).max(1);
        let mut samples = vec![];
        for (i, row) in rows.iter().enumerate() {
            if i % stride != 0 && i + 1 != rows.len() {
                continue;
            }
            let nodes: BTreeMap<String, f64> = mappings
                .iter()
                .map(|(id, name)| {
                    let v = vars
                        .iter()
                        .position(|v| v == &format!("v({name})") || v == name)
                        .map(|j| row[j])
                        .unwrap_or(0.);
                    (id.clone(), v)
                })
                .collect();
            let mut readings = BTreeMap::new();
            for (component_index, c) in p.components.iter().enumerate() {
                let d = definition(p, &c.definition_id)?;
                let voltage = |pin| {
                    net_for(p, &c.id, pin)
                        .and_then(|n| nodes.get(&n.id))
                        .copied()
                        .or_else(|| {
                            let name = format!("unused{component_index}_{pin}");
                            vars.iter()
                                .position(|v| v == &format!("v({name})") || v == &name)
                                .map(|j| row[j])
                        })
                        .unwrap_or(0.)
                };
                if ["mcu", "connector"].contains(&d.kind.as_str()) {
                    continue;
                }
                let mut terminal_currents = BTreeMap::new();
                for pin in &d.pins {
                    let name = format!("vgen{component_index}_{}", pin.id).to_ascii_lowercase();
                    let index = vars
                        .iter()
                        .position(|v| v == &format!("i({name})") || v == &format!("{name}#branch"))
                        .ok_or_else(|| {
                            format!("Courant natif absent : {}.{}", c.reference, pin.name)
                        })?;
                    terminal_currents.insert(pin.id.clone(), row[index]);
                }
                let at = |pin: &str| terminal_currents.get(pin).copied().unwrap_or(0.);
                let (current, v) = match d.kind.as_str() {
                    "source" | "source_ac" => (-at("1"), voltage("1") - voltage("2")),
                    "mosfet" | "bjt" => (at("2"), voltage("2") - voltage("3")),
                    "regulator" => (-at("3"), voltage("3") - voltage("2")),
                    "buck" | "bridge" => (-at("3"), voltage("3") - voltage("4")),
                    "opamp" => (-at("6"), voltage("6") - voltage("4")),
                    "potentiometer" => (-at("2"), voltage("1") - voltage("3")),
                    _ => (at("1"), voltage("1") - voltage("2")),
                };
                let mut power = d
                    .pins
                    .iter()
                    .map(|pin| voltage(&pin.id) * at(&pin.id))
                    .sum::<f64>()
                    .max(0.);
                if ["source", "source_ac"].contains(&d.kind.as_str()) {
                    power = current * current * value(c, "internalResistance", 0.05);
                }
                if d.kind == "capacitor" {
                    power = current * current * value(c, "esr", 0.1);
                }
                if d.kind == "inductor" || d.kind == "motor" {
                    power = current * current * value(c, "resistance", 0.2);
                }
                let angular_velocity = if d.kind == "motor" {
                    if s.fault == "stall" {
                        Some(0.)
                    } else {
                        vars.iter()
                            .position(|v| v == &format!("v(omega{component_index})"))
                            .map(|i| row[i])
                    }
                } else {
                    None
                };
                readings.insert(
                    c.id.clone(),
                    ComponentReading {
                        thermal_available: false,
                        terminal_currents,
                        current,
                        voltage: v,
                        power,
                        temperature: s.ambient,
                        state: "electrical-only".into(),
                        angular_velocity,
                        state_of_charge: None,
                    },
                );
            }

            samples.push(SimulationSample {
                board_field: None,
                ambient: Some(s.ambient),
                world: None,
                time: row[0],
                nodes,
                readings,
            });
        }
        let mut warnings = vec!["Les résistances sont calculées à température ambiante. L’échauffement et la fusion ne sont pas simulés.".into()];
        if p.components
            .iter()
            .any(|c| definition(p, &c.definition_id).is_ok_and(|d| d.kind == "mcu"))
        {
            warnings.push(
                "L’ESP32 utilise le modèle électrique du banc sans exécution du firmware.".into(),
            );
        }
        Ok(SimulationRun {
            qualification: gen_domain::qualification::for_project(p),
            revision: p.revision,
            engine: "ngspice".into(),
            fidelity: "SPICE électrique · modèles fonctionnels · thermique non calculée".into(),
            duration: s.duration,
            samples,
            events: vec![],
            warnings,
            steps: rows.len() as u32,
        })
    }
}

pub fn parse_raw(s: &str) -> DomainResult<(Vec<String>, Vec<Vec<f64>>)> {
    let (header, values) = s
        .split_once("Values:")
        .ok_or("Format SPICE ASCII attendu")?;
    if header.contains("complex") {
        return Err("Résultats complexes non pris en charge ici.".into());
    }
    let vars_text = header
        .split_once("\nVariables:")
        .ok_or("Liste de variables SPICE absente")?
        .1;
    let vars: Vec<_> = vars_text
        .lines()
        .filter_map(|line| line.split_whitespace().nth(1).map(str::to_owned))
        .collect();
    if vars.is_empty() || vars.len() > 4096 {
        return Err("Nombre de variables SPICE invalide".into());
    }
    let count = |key: &str| -> DomainResult<usize> {
        header
            .lines()
            .find_map(|line| line.strip_prefix(key))
            .and_then(|s| s.trim().parse().ok())
            .ok_or_else(|| format!("Métadonnée SPICE absente ou invalide : {key}"))
    };
    let declared_variables = count("No. Variables:")?;
    let declared_points = count("No. Points:")?;
    if declared_variables != vars.len() || declared_points == 0 || declared_points > 300001 {
        return Err("Métadonnées SPICE incohérentes".into());
    }
    if vars[0] != "time"
        || vars.iter().collect::<std::collections::BTreeSet<_>>().len() != vars.len()
    {
        return Err("Variables SPICE ambiguës ou axe temporel absent".into());
    }
    let fields: Vec<_> = values.split_whitespace().collect();
    let stride = vars.len() + 1;
    if fields.len() % stride != 0 || fields.len() / stride > 300001 {
        return Err("Résultat SPICE incomplet ou trop grand".into());
    }
    let mut rows = vec![];
    for (index, chunk) in fields.chunks(stride).enumerate() {
        if chunk[0].parse::<usize>().ok() != Some(index) {
            return Err("Index d’échantillon SPICE invalide".into());
        }
        let row: Result<Vec<f64>, _> = chunk[1..].iter().map(|v| v.parse::<f64>()).collect();
        let row = row.map_err(|_| "Valeur SPICE invalide")?;
        if row.iter().any(|v| !v.is_finite()) {
            return Err("Résultat SPICE non fini".into());
        }
        rows.push(row);
    }
    if rows.is_empty() {
        return Err("Aucun échantillon SPICE".into());
    }
    if rows.len() != declared_points
        || rows[0][0] < 0.
        || rows.windows(2).any(|w| w[1][0] < w[0][0])
    {
        return Err("Points SPICE manquants ou temps non monotone".into());
    }
    Ok((vars, rows))
}
