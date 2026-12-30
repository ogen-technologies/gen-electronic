//! Freeze package identity and pad geometry in every newly inserted definition.
use crate::{catalog, *};
mod references;

fn family(d: &ComponentDefinition, smd: bool) -> &str {
    let id = d.id.as_str();
    match d.kind.as_str() {
        "resistor" if id.starts_with("power-") || id == "resistor-power" => "cement",
        "resistor" if smd => "chip-resistor",
        "resistor" => "axial-resistor",
        "capacitor" if smd => "mlcc",
        "capacitor" if id.starts_with("electrolytic") || id.starts_with("supercapacitor") => {
            "radial-can"
        }
        "capacitor" if id.starts_with("film-") => "radial-film",
        "capacitor" => "radial-disc",
        "diode" | "zener" | "tvs" => {
            if smd {
                "chip-diode"
            } else {
                "axial-diode"
            }
        }
        "mcu" if id == "esp32-devkit" => "devkitc-v4",
        "mosfet" => "to220",
        "bjt" => "transistor",
        "timer" | "opto" if d.pins.iter().any(|p| p.y != 0.) => "dip",
        "regulator" if d.height > 10. => "to220-regulator",
        "inductor" => "wound-inductor",
        "relay" => "sealed-relay",
        "buck" => "buck-pcb",
        "crystal" => "quartz-can",
        "connector" if id.starts_with("header-") => "pin-header",
        _ if id == "raspberry-pi-pico" || id.starts_with("breakout-") => "module-pcb",
        _ if d.package_name.starts_with("LGA") => "lga",
        _ if ["SOIC", "SO16", "MSOP", "VSSOP"]
            .iter()
            .any(|p| d.package_name.starts_with(p)) =>
        {
            "gull-wing"
        }
        _ if d.package_name.starts_with("DIP") && !d.kind.starts_with("switch") => "dip",
        k => k,
    }
}
fn datum(
    q: &str,
    unit: &str,
    nominal: f64,
    limits: Option<(f64, f64)>,
    source: &str,
    conditions: &str,
) -> DatasheetDatum {
    DatasheetDatum {
        basis: None,
        quantity: q.into(),
        unit: unit.into(),
        nominal,
        minimum: limits.map(|v| v.0),
        maximum: limits.map(|v| v.1),
        source: source.into(),
        conditions: conditions.into(),
    }
}
pub fn parameter(
    key: &str,
    label: &str,
    unit: &str,
    initial: f64,
    min: f64,
    max: f64,
) -> ParameterSpec {
    ParameterSpec {
        key: key.into(),
        label: label.into(),
        unit: unit.into(),
        initial,
        min,
        max,
    }
}
const VISHAY: &str =
    "Vishay 20035, rév. 14-04-2026, pp. 1 et 11 · https://www.vishay.com/docs/20035/dcrcwe3.pdf";
const ESP: &str = "Espressif ESP32-DevKitC V4 Dimensions, feuille 1 · https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_dimensions.pdf";
const TI: &str = "Texas Instruments SLLSE11H, §§6–8, dessin D0008A · https://www.ti.com/lit/ds/symlink/sn65hvd72.pdf";

