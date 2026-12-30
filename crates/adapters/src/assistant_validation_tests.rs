use crate::{
    assistant_prompt::{resolve_answer, resolve_response},
    assistant_validation::validate,
};
use gen_domain::{commands::apply_batch, *};
use serde_json::{Value, json};

fn fixture() -> (Vec<ComponentDefinition>, ProjectSnapshot) {
    let catalog = gen_domain::catalog::builtin_catalog();
    let project = gen_domain::generator::generate(
        &DesignIntent {
            name: "Validation".into(),
            template: "resistorLab".into(),
            input_voltage: 10.,
            load_current: 0.1,
            board_width: 120.,
            board_height: 90.,
        },
        &catalog,
    )
    .unwrap();
    (catalog, project)
}
fn answer(p: &ProjectSnapshot, c: &[ComponentDefinition], commands: Value) -> AssistantAnswer {
    resolve_answer(
        &json!({"summary":"Proposition de test", "commands":commands}).to_string(),
        p,
        c,
    )
    .unwrap()
}

#[test]
fn rejects_a_newly_shorted_source_and_keeps_the_original_document() {
    let (catalog, p) = fixture();
    let original = serde_json::to_value(&p).unwrap();
    let a = answer(
        &p,
        &catalog,
        json!([{"type":"connectPins","from":{"componentId":"source","pinId":"1"},"to":{"componentId":"source","pinId":"2"}}]),
    );
    assert!(
        validate(&p, &a, &catalog)
            .unwrap_err()
            .contains("court-circuite")
    );
    assert_eq!(serde_json::to_value(&p).unwrap(), original);
}

#[test]
fn an_added_led_directly_across_the_existing_supply_requires_repair() {
    let (catalog, p) = fixture();
    let a = answer(
        &p,
        &catalog,
        json!([
            {"type":"addComponent","alias":"$d","definitionId":"led"},
            {"type":"connectPins","from":{"componentId":"$d","pinId":"1"},"to":{"componentId":"source","pinId":"1"}},
            {"type":"connectPins","from":{"componentId":"$d","pinId":"2"},"to":{"componentId":"source","pinId":"2"}}
        ]),
    );
    assert!(
        validate(&p, &a, &catalog)
            .unwrap_err()
            .contains("sans limitation du courant")
    );
}

#[test]
fn overlap_feedback_blocks_new_faults_but_allows_repairing_an_existing_document() {
    let (catalog, p) = fixture();
    let position = &p
        .components
        .iter()
        .find(|c| c.id == "load")
        .unwrap()
        .position;
    let overlap = answer(
        &p,
        &catalog,
        json!([{"type":"moveComponent","id":"source","x":position.x,"y":position.y}]),
    );
    assert!(
        validate(&p, &overlap, &catalog)
            .unwrap_err()
            .contains("chevauch")
    );
    let faulty = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: overlap.commands,
        },
        &catalog,
    )
    .unwrap();
    let repair = answer(
        &faulty,
        &catalog,
        json!([{"type":"setParameter","id":"load","key":"resistance","value":200}]),
    );
    validate(&faulty, &repair, &catalog).unwrap();
}

#[test]
fn unpositioned_replacement_parts_are_packed_without_moving_retained_parts() {
    let (catalog, p) = fixture();
    let a = answer(
        &p,
        &catalog,
        json!([
            {"type":"addComponent","alias":"$a","definitionId":"resistor"},
            {"type":"addComponent","alias":"$b","definitionId":"resistor"},
            {"type":"deleteComponent","id":"load"}
        ]),
    );
    validate(&p, &a, &catalog).unwrap();
    let changed = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: a.commands.clone(),
        },
        &catalog,
    )
    .unwrap();
    assert_eq!(changed.components.len(), 3);
    assert_eq!(
        serde_json::to_value(
            changed
                .components
                .iter()
                .find(|c| c.id == "source")
                .unwrap()
        )
        .unwrap(),
        serde_json::to_value(p.components.iter().find(|c| c.id == "source").unwrap()).unwrap()
    );
    assert!(
        gen_domain::checks::check(&changed)
            .iter()
            .all(|d| d.code != "drc.overlap")
    );
    let repeated = answer(
        &p,
        &catalog,
        json!([
            {"type":"addComponent","alias":"$a","definitionId":"resistor"},
            {"type":"addComponent","alias":"$b","definitionId":"resistor"},
            {"type":"deleteComponent","id":"load"}
        ]),
    );
    assert_eq!(
        serde_json::to_value(a.commands).unwrap(),
        serde_json::to_value(repeated.commands).unwrap()
    );
}

