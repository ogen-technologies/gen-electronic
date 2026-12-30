use super::builder::Builder;
use crate::*;
pub(super) fn generate(
    intent: &DesignIntent,
    catalog: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    if intent.board_width < 100. || intent.board_height < 75. {
        return Err("Le gabarit nécessite au moins 100 × 75 mm.".into());
    }
    if !(4.5..=16.).contains(&intent.input_voltage) || intent.load_current > 0.1 {
        return Err(
            "Le gabarit 555 couvre 4,5–16 V et 0,01–0,1 A de charge en sortie haute.".into(),
        );
    }
    let mut b = Builder::new(intent, catalog);
    for (id, def, reference, x, y) in [
        ("source", "supply-dc", "J1", 15., 20.),
        ("timer", "timer", "U1", 50., 48.),
        ("ra", "resistor", "R1", 35., 20.),
        ("rb", "resistor", "R2", 70., 20.),
        ("timing", "capacitor", "C1", 90., 48.),
        ("control", "capacitor", "C2", 60., 75.),
        ("decouple", "capacitor", "C3", 15., 65.),
        ("load", "resistor", "R3", 100., 20.),
    ] {
        b.part(id, def, reference, x, y)?;
    }
    b.value("source", "voltage", intent.input_voltage);
    b.value("ra", "resistance", 10000.);
    b.value("rb", "resistance", 47000.);
    b.value("timing", "capacitance", 1e-6);
    b.value("control", "capacitance", 1e-8);
    b.value("decouple", "capacitance", 1e-7);
    b.value(
        "load",
        "resistance",
        (intent.input_voltage - 1.2) / intent.load_current,
    );
    b.value(
        "load",
        "ratedPower",
        (2. * (intent.input_voltage - 1.2) * intent.load_current).max(0.25),
    );
    b.net(
        "vcc",
        "VCC",
        &[
            ("source", "1"),
            ("ra", "1"),
            ("timer", "8"),
            ("timer", "4"),
            ("decouple", "1"),
        ],
    );
    b.net(
        "discharge",
        "DISCH",
        &[("ra", "2"), ("rb", "1"), ("timer", "7")],
    );
    b.net(
        "timing",
        "TIMING",
        &[("rb", "2"), ("timer", "2"), ("timer", "6"), ("timing", "1")],
    );
    b.net("control", "CTRL", &[("timer", "5"), ("control", "1")]);
    b.net("out", "OUT", &[("timer", "3"), ("load", "1")]);
    b.net(
        "ground",
        "GND",
        &[
            ("source", "2"),
            ("timer", "1"),
            ("timing", "2"),
            ("control", "2"),
            ("decouple", "2"),
            ("load", "2"),
        ],
    );
    let mut p = b.finish()?;
    p.simulation_settings = SimulationSettings {
        duration: 0.3,
        max_time_step: Some(0.00002),
        ..Default::default()
    };
    crate::commands::validate_project(&p)?;
    Ok(p)
}
