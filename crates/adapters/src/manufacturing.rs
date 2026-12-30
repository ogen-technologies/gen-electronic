mod junctions;
mod markings;
use crate::tools;
use gen_application::ports::ManufacturingBackend;
use gen_domain::{catalog::*, checks, commands::validate_project, spice, *};
pub(crate) use markings::antenna_corners;
use std::{fs, path::PathBuf, sync::atomic::AtomicBool, time::Duration};

pub struct KiCadAdapter {
    pub root: PathBuf,
}
impl KiCadAdapter {
    pub fn manufacture_project(
        &self,
        p: &ProjectSnapshot,
        cancel: &AtomicBool,
    ) -> DomainResult<ToolResult> {
        if p.assembly.is_none() {
            return self.manufacture(p, cancel);
        }
        let mut result = ToolResult {
            success: true,
            artifacts: vec![],
            output: String::new(),
        };
        for d in assembly::designs(p) {
            let batch = self
                .manufacture(&d.snapshot(p.revision), cancel)
                .map_err(|e| format!("{} · {e}", d.name))?;
            result
                .output
                .push_str(&format!("{} · {}\n", d.name, batch.output));
            result.artifacts.extend(batch.artifacts);
        }
        Ok(result)
    }
    pub fn export_project(&self, p: &ProjectSnapshot) -> DomainResult<ExportBundle> {
        let Some(a) = &p.assembly else {
            return self.export_design(p);
        };
        validate_project(p)?;
        let mut files = vec![ExportFile {
            name: "project.genelec.json".into(),
            content: serde_json::to_string_pretty(p).map_err(|e| e.to_string())?,
        }];
        files.push(ExportFile{name:"qualification-montage.json".into(),content:serde_json::to_string_pretty(&serde_json::json!({
            "modelRevision":qualification::machine_revision(p),"channels":a.qualification,"defaultLevel":"estimated"
        })).map_err(|e| e.to_string())?});
        let mut warnings = vec![];
        let mut bom = String::from("Modele,Nom,Exemplaires,Reference,Profil,Quantite\n");
        for d in assembly::designs(p) {
            let bundle = self.export_design(&d.snapshot(p.revision))?;
            warnings.extend(
                bundle
                    .warnings
                    .into_iter()
                    .map(|w| format!("{} · {w}", d.name)),
            );
            files.extend(bundle.files.into_iter().map(|f| ExportFile {
                name: format!("cartes/{}/{}", d.id, f.name),
                content: f.content,
            }));
            let n = a.mounts.iter().filter(|m| m.design_id == d.id).count();
            for c in &d.components {
                bom.push_str(&format!(
                    "{},{},{n},{},{},{n}\n",
                    csv(&d.id),
                    csv(&d.name),
                    csv(&c.reference),
                    csv(&c.definition_id)
                ));
            }
        }
        let mut wires = String::from(
            "Repere,Carte_A,Composant_A,Broche_A,Carte_B,Composant_B,Broche_B,Longueur_mm,Section_mm2,Resistance_20C_ohm\n",
        );
        for w in &a.wires {
            wires.push_str(&format!(
                "{},{},{},{},{},{},{},{},{},{}\n",
                csv(&w.name),
                csv(&w.from.instance_id),
                csv(&w.from.component_id),
                csv(&w.from.pin_id),
                csv(&w.to.instance_id),
                csv(&w.to.component_id),
                csv(&w.to.pin_id),
                w.length_mm,
                w.section_mm2,
                0.0175 * w.length_mm / 1000. / w.section_mm2
            ));
        }
        files.push(ExportFile {
            name: "faisceau.csv".into(),
            content: wires,
        });
        files.push(ExportFile {
            name: "nomenclature-montage.csv".into(),
            content: bom,
        });
        for m in &a.mounts {
            if let Some(program) = &m.program {
                files.push(ExportFile {
                    name: format!("firmware/{}/main.cpp", m.id),
                    content: program.source.clone(),
                });
            }
        }
        Ok(ExportBundle {
            revision: p.revision,
            files,
            warnings,
        })
    }
}
fn quoted(s: &str) -> String {
    format!(
        "\"{}\"",
        s.replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace(['\r', '\n'], " ")
    )
}
fn uuid(i: usize) -> String {
    format!("00000000-0000-4000-8000-{i:012x}")
}
fn csv(s: &str) -> String {
    let s = if s
        .trim_start_matches([' ', '\t', '\r', '\n'])
        .starts_with(['=', '+', '-', '@'])
    {
        format!("'{s}")
    } else {
        s.into()
    };
    format!("\"{}\"", s.replace('"', "\"\""))
}

