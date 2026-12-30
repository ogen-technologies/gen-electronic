//! A family drawing can define the chosen model without identifying the user's part.
use super::{VISHAY, datum, parameter};
use crate::*;

const SERIES: &str =
    "Vishay 28372, séries IEC 60063 · https://www.vishay.com/docs/28372/e-series.pdf";
const ZENER: &str =
    "Vishay 85604, famille BZX55C, p. 2 · https://www.vishay.com/docs/85604/bzx55.pdf";
const AB38T: &str = "Abracon AB38T-32.768KHZ · https://abracon.com/Resonators/AB38T.pdf";
const PICO: &str = "Raspberry Pi Pico, dessin du PCB Rev3 · https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf";
const PH: &str =
    "JST PH, dessin de l’embase verticale · https://www.jst-mfg.com/product/pdf/eng/ePH.pdf";
const XH: &str =
    "JST XH, dessin de l’embase verticale · https://www.jst-mfg.com/product/pdf/eng/eXH.pdf";

fn family_value(
    q: &str,
    unit: &str,
    v: f64,
    limits: Option<(f64, f64)>,
    source: &str,
    conditions: &str,
) -> DatasheetDatum {
    let mut d = datum(q, unit, v, limits, source, conditions);
    d.basis = Some(DatumBasis::Family);
    d
}

fn initial(d: &ComponentDefinition, key: &str) -> Option<f64> {
    d.parameters
        .iter()
        .find(|p| p.key == key)
        .map(|p| p.initial)
}

fn preferred_value(d: &ComponentDefinition) -> Option<DatasheetDatum> {
    let (key, unit, quantity) = match d.kind.as_str() {
        "resistor" => ("resistance", "Ω", "Résistance nominale E24"),
        "capacitor" => ("capacitance", "F", "Capacité nominale E24"),
        _ => return None,
    };
    let v = initial(d, key)?;
    if v <= 0. {
        return None;
    }
    const E24: [u8; 24] = [
        10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82,
        91,
    ];
    let decades = v.log10().floor() as i32;
    // Check adjacent decades as decimal powers can round on either side of an integer.
    if !(decades - 1..=decades + 1).any(|e| {
        E24.iter()
            .any(|m| (f64::from(*m) * 10_f64.powi(e - 1) / v - 1.).abs() < 1e-9)
    }) {
        return None;
    }
    let mut result = datum(
        quantity,
        unit,
        v,
        None,
        SERIES,
        "Valeur préférentielle de la définition initiale. La série E24 ne spécifie ni la tolérance de la pièce ni sa tenue en puissance ou en tension.",
    );
    result.basis = Some(DatumBasis::PreferredValue);
    Some(result)
}

/// Body nominal and limits, followed by the three independent reflow land-pattern dimensions.
struct ChipSize {
    code: &'static str,
    dimensions: [(f64, f64, f64); 3],
    gap: f64,
    land_length: f64,
    land_width: f64,
}
const CHIPS: [ChipSize; 3] = [
    ChipSize {
        code: "0603",
        dimensions: [(1.55, 1.50, 1.65), (0.85, 0.75, 0.95), (0.45, 0.40, 0.50)],
        gap: 0.75,
        land_length: 0.75,
        land_width: 1.00,
    },
    ChipSize {
        code: "0805",
        dimensions: [(2.0, 1.9, 2.2), (1.25, 1.10, 1.40), (0.5, 0.4, 0.6)],
        gap: 1.0,
        land_length: 0.95,
        land_width: 1.45,
    },
    ChipSize {
        code: "1206",
        dimensions: [(3.2, 3.0, 3.3), (1.6, 1.45, 1.75), (0.55, 0.50, 0.60)],
        gap: 1.50,
        land_length: 1.05,
        land_width: 1.80,
    },
];
fn chip_resistor(d: &mut ComponentDefinition, size: &ChipSize) {
    d.width = size.dimensions[0].0;
    d.depth = size.dimensions[1].0;
    d.height = size.dimensions[2].0;
    d.package_name = format!(
        "{} impérial · géométrie de famille CRCW e3, refusion",
        size.code
    );
    for pin in &mut d.pins {
        pin.x = pin.x.signum() * (size.gap + size.land_length) / 2.;
        pin.pad = Some(PadGeometry {
            width: size.land_length,
            height: size.land_width,
            shape: "rect".into(),
            drill: None,
        });
    }
    let p = d.package.as_mut().unwrap();
    for (q, (v, lo, hi)) in ["Longueur du corps", "Largeur du corps", "Hauteur du corps"]
        .into_iter()
        .zip(size.dimensions)
    {
        p.data.push(family_value(q,"mm",v,Some((lo,hi)),VISHAY,"Enveloppe de la famille retenue pour dessiner le modèle. La référence commerciale du composant générique reste libre."));
    }
    p.data.push(family_value(
        "Écart entre les bords intérieurs des pastilles",
        "mm",
        size.gap,
        None,
        VISHAY,
        "Implantation de refusion utilisée par la vue PCB et l’export KiCad.",
    ));
}

