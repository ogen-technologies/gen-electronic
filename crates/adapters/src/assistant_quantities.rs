//! Electrical quantities and explicitly named two-terminal connections in an assistant brief.
use gen_domain::{AssistantRequest, AssistantRole};
use serde_json::{Value, json};
#[derive(Default)]
pub(crate) struct SeriesLed {
    pub supply: Option<f64>,
    pub forward: Option<f64>,
    pub resistance: Option<f64>,
}
impl SeriesLed {
    pub fn from_request(r: &AssistantRequest) -> Self {
        let mut result = Self::default();
        for turn in r
            .history
            .iter()
            .filter(|h| h.role == AssistantRole::User)
            .map(|h| h.content.as_str())
            .chain(std::iter::once(r.prompt.as_str()))
        {
            let mut text = String::new();
            let chars: Vec<_> = turn.to_lowercase().chars().collect();
            for (i, &c) in chars.iter().enumerate() {
                let decimal = matches!(c, ',' | '.')
                    && i > 0
                    && chars[i - 1].is_ascii_digit()
                    && chars.get(i + 1).is_some_and(char::is_ascii_digit);
                text.push(if decimal {
                    '.'
                } else if matches!(c, ',' | ';' | '.' | '\n') {
                    '|'
                } else {
                    c
                });
            }
            for clause in text.split('|') {
                let source = ["alimentation", "source", "supply", "entrée", "entree"]
                    .iter()
                    .any(|w| clause.contains(w));
                let diode = ["led", "forward", "directe", "seuil"]
                    .iter()
                    .any(|w| clause.contains(w));
                for (parameter, value) in literal_si(clause) {
                    match parameter {
                        "resistance" => result.resistance = Some(value),
                        "voltage" if source && !diode => result.supply = Some(value),
                        "voltage" if diode && !source => result.forward = Some(value),
                        _ => {}
                    }
                }
            }
        }
        result
    }
    pub fn parameter(&self, profile: &str) -> Option<(&'static str, f64)> {
        match profile {
            "led" => self.forward.map(|v| ("forwardVoltage", v)),
            "resistor" => self.resistance.map(|v| ("resistance", v)),
            "supply-dc" => self.supply.map(|v| ("voltage", v)),
            _ => None,
        }
    }
}

/// Explicit nominal values of a three-part DC divider or RC filter.
pub(crate) struct PassiveNominals {
    pub supply: f64,
    pub resistance: f64,
    pub capacitance: Option<f64>,
    named_lowpass: bool,
}

fn literal_si(brief: &str) -> Vec<(&'static str, f64)> {
    let text = brief.replace(',', ".").replace('−', "-");
    let words: Vec<_> = text
        .split(|c: char| !c.is_alphanumeric() && !matches!(c, '.' | '-'))
        .map(|w| w.trim_end_matches('.'))
        .filter(|w| !w.is_empty())
        .collect();
    let mut result = Vec::new();
    for (i, word) in words.iter().enumerate() {
        let end = word
            .find(|c: char| !c.is_ascii_digit() && !matches!(c, '.' | '-'))
            .unwrap_or(word.len());
        if let Ok(number) = word[..end].parse::<f64>() {
            let unit = if end == word.len() {
                words.get(i + 1).copied().unwrap_or("")
            } else {
                &word[end..]
            };
            let (parameter, scale) = match unit {
                "v" | "volt" | "volts" => ("voltage", 1.),
                "mv" => ("voltage", 1e-3),
                "ω" | "ohms" | "ohm" => ("resistance", 1.),
                "kω" | "kohms" | "kohm" => ("resistance", 1e3),
                "µf" | "μf" | "uf" => ("capacitance", 1e-6),
                "nf" => ("capacitance", 1e-9),
                "pf" => ("capacitance", 1e-12),
                _ => continue,
            };
            result.push((parameter, number * scale));
        }
    }
    result
}
impl PassiveNominals {
    pub fn parse(brief: &str, filter: bool) -> Option<Self> {
        let (_, after_source) = brief.split_once("source dc")?;
        let supply = literal_si(after_source)
            .into_iter()
            .next()
            .filter(|(key, _)| *key == "voltage")?
            .1;
        let all = literal_si(brief);
        let unique = |key| {
            let mut matches = all.iter().filter(|(k, _)| *k == key).map(|(_, v)| *v);
            let first = matches.next()?;
            (first > 0. && matches.all(|v| v == first)).then_some(first)
        };
        let states_connection = |names: &[&str], pairs: &[&str]| {
            names
                .iter()
                .filter_map(|n| brief.split_once(n).map(|(_, tail)| tail))
                .any(|tail| {
                    // A later part may introduce a different pair.
                    let clause = tail.split([',', ';', '.']).next().unwrap_or("");
                    pairs.iter().any(|pair| clause.contains(pair))
                })
        };
        let named_lowpass = filter
            && states_connection(
                &["resistance", "resistor"],
                &["entre vin et vout", "between vin and vout"],
            )
            && states_connection(
                &["condensateur", "capacitor"],
                &["entre vout et gnd", "between vout and gnd"],
            );
        Some(Self {
            named_lowpass,
            supply,
            resistance: unique("resistance")?,
            capacitance: if filter {
                Some(unique("capacitance")?)
            } else {
                None
            },
        })
    }
    pub fn constrain_pins(&self, profile: &str, part: &mut Value) {
        if !self.named_lowpass {
            return;
        }
        let pair = match profile {
            "supply-dc" => ["VIN", "GND"],
            "resistor" => ["VIN", "VOUT"],
            "capacitor" => ["VOUT", "GND"],
            _ => return,
        };
        let pins = &mut part["properties"]["pinNets"];
        if pins["properties"].get("1").is_some() && pins["properties"].get("2").is_some() {
            *pins = json!({"type":"object","properties":{"1":{"type":"string","const":pair[0]},"2":{"type":"string","const":pair[1]}},"required":["1","2"],"additionalProperties":false});
        }
    }
    pub fn parameter(&self, kind: &str) -> Option<(&'static str, f64)> {
        match kind {
            "source" => Some(("voltage", self.supply)),
            "resistor" => Some(("resistance", self.resistance)),
            "capacitor" => self.capacitance.map(|v| ("capacitance", v)),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dimensioned_filter_uses_the_requested_values_and_pin_pairs() {
        let text = "source dc 5 v, une resistance 10 kω entre vin et vout, un condensateur 1 µf entre vout et gnd";
        let filter = PassiveNominals::parse(text, true).unwrap();
        assert_eq!(filter.parameter("source"), Some(("voltage", 5.)));
        assert_eq!(filter.parameter("resistor"), Some(("resistance", 10_000.)));
        assert_eq!(filter.parameter("capacitor"), Some(("capacitance", 1e-6)));
        let mut part = json!({"properties":{"pinNets":{"properties":{"1":{},"2":{}}}}});
        filter.constrain_pins("capacitor", &mut part);
        assert_eq!(
            part["properties"]["pinNets"]["properties"]["1"]["const"],
            "VOUT"
        );
        assert_eq!(
            part["properties"]["pinNets"]["properties"]["2"]["const"],
            "GND"
        );
        let other =
            PassiveNominals::parse(&text.replace("vout et gnd", "vin et gnd"), true).unwrap();
        assert!(!other.named_lowpass);
        assert!(
            PassiveNominals::parse("source dc 5 v et deux resistances en ohms", false).is_none()
        );
    }
}