pub fn pcb(p: &ProjectSnapshot) -> DomainResult<String> {
    validate_project(p)?;
    board_file(p, &gen_domain::pcb::silkscreen(p)?)
}

/// KiCad distinguishes unconnected pins with one private no-connect net each.
/// These names exist only in the exchange file and can never receive a track.
pub(crate) fn isolated_pad_name(reference: &str, pin: &PinDefinition) -> String {
    let name = if pin.name.is_empty() || pin.name == "~" {
        String::new()
    } else {
        format!("{}-", pin.name)
    };
    format!("unconnected-({reference}-{name}Pad{})", pin.id)
}

fn board_file(
    p: &ProjectSnapshot,
    marks: &std::collections::BTreeMap<String, Point>,
) -> DomainResult<String> {
    let mut out = format!(
        "(kicad_pcb (version 20241229) (generator \"gen-electronic\")\n (general (thickness {}))\n (paper \"A4\")\n (layers (0 \"F.Cu\" signal) (2 \"B.Cu\" signal) (13 \"F.Paste\" user) (15 \"B.Paste\" user) (5 \"F.SilkS\" user) (7 \"B.SilkS\" user) (1 \"F.Mask\" user) (3 \"B.Mask\" user) (25 \"Edge.Cuts\" user) (31 \"F.CrtYd\" user) (29 \"B.CrtYd\" user) (35 \"F.Fab\" user) (33 \"B.Fab\" user))\n (setup (pad_to_mask_clearance 0))\n (net 0 \"\")\n",
        p.board.thickness
    );
    // A local label on the root schematic sheet has a leading slash in
    // KiCad's PCB netlist. Keep the original document names untouched.
    let mut names = vec![];
    let mut by_pad = std::collections::BTreeMap::new();
    for net in &p.nets {
        names.push(format!("/{}", net.name));
        for node in &net.nodes {
            by_pad.insert(
                (node.component_id.as_str(), node.pin_id.as_str()),
                names.len(),
            );
        }
    }
    for c in &p.components {
        for pin in &definition(p, &c.definition_id)?.pins {
            by_pad.entry((&c.id, &pin.id)).or_insert_with(|| {
                names.push(isolated_pad_name(&c.reference, pin));
                names.len()
            });
        }
    }
    if names
        .iter()
        .collect::<std::collections::BTreeSet<_>>()
        .len()
        != names.len()
    {
        return Err("Deux pastilles isolées auraient le même identifiant dans KiCad.".into());
    }
    for (i, name) in names.iter().enumerate() {
        out.push_str(&format!(" (net {} {})\n", i + 1, quoted(name)));
    }
    let mut u = 1;
    for c in &p.components {
        let d = definition(p, &c.definition_id)?;
        let name = quoted(&format!("GenElectronic:{}", d.id));
        let path = quoted(&crate::schematic::symbol_path(p, &c.id));
        let attr = if is_smd(d) { "smd" } else { "through_hole" };
        let (mark, layer) = if let Some(&mark) = marks.get(&c.id) {
            (mark, "F.SilkS")
        } else {
            (Point::default(), "F.Fab")
        };
        let font = "(effects (font (size 1 1) (thickness 0.15)))";
        out.push_str(&format!(
            " (footprint {name} (layer \"F.Cu\") (uuid {}) (at {} {} {})\n (path {path}) (attr {attr})\n",
            quoted(&uuid(u)),c.position.x,c.position.y,-c.rotation
        ));
        out.push_str(&format!(
            " (fp_text reference {} (at {} {} 0) (layer \"{layer}\") {font})\n (fp_text value {} (at 0 {}) (layer \"F.Fab\") hide {font})\n",
            quoted(&c.reference),mark.x,mark.y,quoted(&crate::schematic::value_label(c,d)),d.depth/2.+1.5
        ));
        out.push_str(&markings::outlines(d, Some(c)));
        u += 1;
        for pin in &d.pins {
            let ni = by_pad[&(c.id.as_str(), pin.id.as_str())];
            let net_spec = format!(" (net {ni} {})", quoted(&names[ni - 1]));
            let g = pad_geometry(d, pin);
            let smd = g.drill.is_none();
            let geometry = format!("{} {}", if smd { "smd" } else { "thru_hole" }, g.shape);
            let drill = g.drill.map(|v| format!(" (drill {v})")).unwrap_or_default();
            let layers = if smd {
                "\"F.Cu\" \"F.Paste\" \"F.Mask\""
            } else {
                "\"*.Cu\" \"*.Mask\""
            };
            out.push_str(&format!(" (pad {} {geometry} (at {} {} {}) (size {} {}){drill} (layers {layers}){net_spec} (uuid {}))\n",quoted(&pin.id),pin.x,pin.y,-c.rotation,g.width,g.height,quoted(&uuid(u))));
            u += 1;
        }
        out.push_str(" )\n");
    }
    let mut mechanical = 1;
    for hole in mounting_holes(&p.board) {
        while p
            .components
            .iter()
            .any(|c| c.reference == format!("MH{mechanical}"))
        {
            mechanical += 1;
        }
        out.push_str(&format!(" (footprint \"GenElectronic:MountingHole_3.2mm\" (layer \"F.Cu\") (uuid {}) (at {} {}) (attr board_only exclude_from_pos_files exclude_from_bom) (fp_text reference \"MH{mechanical}\" (at 0 0) (layer \"F.Fab\") hide (effects (font (size 1 1) (thickness 0.15)))) (pad \"\" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers \"*.Cu\" \"*.Mask\")))\n",quoted(&uuid(u)),hole.x,hole.y));
        mechanical += 1;
        u += 1;
    }
    for via in &p.vias {
        let net = p
            .nets
            .iter()
            .position(|n| n.id == via.net_id)
            .ok_or("Réseau de via absent")?
            + 1;
        out.push_str(&format!(" (via (at {} {}) (size {}) (drill {}) (layers \"F.Cu\" \"B.Cu\") (net {net}) (uuid {}))\n",via.position.x,via.position.y,via.diameter,via.drill,quoted(&uuid(u))));
        u += 1;
    }
    let junctions = junctions::Junctions::new(p);
    for t in &p.traces {
        let ni = p
            .nets
            .iter()
            .position(|n| n.id == t.net_id)
            .ok_or("Réseau absent")?
            + 1;
        for segment in junctions.path(t).windows(2) {
            out.push_str(&format!(
                " (segment (start {} {}) (end {} {}) (width {}) (layer {}) (net {ni}) (uuid {}))\n",
                segment[0].x,
                segment[0].y,
                segment[1].x,
                segment[1].y,
                t.width,
                quoted(&t.layer),
                quoted(&uuid(u))
            ));
            u += 1;
        }
    }
    out.push_str(&format!(" (gr_rect (start 0 0) (end {} {}) (stroke (width 0.05) (type default)) (fill none) (layer \"Edge.Cuts\") (uuid {}))\n)\n",p.board.width,p.board.height,quoted(&uuid(u))));
    Ok(out)
}

