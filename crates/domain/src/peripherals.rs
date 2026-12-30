//! Pin orders are functional (supply, ground, SDA, SCL, analog inputs/straps).
//! Values in pin lists are always the pad numbers in the frozen footprint.
use crate::{package::parameter, *};
pub fn pins(k: &str) -> Option<&'static [&'static str]> {
    Some(match k {
        "hc595" => &[
            "16", "8", "14", "11", "12", "10", "13", "15", "1", "2", "3", "4", "5", "6", "7", "9",
        ],
        "ads1115" => &["8", "3", "9", "10", "4", "5", "6", "7", "1", "2"],
        "ads1115_module" => &["1", "2", "4", "3", "7", "8", "9", "10", "5", "6"],
        "ina219" => &["4", "3", "6", "5", "1", "2", "7", "8"],
        "ina219_module" => &["1", "2", "4", "3", "5", "6"],
        "ds3231" => &["2", "13", "15", "16", "14", "3", "1", "4"],
        "ds3231_module" => &["1", "2", "4", "3", "7", "5", "6"],
        "bme280" => &["8", "1", "3", "4", "2", "7", "6", "5"],
        "bme280_module" => &["1", "2", "4", "3", "5", "6"],
        _ => return None,
    })
}
pub fn configure(d: &mut ComponentDefinition) {
    let kind = match d.id.as_str() {
        "ic-74hc595" => "hc595",
        "ic-ads1115-smd" => "ads1115",
        "ic-ina219-smd" => "ina219",
        "ic-ds3231-smd" => "ds3231",
        "sensor-bme280-smd" => "bme280",
        "breakout-ads1115" => "ads1115_module",
        "breakout-ina219" => "ina219_module",
        "breakout-ds3231" => "ds3231_module",
        "breakout-bme280" => "bme280_module",
        _ if d.kind == "crystal" => "crystal",
        _ => return,
    };
    d.kind = kind.into();
    d.electrical_model = "functional".into();
    let desc = match kind {
        "hc595" => {
            "Registres à décalage et de sortie sur fronts montants, remise à zéro et sorties trois états. Délais de propagation idéalisés."
        }
        k if k.starts_with("ads1115") => {
            "CAN 16 bits I²C. Entrées différentielles ou simples, gain, cadence et conversions uniques ou continues. Sortie ALERT non simulée."
        }
        k if k.starts_with("ina219") => {
            "Mesure I²C de la tension de shunt et de bus, courant et puissance calibrés. Bande passante et moyennage idéalisés."
        }
        k if k.starts_with("bme280") => {
            "Pression, hygrométrie et température sur I²C. Coefficients synthétiques compatibles avec la compensation Bosch. Le port SPI et le filtrage interne sont hors modèle."
        }
        k if k.starts_with("ds3231") => {
            "Horloge et calendrier BCD au temps virtuel, température au quart de degré. Sorties d’alarme et d’onde carrée hors modèle."
        }
        _ => {
            "Résonateur passif Butterworth–Van Dyke. Fréquence de résonance série, branche motionnelle RLC et capacité parallèle. Paramètres estimés et éditables."
        }
    };
    d.description = desc.into();
    if kind == "ic-ina219-smd" || kind == "ina219" {
        d.package_name = "SOT-23-8 DCN · pastilles estimées".into();
        d.width = 1.6;
        d.depth = 2.9;
        d.height = 1.1;
        for pin in &mut d.pins {
            pin.x = pin.x.signum() * 1.35;
            if let Some(pad) = &mut pin.pad {
                pad.width = 0.75;
                pad.height = 0.38;
            }
        }
    }
    if let Some(package) = &mut d.package {
        let (part, quantity, unit, n, source, cond) = match kind {
            "hc595" => (
                "SN74HC595N",
                "Longueur nominale du PDIP",
                "mm",
                19.31,
                "TI SCLS041J, p. 1 · https://www.ti.com/lit/ds/symlink/sn74hc595.pdf",
                "Boîtier N à 16 broches",
            ),
            "ads1115" | "ads1115_module" => (
                "ADS1115",
                "Cadence maximale",
                "S/s",
                860.,
                "TI SBAS444E, registre Config · https://www.ti.com/lit/ds/symlink/ads1115.pdf",
                "DR = 111",
            ),
            "ina219" | "ina219_module" => (
                "INA219",
                "Quantum de tension de shunt",
                "µV",
                10.,
                "TI SBOS448G, §8.6 · https://www.ti.com/lit/ds/symlink/ina219.pdf",
                "Valeur signée du registre 01h",
            ),
            "ds3231" | "ds3231_module" => (
                "DS3231",
                "Quantum de température",
                "°C",
                0.25,
                "Analog Devices DS3231, registres 11h–12h · https://www.analog.com/media/en/technical-documentation/data-sheets/DS3231.pdf",
                "Complément à deux",
            ),
            "bme280" | "bme280_module" => (
                "BME280",
                "Identifiant de puce",
                "",
                96.,
                "Bosch BST-BME280-DS002, §5 · https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bme280-ds002.pdf",
                "Registre D0h en lecture",
            ),
            _ => ("", "", "", 0., "", ""),
        };
        if !part.is_empty() {
            if !kind.ends_with("_module") {
                package.manufacturer_part = Some(part.into());
            }
            package.data.push(DatasheetDatum {
                basis: None,
                quantity: quantity.into(),
                unit: unit.into(),
                nominal: n,
                minimum: None,
                maximum: None,
                source: source.into(),
                conditions: cond.into(),
            });
        }
    }
    if kind == "hc595" {
        d.depth = 19.31;
    }
    if kind == "ina219_module" {
        d.parameters.push(parameter(
            "shuntResistance",
            "Shunt du module (estimé)",
            "Ω",
            0.1,
            0.0001,
            10.,
        ));
    }
    if kind.starts_with("bme280") {
        d.parameters.push(parameter(
            "pressure",
            "Pression absolue",
            "Pa",
            101325.,
            30000.,
            110000.,
        ));
        d.parameters.push(parameter(
            "humidity",
            "Humidité relative",
            "%",
            50.,
            0.,
            100.,
        ));
    }
    if kind == "crystal" {
        d.name = d.name.trim_end_matches(" · implantation").to_owned();
        if let Some(f) = d.parameters.iter_mut().find(|p| p.key == "frequency") {
            f.label = "Résonance série".into();
        } else {
            d.parameters.push(parameter(
                "frequency",
                "Résonance série",
                "Hz",
                16_000_000.,
                1000.,
                1e8,
            ));
        }
        let watch = d.parameters[0].initial < 100000.;
        d.parameters.extend([
            parameter(
                "motionalCapacitance",
                "Capacité motionnelle estimée",
                "F",
                if watch { 3e-15 } else { 12e-15 },
                1e-16,
                1e-11,
            ),
            parameter(
                "motionalResistance",
                "Résistance motionnelle estimée",
                "Ω",
                if watch { 35000. } else { 40. },
                1.,
                1e6,
            ),
            parameter(
                "parallelCapacitance",
                "Capacité parallèle estimée",
                "F",
                if watch { 1e-12 } else { 3e-12 },
                1e-14,
                1e-9,
            ),
        ]);
    }
}
pub fn family(k: &str) -> &str {
    k.strip_suffix("_module").unwrap_or(k)
}
pub fn supply_range(k: &str) -> (f64, f64) {
    match family(k) {
        "ads1115" => (2., 5.5),
        "ina219" => (3., 5.5),
        "ds3231" => (2.3, 5.5),
        "bme280" => (1.71, 3.6),
        _ => (2., 6.),
    }
}
