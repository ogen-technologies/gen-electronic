//! Functional 555: divider, priority reset/trigger/threshold latch, output and discharge.
use super::{Memory, OperatingPoint, PORTS, Scalar};
use crate::{ComponentInstance, catalog::value};
pub(super) fn advance(c: &ComponentInstance, v: &[f64], mut memory: Memory) -> Memory {
    if v[7] - v[0] < value(c, "minimumSupply", 4.5) || v[3] - v[0] < value(c, "resetVoltage", 0.7) {
        memory.timer_high = false;
    } else if v[1] - v[0] < (v[4] - v[0]) * 0.5 {
        memory.timer_high = true;
    } else if v[5] > v[4] {
        memory.timer_high = false;
    }
    memory
}
pub(super) fn evaluate(
    point: &mut OperatingPoint,
    c: &ComponentInstance,
    v: &[Scalar; PORTS],
    memory: Memory,
) {
    let get = |key, default| value(c, key, default);
    let supply = v[7] - v[0];
    let powered = supply.value >= get("minimumSupply", 4.5);
    let high = powered && memory.timer_high;
    point.memory.timer_high = high;
    let target = if high {
        v[0] + (supply - get("highDrop", 1.2)).max(0.)
    } else {
        v[0]
    };
    let current = ((v[2] - target) / get("outputResistance", 20.))
        .clamp(-get("currentLimit", 0.2), get("currentLimit", 0.2));
    point.branch(2, 0, current);
    point.branch(
        7,
        0,
        (-current).max(0.)
            + if powered {
                get("quiescentCurrent", 0.003)
            } else {
                0.
            },
    );
    let divider = get("dividerResistance", 5000.);
    point.branch(7, 4, (v[7] - v[4]) / divider);
    point.branch(4, 0, (v[4] - v[0]) / (2. * divider));
    for pin in [1, 3, 5] {
        point.branch(pin, 0, (v[pin] - v[0]) / get("inputResistance", 1e9));
    }
    point.branch(
        6,
        0,
        (v[6] - v[0])
            * if high {
                1e-10
            } else {
                1. / get("dischargeResistance", 20.)
            },
    );
    point.current = -current.value;
    point.voltage = v[2].value - v[0].value;
}