pub fn project_settings(p: &ProjectSnapshot) -> String {
    serde_json::to_string_pretty(&serde_json::json!({
        "meta":{"filename":"board.kicad_pro","version":3},
        "board":{"design_settings":{"meta":{"version":2},"rules":{"min_clearance":p.board.clearance,"min_track_width":p.board.min_trace_width,"min_copper_edge_clearance":pcb::copper_edge_clearance(&p.board)}}},
        "net_settings":{"meta":{"version":4},"classes":[{"name":"Default","clearance":p.board.clearance,"track_width":p.board.min_trace_width,"via_diameter":0.8,"via_drill":0.4,"microvia_diameter":0.3,"microvia_drill":0.1,"diff_pair_width":p.board.min_trace_width,"diff_pair_gap":p.board.clearance,"diff_pair_via_gap":p.board.clearance,"wire_width":6,"bus_width":12,"line_style":0,"pcb_color":"rgba(0, 0, 0, 0.000)","schematic_color":"rgba(0, 0, 0, 0.000)"}]}
    })).expect("validated project values")
}
pub fn footprint(d: &ComponentDefinition) -> String {
    let mut out = format!(
        "(footprint {} (version 20241229) (generator \"gen-electronic\") (layer \"F.Cu\") (attr {})\n",
        quoted(&d.id),
        if is_smd(d) { "smd" } else { "through_hole" }
    );
    let top = gen_domain::pcb::footprint(d, 0.).min.y;
    out.push_str(&format!("(fp_text reference \"REF**\" (at 0 {}) (layer \"F.SilkS\") (effects (font (size 1 1) (thickness 0.15))))\n(fp_text value {} (at 0 {}) (layer \"F.Fab\") hide (effects (font (size 1 1) (thickness 0.15))))\n",top-1.5,quoted(&d.name),d.depth/2.+1.5));
    out.push_str(&markings::outlines(d, None));
    for pin in &d.pins {
        let g = pad_geometry(d, pin);
        let spec = format!(
            "{} {}",
            if g.drill.is_none() {
                "smd"
            } else {
                "thru_hole"
            },
            g.shape
        );
        let drill = g.drill.map(|v| format!(" (drill {v})")).unwrap_or_default();
        let layers = if g.drill.is_none() {
            "\"F.Cu\" \"F.Paste\" \"F.Mask\""
        } else {
            "\"*.Cu\" \"*.Mask\""
        };
        out.push_str(&format!(
            "(pad {} {spec} (at {} {}) (size {} {}){drill} (layers {layers}))\n",
            quoted(&pin.id),
            pin.x,
            pin.y,
            g.width,
            g.height
        ));
    }
    out.push_str(")\n");
    out
}