// BZX55C at 5 mA and 25 °C. Columns: minimum, nominal and maximum Vz,
// maximum small-signal impedance (ohms), and temperature-coefficient limits (%/K).
const ZENER_ROWS: [[f64; 6]; 21] = [
    [2.28, 2.4, 2.56, 85., -0.09, -0.06],
    [2.5, 2.7, 2.9, 85., -0.09, -0.06],
    [2.8, 3., 3.2, 85., -0.08, -0.05],
    [3.1, 3.3, 3.5, 85., -0.08, -0.05],
    [3.4, 3.6, 3.8, 85., -0.08, -0.05],
    [3.7, 3.9, 4.1, 85., -0.08, -0.05],
    [4., 4.3, 4.6, 75., -0.06, -0.03],
    [4.4, 4.7, 5., 60., -0.05, 0.02],
    [4.8, 5.1, 5.4, 35., -0.02, 0.02],
    [5.2, 5.6, 6., 25., -0.05, 0.05],
    [5.8, 6.2, 6.6, 10., 0.03, 0.06],
    [6.4, 6.8, 7.2, 8., 0.03, 0.07],
    [7., 7.5, 7.9, 7., 0.03, 0.07],
    [7.7, 8.2, 8.7, 7., 0.03, 0.08],
    [8.5, 9.1, 9.6, 10., 0.03, 0.09],
    [9.4, 10., 10.6, 15., 0.03, 0.1],
    [11.4, 12., 12.7, 20., 0.03, 0.11],
    [13.8, 15., 15.6, 30., 0.03, 0.11],
    [16.8, 18., 19.1, 50., 0.03, 0.11],
    [22.8, 24., 25.6, 80., 0.04, 0.12],
    [31., 33., 35., 80., 0.04, 0.12],
];
fn zener(d: &mut ComponentDefinition) {
    let Some([lo, v, hi, rz, min_tc, max_tc]) = ZENER_ROWS
        .iter()
        .copied()
        .find(|row| Some(row[1]) == initial(d, "breakdownVoltage"))
    else {
        return;
    };
    if let Some(p) = d
        .parameters
        .iter_mut()
        .find(|p| p.key == "dynamicResistance")
    {
        p.initial = rz;
        p.label = "Résistance dynamique inverse au courant d’essai".into();
    }
    d.parameters.extend([
        parameter(
            "breakdownTestCurrent",
            "Courant d’essai inverse",
            "A",
            0.005,
            0.00001,
            0.1,
        ),
        parameter(
            "breakdownTempco",
            "Dérive de Vz au courant d’essai",
            "%/K",
            (min_tc + max_tc) / 2.,
            -1.,
            1.,
        ),
        parameter(
            "forwardResistance",
            "Résistance dynamique directe estimée",
            "Ω",
            5.,
            0.01,
            1000.,
        ),
    ]);
    d.description="Avalanche calée sur la famille BZX55C à 5 mA. La pente inverse est réglée à la borne haute de la fiche et la dérive thermique au milieu de l’intervalle publié. Le coude sous le courant d’essai et la branche directe sont des approximations.".into();
    let p = d.package.as_mut().unwrap();
    p.data.push(family_value(
        "Tension Zener au courant d’essai",
        "V",
        v,
        Some((lo, hi)),
        ZENER,
        "25 °C, courant inverse de 5 mA, série C.",
    ));
    p.data.push(family_value(
        "Impédance dynamique maximale",
        "Ω",
        rz,
        None,
        ZENER,
        "À 5 mA et 1 kHz. Cette limite sert de pente au modèle quasi-statique.",
    ));
}