#[test]
fn explicit_out_of_bounds_position_is_rejected_and_not_silently_relocated() {
    let (catalog, p) = fixture();
    let a = answer(
        &p,
        &catalog,
        json!([{"type":"addComponent","alias":"$a","definitionId":"resistor","x":119,"y":89}]),
    );
    assert!(validate(&p, &a, &catalog).is_err());
    assert!(resolve_answer(&json!({"summary":"Incomplet", "commands":[{"type":"addComponent","alias":"$a","definitionId":"resistor","x":50}]}).to_string(), &p, &catalog).is_err());
}

#[test]
fn resistance_sizing_uses_si_inputs_and_never_changes_the_component_rating() {
    let (catalog, p) = fixture();
    let original = serde_json::to_value(&p).unwrap();
    let a = answer(
        &p,
        &catalog,
        json!([{"type":"setResistanceForCurrent","id":"load","target":{"voltageAcrossVolts":10,"currentAmps":0.05}}]),
    );
    assert_eq!(a.commands.len(), 1);
    assert!(
        matches!(&a.commands[0],ProjectCommand::SetParameter{id,key,value} if id=="load" && key=="resistance" && *value==200.)
    );
    let changed = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: a.commands,
        },
        &catalog,
    )
    .unwrap();
    let load = changed.components.iter().find(|c| c.id == "load").unwrap();
    assert_eq!(
        load.values["ratedPower"],
        p.components.iter().find(|c| c.id == "load").unwrap().values["ratedPower"]
    );
    assert_eq!(serde_json::to_value(&p).unwrap(), original);
    for op in [
        json!({"type":"setResistanceForCurrent","id":"source","target":{"voltageAcrossVolts":10,"currentAmps":0.05}}),
        json!({"type":"setResistanceForCurrent","id":"load","target":{"voltageAcrossVolts":10,"currentAmps":0}}),
        json!({"type":"setResistanceForCurrent","id":"load","target":{"voltageAcrossVolts":-10,"currentAmps":0.05}}),
        json!({"type":"setResistanceForCurrent","id":"load","target":{"voltageAcrossVolts":10,"currentAmps":0.05,"untrusted":"ignored?"}}),
    ] {
        assert!(
            resolve_answer(
                &json!({"summary":"Calcul invalide","commands":[op]}).to_string(),
                &p,
                &catalog
            )
            .is_err()
        );
    }
}

#[test]
fn new_board_current_target_computes_the_real_resistor_and_rejects_conflicting_values() {
    let (catalog, p) = fixture();
    let request = AssistantRequest {
        prompt: "Un témoin à 20 mA sous 9 V".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let mut draft = json!({"action":"propose","summary":"Je propose un témoin 20 mA.","commands":[],"circuit":{"board":{"name":"Test","width":80,"height":60},"components":[
        {"alias":"$V","definitionId":"supply-dc","values":{"voltage":9},"pinNets":{"1":"VIN","2":"GND"}},
        {"alias":"$R","definitionId":"resistor","values":{"ratedPower":0.25},"resistanceForCurrent":{"voltageAcrossVolts":6,"currentAmps":0.02},"pinNets":{"1":"VIN","2":"ANODE"}},
        {"alias":"$D","definitionId":"led","values":{"forwardVoltage":3},"pinNets":{"1":"ANODE","2":"GND"}}
    ],"firmware":null}});
    let a = resolve_response(&draft.to_string(), &request, &p, &catalog).unwrap();
    let changed = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: a.commands,
        },
        &catalog,
    )
    .unwrap();
    assert_eq!(
        changed
            .components
            .iter()
            .find(|c| c.definition_id == "resistor")
            .unwrap()
            .values["resistance"],
        300.
    );
    draft["circuit"]["components"][1]["values"]["resistance"] = json!(1234);
    assert!(
        resolve_response(&draft.to_string(), &request, &p, &catalog)
            .unwrap_err()
            .contains("pas les deux")
    );
    draft["circuit"]["components"][1]
        .as_object_mut()
        .unwrap()
        .remove("resistanceForCurrent");
    draft["circuit"]["components"][1]["values"]
        .as_object_mut()
        .unwrap()
        .remove("resistance");
    assert!(
        resolve_response(&draft.to_string(), &request, &p, &catalog)
            .unwrap_err()
            .contains("values.resistance")
    );
}