impl ManufacturingBackend for KiCadAdapter {
    fn export_design(&self, p: &ProjectSnapshot) -> DomainResult<ExportBundle> {
        let mut positions =
            String::from("Reference,Footprint,X_mm_right,Y_mm_down,Rotation_deg_clockwise,Side\n");
        let mut bom = String::from("Référence,Composant,Boîtier,Paramètres,Modèle\n");
        for c in &p.components {
            let d = definition(p, &c.definition_id)?;
            positions.push_str(&format!(
                "{},{},{:.4},{:.4},{:.3},top\n",
                csv(&c.reference),
                csv(&d.id),
                c.position.x,
                c.position.y,
                c.rotation
            ));
            let vals = c
                .values
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("; ");
            bom.push_str(&format!(
                "{},{},{},{},{}\n",
                csv(&c.reference),
                csv(&d.name),
                csv(&d.package_name),
                csv(&vals),
                csv(&d.electrical_model)
            ));
        }
        let mut warnings=vec!["Les empreintes génériques et modèles estimés doivent être qualifiés pour les références physiques choisies.".into(),"Ce dossier de conception n’est pas un dossier de fabrication validé. Exécutez le DRC KiCad avant fabrication.".into()];
        if !p.thermal_links.is_empty() {
            warnings.push("Les échanges thermiques sont conservés dans le projet ; la netlist SPICE de cet adaptateur reste électrique uniquement.".into());
        }
        validate_project(p)?;
        let marks = gen_domain::pcb::silkscreen(p)?;
        if p.components.iter().any(|c| bench_supplies_logic(p, c)) {
            warnings.push("Le modèle de banc ESP32 fournit le rail 3V3. Vérifiez le mode d’alimentation du module réel et les courants disponibles avant fabrication.".into());
        }
        let unprinted: Vec<_> = p
            .components
            .iter()
            .filter(|c| !marks.contains_key(&c.id))
            .map(|c| c.reference.as_str())
            .collect();
        if !unprinted.is_empty() {
            warnings.push(format!(
                "Espace insuffisant pour la sérigraphie. Références sur F.Fab uniquement : {}.",
                unprinted.join(", ")
            ));
        }
        let mut files = vec![
            ExportFile {
                name: "project.genelec.json".into(),
                content: serde_json::to_string_pretty(p).map_err(|e| e.to_string())?,
            },
            ExportFile {
                name: "board.kicad_pcb".into(),
                content: board_file(p, &marks)?,
            },
            ExportFile {
                name: "schematic.svg".into(),
                content: crate::schematic::svg(p)?,
            },
            ExportFile {
                name: "board-positions.csv".into(),
                content: positions,
            },
            ExportFile {
                name: "bom.csv".into(),
                content: bom,
            },
            ExportFile {
                name: "main.cpp".into(),
                content: p.firmware.source.clone(),
            },
        ];
        match spice::netlist(p, &p.simulation_settings) {
            Ok(content) => files.push(ExportFile {
                name: "circuit.cir".into(),
                content,
            }),
            Err(e) => warnings.push(e),
        }
        match crate::schematic::kicad(p) {
            Ok(content) => files.push(ExportFile {
                name: "board.kicad_sch".into(),
                content,
            }),
            Err(e) => warnings.push(e),
        }
        files.push(ExportFile {
            name: "GenElectronic.kicad_sym".into(),
            content: crate::schematic::library(p)?,
        });
        files.push(ExportFile{name:"sym-lib-table".into(),content:"(sym_lib_table (version 7) (lib (name \"GenElectronic\") (type \"KiCad\") (uri \"${KIPRJMOD}/GenElectronic.kicad_sym\") (options \"\") (descr \"Symboles génériques Gen Electronic\")))\n".into()});
        files.push(ExportFile {
            name: "board.kicad_pro".into(),
            content: project_settings(p),
        });
        let profiles: Vec<_> = p.definitions.iter().map(|d| {
            let revisions: std::collections::BTreeMap<_,_> = qualification::DOMAINS.into_iter().map(|k| (k, qualification::model_revision(d,k))).collect();
            serde_json::json!({"profile":d.id,"model":d.electrical_model,"modelRevisions":revisions,"evidence":d.qualification,"allPadsDimensioned":!d.pins.is_empty()&&d.pins.iter().all(|p|p.pad.is_some())})
        }).collect();
        files.push(ExportFile {
            name: "qualification.json".into(),
            content: serde_json::to_string_pretty(&serde_json::json!({
                "profiles":profiles, "components":qualification::for_project(p)
            }))
            .map_err(|e| e.to_string())?,
        });
        files.push(ExportFile{name:"GenElectronic.pretty/MountingHole_3.2mm.kicad_mod".into(),content:r#"(footprint "MountingHole_3.2mm" (version 20241229) (generator "gen-electronic") (layer "F.Cu") (attr board_only exclude_from_pos_files exclude_from_bom) (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")))"#.into()});
        files.push(ExportFile{name:"fp-lib-table".into(),content:"(fp_lib_table (version 7) (lib (name \"GenElectronic\") (type \"KiCad\") (uri \"${KIPRJMOD}/GenElectronic.pretty\") (options \"\") (descr \"Empreintes génériques Gen Electronic à qualifier\")))\n".into()});
        for d in &p.definitions {
            files.push(ExportFile {
                name: format!("GenElectronic.pretty/{}.kicad_mod", d.id),
                content: footprint(d),
            });
        }
        files.push(ExportFile {
            name: "validation.json".into(),
            content: serde_json::to_string_pretty(&checks::check(p)).map_err(|e| e.to_string())?,
        });
        files.push(ExportFile {
            name: "NOTICE.txt".into(),
            content: warnings.join("\n"),
        });
        Ok(ExportBundle {
            revision: p.revision,
            files,
            warnings,
        })
    }
    fn validate_schematic(
        &self,
        p: &ProjectSnapshot,
        cancel: &AtomicBool,
    ) -> DomainResult<ToolResult> {
        if tools::executable("kicad").is_none() {
            return Err("KiCad CLI est requis pour vérifier le schéma exporté.".into());
        }
        let bundle = self.export_design(p)?;
        if !bundle.files.iter().any(|f| f.name == "board.kicad_sch") {
            return Err(format!(
                "Schéma KiCad non exportable : {}",
                bundle.warnings.join("\n")
            ));
        }
        let dir = tools::work_dir(&self.root, "schematic", p.revision)?;
        for file in bundle.files {
            crate::storage::atomic_write(&dir.join(file.name), file.content.as_bytes())?;
        }
        let result = tools::run(
            "kicad",
            &[
                "sch".into(),
                "export".into(),
                "netlist".into(),
                "--format".into(),
                "kicadsexpr".into(),
                "--output".into(),
                "schematic.net".into(),
                "board.kicad_sch".into(),
            ],
            &dir,
            &[],
            Duration::from_secs(120),
            cancel,
        )?;
        if !result.success {
            return Err(format!(
                "Lecture native du schéma refusée par KiCad : {}",
                result.output
            ));
        }
        let path = dir.join("schematic.net");
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16_000_000 {
            return Err("Netlist KiCad trop volumineuse".into());
        }
        let source = fs::read_to_string(path).map_err(|e| e.to_string())?;
        crate::ecad_validation::verify_connections(p, &source)?;
        Ok(ToolResult {
            success: true,
            output: format!(
                "Schéma lu par KiCad : {} composants et {} réseaux comparés au projet, références et associations d’empreintes vérifiées.\nCe contrôle ne qualifie pas les empreintes physiques et ne remplace pas l’ERC.\n{}",
                p.components.len(),
                p.nets.len(),
                result.output
            ),
            artifacts: vec![dir.display().to_string()],
        })
    }
    fn manufacture(&self, p: &ProjectSnapshot, cancel: &AtomicBool) -> DomainResult<ToolResult> {
        if tools::executable("kicad").is_none() {
            return Err(
                "KiCad CLI est requis pour contrôler la carte et produire les Gerber.".into(),
            );
        }
        let errors = checks::check(p);
        if errors
            .iter()
            .any(|d| d.severity == "error" || d.code == "drc.unrouted")
        {
            return Err("Corrigez les erreurs et terminez le routage avant de produire les fichiers de fabrication.".into());
        }
        let dir = tools::work_dir(&self.root, "fabrication", p.revision)?;
        for f in self.export_design(p)?.files {
            crate::storage::atomic_write(&dir.join(f.name), f.content.as_bytes())?;
        }
        let erc = tools::run(
            "kicad",
            &[
                "sch",
                "erc",
                "--severity-error",
                "--exit-code-violations",
                "--output",
                "erc.rpt",
                "board.kicad_sch",
            ]
            .map(std::ffi::OsString::from),
            &dir,
            &[],
            Duration::from_secs(120),
            cancel,
        )?;
        if !erc.success {
            return Err(format!(
                "ERC KiCad refusé · {} · {}",
                erc.output,
                dir.join("erc.rpt").display()
            ));
        }
        self.validate_schematic(p, cancel)?;
        let drc = tools::run(
            "kicad",
            &[
                "pcb".into(),
                "drc".into(),
                "--all-track-errors".into(),
                "--schematic-parity".into(),
                "--exit-code-violations".into(),
                "--format".into(),
                "json".into(),
                "--output".into(),
                "drc.json".into(),
                "board.kicad_pcb".into(),
            ],
            &dir,
            &[],
            Duration::from_secs(120),
            cancel,
        )?;
        if !drc.success {
            return Err(format!(
                "Le DRC KiCad a refusé la carte. {}\nRapport : {}",
                drc.output,
                dir.join("drc.json").display()
            ));
        }
        // Keep the independent KiCad report for the user even if a residual
        // stub is only visible to the editor's copper graph.
        if let Some(issue) = errors.iter().find(|d| {
            matches!(
                d.code.as_str(),
                "drc.dangling"
                    | "drc.floating-copper"
                    | "drc.via-isolated"
                    | "drc.zero-segment"
                    | "drc.antenna"
            )
        }) {
            return Err(format!(
                "Vérifiez le cuivre avant de produire les Gerber. {}",
                issue.message
            ));
        }
        let mut log = drc.output;
        for args in [
            vec![
                "pcb",
                "export",
                "gerbers",
                "--output",
                "gerbers/",
                "board.kicad_pcb",
            ],
            vec![
                "pcb",
                "export",
                "drill",
                "--output",
                "drill/",
                "board.kicad_pcb",
            ],
            vec![
                "pcb",
                "export",
                "pos",
                "--output",
                "placement.csv",
                "--format",
                "csv",
                "board.kicad_pcb",
            ],
        ] {
            let r = tools::run(
                "kicad",
                &args.iter().map(|s| (*s).into()).collect::<Vec<_>>(),
                &dir,
                &[],
                Duration::from_secs(120),
                cancel,
            )?;
            log.push_str(&r.output);
            if !r.success {
                return Err(format!("Export KiCad interrompu : {log}"));
            }
        }
        Ok(ToolResult {
            success: true,
            output: format!(
                "DRC KiCad terminé. Vérifier les empreintes et le dossier avant fabrication.\n{log}"
            ),
            artifacts: vec![dir.display().to_string()],
        })
    }
}
