use super::*;
pub(super) fn shift(v: &[f64], mut m: Memory) -> Memory {
    let supply = v[0] - v[1];
    if !(2.0..=6.).contains(&supply) {
        return Memory::default();
    }
    let high = |i: usize| v[i] - v[1] > supply / 2.;
    let old = m.shift;
    if !high(5) {
        m.shift = 0;
    } else if high(3) && !m.shift_clock {
        m.shift = (m.shift << 1) | u8::from(high(2));
    }
    if high(4) && !m.latch_clock {
        m.latch = old;
    }
    m.shift_clock = high(3);
    m.latch_clock = high(4);
    m
}
pub(super) fn evaluate(
    k: &str,
    p: &mut OperatingPoint,
    c: &ComponentInstance,
    v: &[Scalar; PORTS],
    m: Memory,
) {
    let supply = v[0] - v[1];
    let pins = crate::peripherals::pins(k).unwrap();
    // A teraohm path is the bounded input leakage used for unconnected ports.
    for i in 2..pins.len() {
        p.branch(i, 1, (v[i] - v[1]) * 1e-12);
    }
    let family = crate::peripherals::family(k);
    let iq = match family {
        "ina219" => 0.0007,
        "ads1115" => 0.00015,
        "ds3231" => 0.00011,
        "bme280" => 0.0000036,
        _ => 0.000001,
    };
    let (low, high) = crate::peripherals::supply_range(k);
    p.branch(0, 1, (supply / low).clamp(0., 1.) * iq);
    if k == "ina219_module" {
        p.branch(4, 5, (v[4] - v[5]) / value(c, "shuntResistance", 0.1));
    }
    if k == "bme280" {
        p.branch(7, 1, (v[7] - v[1]) / 0.02);
    }
    if k == "hc595" && (low..=high).contains(&supply.value) {
        let enable = (v[6] - v[1]).value < supply.value / 2.;
        for bit in 0..9 {
            if bit < 8 && !enable {
                continue;
            }
            let high = if bit == 8 {
                m.shift & 128 != 0
            } else {
                m.latch & (1 << bit) != 0
            };
            let rail = if high { 0 } else { 1 };
            let output = 7 + bit;
            p.branch(output, rail, (v[output] - v[rail]) / 45.);
        }
    }
    p.voltage = supply.value;
    p.current = p.currents[0];
}