#[test]
fn firmware_patch_changes_only_the_unique_literal_and_rejects_ambiguous_or_empty_matches() {
    let (catalog, mut p) = fixture();
    p.firmware.source = "#include <Arduino.h>\nconstexpr int PWM_FREQUENCY = 1000;\nconstexpr int OTHER_VALUE = 1000;\nvoid setup() { pinMode(23, OUTPUT); }\nvoid loop() { digitalWrite(23, HIGH); }\n".into();
    let before = p.firmware.source.clone();
    let a = answer(
        &p,
        &catalog,
        json!([{"type":"patchFirmware","find":"PWM_FREQUENCY = 1000","replace":"PWM_FREQUENCY = 2000"}]),
    );
    assert!(
        matches!(&a.commands[0],ProjectCommand::SetFirmware{source} if *source==before.replace("PWM_FREQUENCY = 1000","PWM_FREQUENCY = 2000"))
    );
    assert_eq!(p.firmware.source, before);
    for (find, replace) in [
        ("1000", "2000"),
        ("absent", "x"),
        (" ", "x"),
        ("PWM_FREQUENCY = 1000", "PWM_FREQUENCY = 1000"),
    ] {
        assert!(resolve_answer(&json!({"summary":"Patch refusé","commands":[{"type":"patchFirmware","find":find,"replace":replace}]}).to_string(),&p,&catalog).is_err());
    }
    p.firmware.source = "aaa".into();
    assert!(resolve_answer(&json!({"summary":"Deux occurrences chevauchantes","commands":[{"type":"patchFirmware","find":"aa","replace":"b"}]}).to_string(),&p,&catalog).is_err());
}

#[test]
fn a_requested_part_reference_out_ranks_incidental_supply_voltages() {
    let (catalog, p) = fixture();
    let context = crate::assistant_prompt::build_context(
        "Conçois une source DC 12 V, un régulateur 7805, un condensateur d’entrée de 330 nF, de sortie 100 nF et une charge de 1 kΩ. Sortie 5 V.",
        &p,
        &catalog,
    );
    assert!(
        context["catalogDetails"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["id"] == "regulator-7805")
    );
    let context = crate::assistant_prompt::build_context(
        "Crée une source sinusoïdale AC 12 V crête à 50 Hz, un pont redresseur, condensateur 100 µF et charge 1 kΩ.",
        &p,
        &catalog,
    );
    assert!(
        context["catalogDetails"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["id"] == "source-ac")
    );
    let context = crate::assistant_prompt::build_context(
        "Crée une carte ESP32 DevKit de 120×90 mm alimentée par une source DC 3,3 V. LED de seuil 2 V sur GPIO23 via 330 Ω, et un condensateur 100 nF entre 3V3 et GND. Exactement cinq composants et programme Arduino complet.",
        &p,
        &catalog,
    );
    assert!(
        context["catalogDetails"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["id"] == "esp32-devkit")
    );
}

fn dangling_led() -> Value {
    json!({"action":"propose","commands":[],"summary":"Je propose un témoin.","circuit":{"board":{"name":"Témoin","width":80,"height":60},"components":[
        {"alias":"$V","definitionId":"supply-dc","values":{"voltage":5},"pinNets":{"1":"VIN","2":"RETURN"}},
        {"alias":"$R","definitionId":"resistor","values":{"resistance":330},"pinNets":{"1":"VIN","2":"LED_A"}},
        {"alias":"$D","definitionId":"led","values":{"forwardVoltage":2},"pinNets":{"1":"LED_A","2":"GND"}}
    ],"firmware":null}})
}