pub(super) fn characterize(d: &mut ComponentDefinition) {
    if let Some(point) = preferred_value(d) {
        d.package.as_mut().unwrap().data.push(point);
    }
    if let Some(size) = CHIPS
        .iter()
        .find(|size| d.kind == "resistor" && d.package_name.starts_with(size.code))
    {
        chip_resistor(d, size);
    }
    if d.kind == "zener" {
        zener(d);
    }
    let p = d.package.as_mut().unwrap();
    if d.id == "raspberry-pi-pico" {
        p.manufacturer_part = Some("Raspberry Pi Pico Rev3".into());
        for (what, v) in [
            ("Longueur du PCB", 51.),
            ("Largeur du PCB", 21.),
            ("Épaisseur du PCB", 1.),
            ("Pas des 40 broches", 2.54),
            ("Perçage des broches sur le module", 1.),
        ] {
            p.data.push(datum(
                what,
                "mm",
                v,
                None,
                PICO,
                "Dessin de la carte Pico d’origine, hors débord du connecteur micro-USB.",
            ));
        }
    }
    if d.id.starts_with("wire-ph-") || d.id.starts_with("wire-xh-") {
        let (pitch, source) = if d.id.starts_with("wire-ph-") {
            (2., PH)
        } else {
            (2.5, XH)
        };
        p.family = "shrouded-header".into();
        p.data.push(family_value("Pas entre contacts","mm",pitch,None,source,"Entraxe de l’embase de la famille. La référence et la tenue en courant du connecteur monté sont à identifier."));
    }
    if d.id == "crystal-32768hz" {
        p.family = "watch-crystal".into();
        d.width = 3.2;
        d.depth = 3.2;
        d.height = 8.3;
        d.package_name = "Capsule cylindrique verticale · profil AB38T".into();
        p.data.push(family_value("Capacité de charge de spécification","pF",12.5,None,AB38T,"Fréquence de 32,768 kHz spécifiée avec cette charge externe. Elle ne figure pas automatiquement dans le circuit."));
        p.data.push(family_value("Résistance motionnelle maximale","Ω",30000.,None,AB38T,"La borne de la famille est utilisée comme valeur initiale. Caractéristique électrique à 25 °C."));
        for (quantity, unit, value, limits, conditions) in [
            (
                "Capacité motionnelle",
                "fF",
                3.5,
                None,
                "Valeur typique de la branche série.",
            ),
            (
                "Capacité parallèle",
                "pF",
                1.6,
                None,
                "Valeur typique du boîtier.",
            ),
            (
                "Entraxe des fils à la sortie du boîtier",
                "mm",
                0.8,
                Some((0.5, 1.1)),
                "Dessin mécanique p. 3. Les fils du modèle sont écartés vers les perçages au pas de 2,54 mm.",
            ),
            (
                "Coefficient quadratique de fréquence",
                "ppm/K²",
                -0.035,
                Some((-0.045, -0.025)),
                "Autour de la température d’inversion typique de 25 °C.",
            ),
        ] {
            p.data.push(family_value(
                quantity, unit, value, limits, AB38T, conditions,
            ));
        }
        for param in &mut d.parameters {
            match param.key.as_str() {
                "frequency" => param.label = "Fréquence à la charge spécifiée".into(),
                "motionalResistance" => {
                    param.initial = 30000.;
                    param.label = "Résistance motionnelle à 25 °C".into();
                }
                "motionalCapacitance" => {
                    param.initial = 3.5e-15;
                    param.label = "Capacité motionnelle".into();
                }
                "parallelCapacitance" => {
                    param.initial = 1.6e-12;
                    param.label = "Capacité parallèle du boîtier".into();
                }
                _ => {}
            }
        }
        d.parameters.push(parameter(
            "specifiedLoadCapacitance",
            "Capacité de charge de spécification",
            "F",
            12.5e-12,
            1e-13,
            1e-9,
        ));
        d.parameters.push(parameter(
            "frequencyCurvature",
            "Dérive quadratique autour de 25 °C",
            "ppm/K²",
            -0.035,
            -0.1,
            0.,
        ));
        d.description="Quartz d’horlogerie modélisé par une branche motionnelle RLC et une capacité parallèle. La résonance série est déduite de la fréquence sous charge. Les capacités parasites du montage se câblent séparément.".into();
    }
}
