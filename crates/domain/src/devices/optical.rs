use super::{Memory, OperatingPoint, PORTS, Scalar};
use crate::{ComponentInstance, catalog::value};
pub(super) fn evaluate(
    point: &mut OperatingPoint,
    c: &ComponentInstance,
    v: &[Scalar; PORTS],
    dt: f64,
    initial: bool,
    memory: Memory,
) {
    let get = |key, default| value(c, key, default);
    let led = ((v[0] - v[1] - get("forwardVoltage", 1.2)) / get("dynamicResistance", 20.)).max(0.);
    point.branch(0, 1, led + (v[0] - v[1]) * 1e-9);
    let alpha = if initial {
        0.
    } else {
        -(-dt / get("responseTime", 0.00001)).exp_m1()
    };
    let photo = Scalar::from(memory.photo_current) * (1. - alpha) + led * get("ctr", 0.5) * alpha;
    point.memory.photo_current = photo.value;
    let collector = photo
        .min(((v[2] - v[3] - get("saturationVoltage", 0.1)) / get("onResistance", 20.)).max(0.));
    point.branch(2, 3, collector + (v[2] - v[3]) * 1e-10);
    point.current = collector.value;
    point.voltage = v[2].value - v[3].value;
}