#[test]
fn dangling_net_repairs_change_only_reported_assignments_and_reject_forged_or_noop_changes() {
    let original = dangling_led();
    let repair = crate::assistant_repair::PinNetRepair::for_answer(
        &original.to_string(),
        &gen_domain::catalog::builtin_catalog(),
    )
    .unwrap();
    // Both the source return and the LED cathode are dangling. Join their intended GND.
    let valid = json!({"action":"repair","repairs":[{"component":"$V","pin":"2","net":"GND"}],"summary":"Je propose un GND commun."});
    let corrected: Value =
        serde_json::from_str(&repair.apply(&valid.to_string()).unwrap()).unwrap();
    let mut expected = original.clone();
    expected["summary"] = valid["summary"].clone();
    expected["circuit"]["components"][0]["pinNets"]["2"] = json!("GND");
    assert_eq!(corrected, expected);
    let (catalog, p) = fixture();
    let request = AssistantRequest {
        prompt: "Témoin".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    resolve_response(&corrected.to_string(), &request, &p, &catalog).unwrap();
    for changes in [
        json!([{"component":"$V","pin":"2","net":"RETURN"}]),
        json!([{"component":"$V","pin":"2","net":"VIN"}]),
        json!([{"component":"$R","pin":"1","net":"GND"}]),
        json!([{"component":"$V","pin":"2","net":"new-net"}]),
        json!([{"component":"$V","pin":"2","net":"GND"},{"component":"$V","pin":"2","net":"GND"}]),
    ] {
        assert!(
            repair
                .apply(
                    &json!({"action":"repair","repairs":changes,"summary":"Invalide"}).to_string()
                )
                .is_err()
        );
    }
}

#[test]
fn a_small_repair_contract_is_used_in_the_real_orchestrator_instead_of_regenerating_the_board() {
    let (catalog, p) = fixture();
    let request = AssistantRequest {
        prompt: "Témoin LED 5 V et 330 Ω".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let original = serde_json::to_value(&p).unwrap();
    let mut generated = 0;
    let a=crate::local_assistant::LocalAssistant.respond_with(&request,&p,&catalog,32768,|route,body|Ok(match route{
        "/apply-template"=>json!({"prompt":"test"}),
        "/tokenize"=>json!({"tokens":[1,2,3]}),
        _=>{
            generated+=1;
            let content=if generated==1 {dangling_led()} else {
                assert_eq!(body["json_schema"]["oneOf"][0]["properties"]["action"]["const"],"repair");
                json!({"action":"repair","repairs":[{"component":"$V","pin":"2","net":"GND"}],"summary":"Je propose un retour commun."})
            };
            json!({"stop":true,"stop_type":"eos","content":content.to_string()})
        }
    })).unwrap();
    assert_eq!(generated, 2);
    validate(&p, &a, &catalog).unwrap();
    assert_eq!(serde_json::to_value(&p).unwrap(), original);
}

#[test]
fn labeled_multipin_connections_resolve_to_physical_ids_and_keep_duplicate_grounds_distinct() {
    let (catalog, _) = fixture();
    let p = gen_domain::generator::demo(&catalog);
    let m = p
        .components
        .iter()
        .find(|c| {
            p.definitions
                .iter()
                .any(|d| d.id == c.definition_id && d.kind == "mcu")
        })
        .unwrap();
    for (key, id) in [("IO23 [21]", "21"), ("GND [14]", "14"), ("GND [20]", "20")] {
        let pin = crate::assistant_circuit::resolve_pin(
            &p,
            &PinRef {
                component_id: m.id.clone(),
                pin_id: key.into(),
            },
        )
        .unwrap();
        assert_eq!(pin.pin_id, id);
    }
    assert!(
        crate::assistant_circuit::resolve_pin(
            &p,
            &PinRef {
                component_id: m.id.clone(),
                pin_id: "GND".into()
            }
        )
        .is_err()
    );
    let a = answer(
        &p,
        &catalog,
        json!([
            {"type":"addComponent","alias":"$r","definitionId":"resistor"},
            {"type":"connectPins","from":{"componentId":m.id,"pinId":"IO23 [21]"},"to":{"componentId":"$r","pinId":"1"}}
        ]),
    );
    assert!(matches!(&a.commands[1],ProjectCommand::ConnectPins{from,..} if from.pin_id=="21"));
}

#[test]
fn explicit_component_counts_bind_both_the_grammar_and_the_native_resolver() {
    use crate::assistant_prompt::{
        component_count, constrain_creation_schema, request_context, response_schema,
    };
    for (text, count) in [
        ("Exactement cinq composants.", Some(5)),
        ("exactly 12 parts", Some(12)),
        ("pas exactement cinq composants", None),
        ("Au moins 5 composants", None),
        (
            "exactement 4 pièces, finalement exactement six composants",
            Some(6),
        ),
    ] {
        assert_eq!(component_count(text), count);
    }
    let (catalog, p) = fixture();
    let r = AssistantRequest {
        prompt: "Exactement cinq composants".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let schema = constrain_creation_schema(
        response_schema(r.mode, r.target).unwrap(),
        &r,
        &request_context(&r, &p, &catalog, 20),
    );
    let components = &schema["oneOf"][2]["properties"]["circuit"]["properties"]["components"];
    assert_eq!(components["minItems"], 5);
    assert_eq!(components["maxItems"], 5);
    assert!(
        resolve_response(&dangling_led().to_string(), &r, &p, &catalog)
            .unwrap_err()
            .contains("exactement 5")
    );
}

#[test]
fn a_fixed_resistance_request_exposes_literal_values_without_an_unrequested_sizing_tool() {
    let (catalog, p) = fixture();
    let profile = catalog.iter().find(|d| d.id == "resistor").unwrap().clone();
    let r = AssistantRequest {
        prompt: "Une résistance de 330 Ω".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let context = crate::assistant_prompt::request_context(&r, &p, &[profile], 20);
    let schema = crate::assistant_prompt::constrain_creation_schema(
        crate::assistant_prompt::response_schema(r.mode, r.target).unwrap(),
        &r,
        &context,
    );
    let variants = schema["oneOf"][2]["properties"]["circuit"]["properties"]["components"]["items"]
        ["oneOf"]
        .as_array()
        .unwrap();
    assert_eq!(variants.len(), 1);
    assert!(
        variants[0]["properties"]
            .get("resistanceForCurrent")
            .is_none()
    );
    let mut draft = dangling_led();
    draft["circuit"]["components"][1]["values"]
        .as_object_mut()
        .unwrap()
        .remove("resistance");
    draft["circuit"]["components"][1]["resistanceForCurrent"] =
        json!({"voltageAcrossVolts":1.8,"currentAmps":0.02});
    assert!(
        resolve_response(&draft.to_string(), &r, &p, &catalog)
            .unwrap_err()
            .contains("impose une résistance")
    );
}

#[test]
fn active_models_require_their_real_ports_and_preserve_documented_optional_terminals() {
    let (catalog, p) = fixture();
    let r = AssistantRequest {
        prompt: "Régulateur 7805 et pont redresseur".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let context = crate::assistant_prompt::request_context(&r, &p, &catalog, 20);
    for (id, expected) in [("regulator-7805", 3), ("bridge", 4)] {
        let profile = context["catalogDetails"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["id"] == id)
            .unwrap();
        assert_eq!(profile["requiredPins"].as_array().unwrap().len(), expected);
    }
    let relay = catalog.iter().find(|d| d.id == "relay").unwrap();
    let required = crate::assistant_circuit::required_pins(relay);
    assert!(
        required
            .iter()
            .all(|p| !["4", "5"].contains(&p.id.as_str())),
        "Les contacts inutilisés restent optionnels"
    );
}

#[test]
fn ground_reference_normalization_keeps_returns_separate_until_the_user_requests_common_ground() {
    use crate::assistant_prompt::common_ground;
    for (brief, expected) in [
        ("Masse commune", true),
        ("Sans masse commune", false),
        ("pas de masse commune", false),
        ("common ground", true),
        ("without a common ground", false),
    ] {
        assert_eq!(common_ground(brief), expected);
    }
    let (catalog, p) = fixture();
    let mut r = AssistantRequest {
        prompt: "Deux charges".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let draft = json!({"action":"propose","commands":[],"summary":"Je propose deux branches.","circuit":{"board":{"name":"Deux rails","width":120,"height":90},"components":[
        {"alias":"$V1","definitionId":"supply-dc","values":{"voltage":12},"pinNets":{"1":"V12","2":"GND_A"}},
        {"alias":"$V2","definitionId":"supply-dc","values":{"voltage":3.3},"pinNets":{"1":"V33","2":"GND_B"}},
        {"alias":"$R1","definitionId":"resistor","values":{"resistance":1000},"pinNets":{"1":"V12","2":"GND_A"}},
        {"alias":"$R2","definitionId":"resistor","values":{"resistance":1000},"pinNets":{"1":"V33","2":"GND_B"}}
    ],"firmware":null}});
    assert!(
        resolve_response(&draft.to_string(), &r, &p, &catalog).is_err(),
        "Deux références ambiguës ne doivent pas être fusionnées implicitement"
    );
    r.prompt = "Deux charges avec masse commune".into();
    let answer = resolve_response(&draft.to_string(), &r, &p, &catalog).unwrap();
    let changed = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: answer.commands,
        },
        &catalog,
    )
    .unwrap();
    let ground = changed.nets.iter().find(|n| n.name == "GND").unwrap();
    assert_eq!(ground.nodes.len(), 4);
    assert_eq!(changed.nets.len(), 3);
    let mut single = dangling_led();
    single["circuit"]["components"][0]["pinNets"]["2"] = json!("GND_PWR");
    single["circuit"]["components"][2]["pinNets"]["2"] = json!("GND_PWR");
    r.prompt = "Un témoin".into();
    let answer = resolve_response(&single.to_string(), &r, &p, &catalog).unwrap();
    let changed = apply_batch(
        &p,
        &CommandBatch {
            expected_revision: p.revision,
            commands: answer.commands,
        },
        &catalog,
    )
    .unwrap();
    assert_eq!(
        changed
            .nets
            .iter()
            .find(|n| n.name == "GND")
            .unwrap()
            .nodes
            .len(),
        2
    );
}

#[test]
fn led_search_does_not_confuse_oled_displays_or_negated_programs_with_the_requested_parts() {
    let (catalog, p) = fixture();
    let context = crate::assistant_prompt::build_context(
        "Crée un témoin LED 5 V, seuil 2 V, résistance série. Pas de programme.",
        &p,
        &catalog,
    );
    let details = context["catalogDetails"].as_array().unwrap();
    assert!(details.iter().any(|d| d["id"] == "led"));
    assert!(
        details
            .iter()
            .all(|d| !d["id"].as_str().unwrap().contains("oled"))
    );
    assert!(
        details
            .iter()
            .all(|d| !d["id"].as_str().unwrap().starts_with("header-"))
    );
}

#[test]
fn a_requested_mcu_decoupler_is_repaired_only_toward_its_actual_supply_rail() {
    let (catalog, p) = fixture();
    let r = AssistantRequest {
        prompt: "ESP32 avec LED 330 Ω et condensateur de découplage".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    assert!(crate::assistant_prompt::decoupling_requested(&r.prompt));
    assert!(!crate::assistant_prompt::decoupling_requested(
        "Sans condensateur de découplage"
    ));
    let draft = json!({"action":"propose","summary":"Je propose le montage.","commands":[],"circuit":{"board":{"name":"Découplage","width":120,"height":90},"components":[
        {"alias":"$V","definitionId":"supply-dc","values":{"voltage":3.3},"pinNets":{"1":"PWR","2":"GND"}},
        {"alias":"$M","definitionId":"esp32-devkit","values":{},"pinNets":{"3V3 [1]":"PWR","GND [14]":"GND","IO23 [21]":"GPIO"}},
        {"alias":"$R","definitionId":"resistor","values":{"resistance":330},"pinNets":{"1":"GPIO","2":"LED_A"}},
        {"alias":"$D","definitionId":"led","values":{"forwardVoltage":2},"pinNets":{"1":"LED_A","2":"GND"}},
        {"alias":"$C","definitionId":"capacitor","values":{"capacitance":1e-7},"pinNets":{"1":"GPIO","2":"GND"}}
    ],"firmware":"void setup() {}\nvoid loop() {}\n"}});
    assert!(
        resolve_response(&draft.to_string(), &r, &p, &catalog)
            .unwrap_err()
            .starts_with("DECOUPLING: ")
    );
    let repair =
        crate::assistant_repair::PinNetRepair::for_decoupling(&draft.to_string(), &catalog)
            .unwrap();
    assert_eq!(
        repair.schema()["oneOf"][0]["properties"]["repairs"]["maxItems"],
        1
    );
    assert_eq!(
        repair.schema()["oneOf"][0]["properties"]["repairs"]["items"]["oneOf"][0]["properties"]["net"]
            ["enum"],
        json!(["PWR"])
    );
    let reply = json!({"action":"repair","repairs":[{"component":"$C","pin":"1","net":"PWR"}],"summary":"Je propose le découplage sur l’alimentation."});
    let corrected = repair.apply(&reply.to_string()).unwrap();
    let fixed: Value = serde_json::from_str(&corrected).unwrap();
    assert_eq!(fixed["circuit"]["firmware"], draft["circuit"]["firmware"]);
    resolve_response(&corrected, &r, &p, &catalog).unwrap();
    let mut invalid = reply;
    invalid["repairs"][0]["net"] = json!("GND");
    assert!(repair.apply(&invalid.to_string()).is_err());
}

#[test]
fn requested_nominal_power_is_bound_in_the_schema_and_checked_independently_of_dissipation() {
    use crate::assistant_prompt::{
        constrain_creation_schema, minimum_resistor_power, request_context, response_schema,
    };
    assert_eq!(
        minimum_resistor_power("une résistance série avec au moins 0,125 W"),
        Some(0.125)
    );
    assert_eq!(
        minimum_resistor_power("un resistor at least 125mW"),
        Some(0.125)
    );
    assert_eq!(
        minimum_resistor_power("une résistance et un régulateur au moins 5 W"),
        None
    );
    let (catalog, p) = fixture();
    let r = AssistantRequest {
        prompt: "Témoin LED, résistance avec au moins 0,125 W".into(),
        mode: AssistantMode::Design,
        target: AssistantTarget::NewBoard,
        history: vec![],
        view: None,
        selected: None,
    };
    let profiles = vec![catalog.iter().find(|d| d.id == "resistor").unwrap().clone()];
    let context = request_context(&r, &p, &profiles, 20);
    let schema =
        constrain_creation_schema(response_schema(r.mode, r.target).unwrap(), &r, &context);
    for variant in schema["oneOf"][2]["properties"]["circuit"]["properties"]["components"]["items"]
        ["oneOf"]
        .as_array()
        .unwrap()
    {
        let ratings = variant["properties"]["values"]["properties"]["ratedPower"]["enum"]
            .as_array()
            .unwrap();
        assert!(ratings.iter().all(|v| v.as_f64().unwrap() >= 0.125));
    }
    let mut draft = dangling_led();
    draft["circuit"]["components"][0]["pinNets"]["2"] = json!("GND");
    draft["circuit"]["components"][1]["values"]["ratedPower"] = json!(0.03125);
    assert!(
        resolve_response(&draft.to_string(), &r, &p, &catalog)
            .unwrap_err()
            .contains("calibre minimal")
    );
    draft["circuit"]["components"][1]["values"]["ratedPower"] = json!(0.125);
    resolve_response(&draft.to_string(), &r, &p, &catalog).unwrap();
}
