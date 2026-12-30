//! Static switch contact networks. Separate poles never gain an electrical control path.
use crate::{ComponentInstance, catalog::value};

/// (from port, to port, resistance). Shared with the SPICE exporter.
pub fn branches(kind: &str, c: &ComponentInstance) -> Option<Vec<(usize, usize, f64)>> {
    let get = |key: &str, default| value(c, key, default);
    let on = get("contactResistance", 0.05);
    let off = get("offResistance", 1e12);
    let selected = get("position", 0.) as usize;
    let contact = |active| if active { on } else { off };
    Some(match kind {
        "potentiometer" => vec![
            (0, 1, on + get("resistance", 10000.) * get("position", 0.5)),
            (
                1,
                2,
                on + get("resistance", 10000.) * (1. - get("position", 0.5)),
            ),
        ],
        "switch_spdt" => vec![
            (0, 1, contact(selected == 1)),
            (0, 2, contact(selected == 0)),
        ],
        "switch_dpdt" => vec![
            (0, 1, contact(selected == 1)),
            (0, 2, contact(selected == 0)),
            (3, 4, contact(selected == 1)),
            (3, 5, contact(selected == 0)),
        ],
        "switch_dpst" => vec![
            (0, 1, contact(get("closed", 0.) > 0.5)),
            (2, 3, contact(get("closed", 0.) > 0.5)),
        ],
        "switch_tactile" => vec![
            (0, 1, 0.001),
            (2, 3, 0.001),
            (0, 2, contact(get("closed", 0.) > 0.5)),
        ],
        "switch_rotary3" | "switch_rotary6" => {
            let count = if kind == "switch_rotary3" { 3 } else { 6 };
            (1..=count)
                .map(|i| (0, i, contact(selected == i)))
                .collect()
        }
        "switch_dip2" | "switch_dip4" | "switch_dip8" => {
            let count = match kind {
                "switch_dip2" => 2,
                "switch_dip4" => 4,
                _ => 8,
            };
            (0..count)
                .map(|i| {
                    (
                        i,
                        count * 2 - 1 - i,
                        contact(get(&format!("closed{}", i + 1), 0.) > 0.5),
                    )
                })
                .collect()
        }
        _ => return None,
    })
}
