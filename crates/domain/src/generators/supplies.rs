use super::builder::Builder;
use crate::*;
pub(super) fn generate(
    intent: &DesignIntent,
    catalog: &[ComponentDefinition],
) -> DomainResult<ProjectSnapshot> {
    if intent.board_width < 100. || intent.board_height < 75. {
        return Err("Le gabarit nécessite au moins 100 × 75 mm.".into());
    }
    let mut b = Builder::new(intent, catalog);
    if intent.template == "linearSupply" {
        if intent.input_voltage < 7.1 {
            return Err("Le gabarit 5 V linéaire nécessite au moins 7,1 V en entrée.".into());
        }
        for (id, def, reference, x, y) in [
            ("source", "supply-dc", "J1", 15., 30.),
            ("regulator", "regulator-7805", "U1", 45., 30.),
            ("cap-in", "capacitor", "C1", 30., 60.),
            ("cap-out", "capacitor", "C2", 65., 30.),
            ("bulk", "electrolytic", "C3", 75., 60.),
            ("load", "resistor-power", "R1", 100., 40.),
        ] {
            b.part(id, def, reference, x, y)?;
        }
        b.value("source", "voltage", intent.input_voltage);
        b.value("load", "resistance", 5. / intent.load_current);
        b.value("load", "ratedPower", (10. * intent.load_current).max(1.));
        b.value("cap-in", "capacitance", 330e-9);
        b.value("cap-out", "capacitance", 100e-9);
        b.value("bulk", "capacitance", 47e-6);
        b.net(
            "vin",
            "VIN",
            &[("source", "1"), ("regulator", "1"), ("cap-in", "1")],
        );
        b.net(
            "vout",
            "5V",
            &[
                ("regulator", "3"),
                ("cap-out", "1"),
                ("bulk", "1"),
                ("load", "1"),
            ],
        );
        b.net(
            "ground",
            "GND",
            &[
                ("source", "2"),
                ("regulator", "2"),
                ("cap-in", "2"),
                ("cap-out", "2"),
                ("bulk", "2"),
                ("load", "2"),
            ],
        );
    } else {
        if intent.input_voltage < 2. {
            return Err("Le pont redresseur nécessite au moins 2 V crête dans ce gabarit.".into());
        }
        for (id, def, reference, x, y) in [
            ("source", "source-ac", "J1", 15., 30.),
            ("bridge", "bridge", "D1", 50., 30.),
            ("bulk", "electrolytic", "C1", 75., 55.),
            ("load", "resistor-power", "R1", 100., 30.),
        ] {
            b.part(id, def, reference, x, y)?;
        }
        let dc = intent.input_voltage - 1.4;
        b.value("source", "voltage", intent.input_voltage);
        b.value("source", "frequency", 50.);
        b.value("bulk", "capacitance", 470e-6);
        b.value("bulk", "voltageRating", 35.);
        b.value("load", "resistance", dc / intent.load_current);
        b.value(
            "load",
            "ratedPower",
            (dc * intent.load_current * 2.).max(1.),
        );
        b.net("ac1", "AC1", &[("source", "1"), ("bridge", "1")]);
        b.net("ac2", "AC2", &[("source", "2"), ("bridge", "2")]);
        b.net(
            "vout",
            "VDC",
            &[("bridge", "3"), ("bulk", "1"), ("load", "1")],
        );
        b.net(
            "ground",
            "GND",
            &[("bridge", "4"), ("bulk", "2"), ("load", "2")],
        );
    }
    b.finish()
}