pub fn populate(items: &mut Vec<ComponentDefinition>) {
    for d in items.iter_mut() {
        let smd = catalog::is_smd(d);
        let family = family(d, smd).to_owned();
        let mut profile = PackageProfile {
            family: family.clone(),
            surface_mount: smd,
            standoff_mm: if smd { 0.04 } else { 0.5 },
            manufacturer_part: None,
            data: vec![],
        };
        for i in 0..d.pins.len() {
            if d.pins[i].pad.is_some() {
                continue;
            }
            let pin = &d.pins[i];
            let pitch = d
                .pins
                .iter()
                .filter(|p| p.id != pin.id)
                .map(|p| (pin.x - p.x).hypot(pin.y - p.y))
                .fold(f64::INFINITY, f64::min);
            let mut pad = catalog::pad_geometry(d, pin);
            if smd {
                if d.pins.len() == 2 {
                    pad.width = (d.width * 0.4).clamp(0.3, 2.);
                    pad.height = d.depth;
                } else {
                    pad.width = if family == "lga" { 0.5 } else { 1.4 };
                    pad.height = (pitch * 0.55).clamp(0.20, 0.8);
                }
            } else if pitch < 2. {
                pad.width = (pitch * 0.72).min(1.7);
                pad.height = pad.width;
                pad.drill = Some((pad.width * 0.48).min(0.8));
            }
            d.pins[i].pad = Some(pad);
        }
        if family == "devkitc-v4" {
            d.source = ESP.into();
            d.package_name = "ESP32-DevKitC V4 · empreinte à deux rangées".into();
            profile.manufacturer_part = Some("ESP32-DevKitC V4".into());
            for (q, v) in [
                ("Largeur du PCB", 27.94),
                ("Longueur du PCB", 48.26),
                ("Entraxe des rangées", 25.4),
                ("Pas des broches", 2.54),
                ("Déport de l’antenne", 6.04),
            ] {
                profile.data.push(datum(
                    q,
                    "mm",
                    v,
                    None,
                    ESP,
                    "Vue de dessus, antenne côté 3V3 / GND.",
                ));
            }
            d.width = 27.94;
            d.depth = 54.30;
        }
        if d.id == "sn65hvd72-smd" {
            d.parameters.push(parameter(
                "receiverRising",
                "Seuil différentiel montant",
                "V",
                -0.070,
                -0.2,
                0.,
            ));
            d.parameters.push(parameter(
                "receiverFalling",
                "Seuil différentiel descendant",
                "V",
                -0.150,
                -0.3,
                0.,
            ));
            profile.manufacturer_part = Some("SN65HVD72D".into());
            d.width = 3.9;
            d.depth = 4.9;
            profile.data.push(datum(
                "Hystérésis différentielle",
                "mV",
                80.,
                Some((50., 80.)),
                TI,
                "50 mV minimum, 80 mV typique. Aucune borne supérieure spécifiée.",
            ));
            profile.data.last_mut().unwrap().maximum = None;
            profile.data.push(datum(
                "Débit maximal",
                "kbit/s",
                250.,
                None,
                TI,
                "Variante HVD72, pas les versions 75 et 78.",
            ));
        }
        if family == "axial-resistor" {
            d.parameters.push(parameter(
                "tolerance",
                "Tolérance de résistance",
                "%",
                5.,
                0.05,
                20.,
            ));
        }
        if family == "mlcc" {
            d.parameters.push(parameter(
                "biasLoss",
                "Perte de capacité différentielle à la tension nominale",
                "%",
                0.,
                0.,
                95.,
            ));
        }
        if family == "to220" {
            d.parameters.push(parameter(
                "ratedGateVoltage",
                "Tension de grille de référence estimée",
                "V",
                if d.id.contains("standard") { 10. } else { 3.3 },
                1.,
                25.,
            ));
            d.parameters.push(parameter(
                "gateCapacitance",
                "Capacité de grille équivalente estimée",
                "F",
                1e-9,
                0.,
                1e-5,
            ));
        }
        if d.kind == "battery" {
            d.parameters.push(parameter(
                "polarizationResistance",
                "Résistance de polarisation",
                "Ω",
                0.,
                0.,
                100.,
            ));
            d.parameters.push(parameter(
                "polarizationTime",
                "Constante de relaxation",
                "s",
                10.,
                0.001,
                86400.,
            ));
        }
        d.package = Some(profile);
        crate::peripherals::configure(d);
        references::characterize(d);
    }
    if let Some(base) = items.iter().find(|d| d.id == "motor") {
        const REF: &str =
            "Pololu #998, spécifications à 6 V · https://www.pololu.com/product/998/specs";
        let mut d = base.clone();
        d.id = "pololu-998-hp-6v".into();
        d.name = "Pololu 998 · motoréducteur 51,45:1".into();
        d.source = REF.into();
        d.package_name = "Motoréducteur câblé · implantation de raccordement générique".into();
        d.description="Vitesse et courant à vide, courant et couple de blocage extrapolé à 6 V repris de Pololu. Modèle équivalent ramené à l’arbre de sortie. Inductance, inertie et thermique estimées.".into();
        d.width = 34.;
        d.height = 12.;
        d.depth = 10.;
        let rpm = 590.;
        let speed = rpm * std::f64::consts::TAU / 60.;
        let r = 6. / 1.6;
        let kt = 0.86 * 0.0980665 / 1.6;
        let ke = (6. - r * 0.1) / speed;
        for p in &mut d.parameters {
            match p.key.as_str() {
                "motorConstant" => p.initial = ke,
                "resistance" => p.initial = r,
                "friction" => p.initial = kt * 0.1 / speed,
                "voltageRating" => p.initial = 6.,
                "loadTorque" => p.initial = 0.,
                _ => {}
            }
        }
        d.parameters.push(parameter(
            "shaftTorqueConstant",
            "Couple effectif à la sortie",
            "N·m/A",
            kt,
            1e-6,
            10.,
        ));
        let p = d.package.as_mut().unwrap();
        p.family = "micro-gearmotor".into();
        p.manufacturer_part = Some("Pololu #998".into());
        for (q, u, v, conditions) in [
            ("Vitesse à vide", "tr/min", 590., "6 V, valeur typique"),
            (
                "Courant à vide",
                "A",
                0.10,
                "6 V, typique, dispersion indiquée ±50 %",
            ),
            (
                "Courant de blocage",
                "A",
                1.6,
                "6 V, extrapolation du constructeur",
            ),
            (
                "Couple de blocage",
                "kgf·cm",
                0.86,
                "6 V, extrapolation du constructeur",
            ),
            ("Rapport de réduction", "", 51.45, "Boîte du modèle HP 50:1"),
        ] {
            p.data.push(datum(q, u, v, None, REF, conditions));
        }
        items.push(d);
    }
    if let Some(base) = items.iter().find(|d| d.id == "battery-alkaline-aa") {
        const E91: &str =
            "Energizer E91NA0426, p. 1 · https://data.energizer.com/pdfs/E91NA0426.pdf";
        let mut d = base.clone();
        d.id = "energizer-e91-aa".into();
        d.name = "Energizer E91 · pile AA alcaline".into();
        d.source = E91.into();
        d.description="Pile AA avec support générique. Le modèle ajuste la résistance effective avec la charge restante à partir des décharges continues publiées à 21 °C jusqu’à 0,8 V. La courbe à vide, le réservoir de charge et la relaxation restent estimés.".into();
        for p in &mut d.parameters {
            match p.key.as_str() {
                "internalResistance" => p.initial = 0.15,
                "polarizationResistance" => p.initial = 0.075,
                "emptyVoltage" => p.initial = 0.8,
                "capacity" => p.initial = 10800.,
                _ => {}
            }
        }
        d.parameters.extend([
            parameter(
                "midpointVoltage",
                "Tension à vide estimée à 50 %",
                "V",
                1.3,
                0.8,
                1.6,
            ),
            parameter(
                "depletionResistanceLow",
                "Surcroît résistif à 13,3 % de charge",
                "Ω",
                4. / 3. - 0.225,
                0.,
                20.,
            ),
            parameter(
                "depletionResistanceMid",
                "Surcroît résistif à 46,7 % de charge",
                "Ω",
                14. / 15. - 0.225,
                0.,
                20.,
            ),
        ]);
        let p = d.package.as_mut().unwrap();
        p.manufacturer_part = Some("Energizer E91".into());
        p.data.push(datum(
            "Tension nominale",
            "V",
            1.5,
            None,
            E91,
            "Pile alcaline Zn/MnO₂",
        ));
        for (current, capacity) in [(25, 2900.), (100, 2600.), (250, 2100.), (500, 1600.)] {
            p.data.push(datum(&format!("Capacité délivrée à {current} mA"),"mAh",capacity,None,E91,
                "Lecture graphique arrondie, jusqu’à 0,8 V à 21 °C sous courant continu. Les points 25, 100 et 500 mA servent au réglage, celui à 250 mA au contrôle."));
        }
        // Only bounds are published. Do not attribute a fitted midpoint to the manufacturer.
        for (q, v) in [
            ("Résistance interne à neuf, borne inférieure", 150.),
            ("Résistance interne à neuf, borne supérieure", 300.),
        ] {
            p.data.push(datum(
                q,
                "mΩ",
                v,
                None,
                E91,
                "Référence fabricant à neuf. Le partage R0/Rp reste une hypothèse.",
            ));
        }
        items.push(d);
    }
    if let Some(base) = items.iter().find(|d| d.id == "resistor-0603-10000ohm-smd") {
        let mut d = base.clone();
        d.id = "vishay-crcw0603-10k-1pct-smd".into();
        d.name = "Vishay CRCW0603 · 10 kΩ ±1 %".into();
        d.width = 1.55;
        d.depth = 0.85;
        d.height = 0.45;
        d.package_name = "Vishay D11/CRCW0603 e3 · refusion".into();
        d.source = VISHAY.into();
        if let Some(power) = d.parameters.iter_mut().find(|s| s.key == "ratedPower") {
            power.initial = 0.125;
        }
        d.parameters.push(parameter(
            "tolerance",
            "Tolérance de résistance",
            "%",
            1.,
            0.05,
            20.,
        ));
        let p = d.package.as_mut().unwrap();
        p.manufacturer_part = Some("CRCW060310K0FKEA".into());
        p.data.clear();
        p.data.push(datum("Dissipation assignée P70","W",0.125,None,VISHAY,"À 70 °C ambiants, sous les conditions de montage et la température maximale de film indiquées par Vishay."));
        for (q, n, lo, hi) in [
            ("Longueur", 1.55, 1.50, 1.65),
            ("Largeur", 0.85, 0.75, 0.95),
            ("Hauteur", 0.45, 0.40, 0.50),
        ] {
            p.data.push(datum(
                q,
                "mm",
                n,
                Some((lo, hi)),
                VISHAY,
                "Dimensions du corps D11, avant montage.",
            ));
        }
        for (i, pin) in d.pins.iter_mut().enumerate() {
            pin.x = if i == 0 { -0.75 } else { 0.75 };
            pin.pad = Some(PadGeometry {
                width: 0.75,
                height: 1.,
                drill: None,
                shape: "rect".into(),
            });
        }
        d.qualification = Some(ComponentEvidence {
            footprint: Some(ModelEvidence {
                level: EvidenceLevel::Datasheet,
                reference: VISHAY.into(),
                conditions: "Pastilles de refusion D11, G=0,75 mm, Y=0,75 mm, X=1 mm.".into(),
                unit: "mm".into(),
                range: ParameterRange {
                    minimum: 0.75,
                    maximum: 2.25,
                },
                parameters: Default::default(),
                model_revision: crate::qualification::model_revision(&d, "footprint"),
                maximum_error: None,
            }),
            electrical: None,
            thermal: None,
            mechanical: None,
        });
        items.push(d);
    }
}
