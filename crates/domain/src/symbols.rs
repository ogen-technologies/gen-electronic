//! Common logical symbol geometry for the editor and portable ECAD exports.
use crate::*;
mod layout;
mod wiring;
pub use layout::{arrange_new, duplicate_offset, free_position};
pub use wiring::{drawing_bounds, wires};
fn point(x: f64, y: f64) -> Point {
    Point { x, y }
}
pub fn definition(d: &ComponentDefinition) -> SymbolDefinition {
    let mut result = SymbolDefinition {
        width: 15.24,
        height: 10.16,
        pins: vec![],
        graphics: vec![],
    };
    let pin = |id: &str, x: f64, y: f64, angle: f64| -> SymbolPin {
        let p = d.pins.iter().find(|p| p.id == id);
        SymbolPin {
            id: id.into(),
            name: p.map(|p| p.name.clone()).unwrap_or_else(|| id.into()),
            position: point(x, y),
            orientation: angle,
            role: p
                .map(|p| p.role.clone())
                .unwrap_or_else(|| "passive".into()),
        }
    };
    let line = |a: (f64, f64), b: (f64, f64)| SymbolGraphic::Line {
        from: point(a.0, a.1),
        to: point(b.0, b.1),
    };
    let poly = |p: &[(f64, f64)]| SymbolGraphic::Polyline {
        points: p.iter().map(|&(x, y)| point(x, y)).collect(),
    };
    if d.pins.len() == 2 {
        result.pins = vec![
            pin(&d.pins[0].id, -7.62, 0., 0.),
            pin(&d.pins[1].id, 7.62, 0., 180.),
        ];
        result
            .graphics
            .extend([line((-7.62, 0.), (-2.54, 0.)), line((2.54, 0.), (7.62, 0.))]);
        match d.kind.as_str() {
            "battery" => result.graphics.extend([
                line((-2.54, 0.), (-1.8, 0.)),
                line((-1.8, -3.), (-1.8, 3.)),
                line((-0.5, -1.5), (-0.5, 1.5)),
                line((0.5, -3.), (0.5, 3.)),
                line((1.8, -1.5), (1.8, 1.5)),
                line((1.8, 0.), (2.54, 0.)),
                line((-3.6, -3.8), (-2.4, -3.8)),
                line((-3., -4.4), (-3., -3.2)),
            ]),
            "capacitor" => result.graphics.extend([
                line((-2.54, 0.), (-0.8, 0.)),
                line((0.8, 0.), (2.54, 0.)),
                line((-0.8, -3.), (-0.8, 3.)),
                line((0.8, -3.), (0.8, 3.)),
            ]),
            "diode" | "led" | "tvs" | "zener" => {
                result.graphics.push(poly(&[
                    (-2.54, -2.54),
                    (2.54, 0.),
                    (-2.54, 2.54),
                    (-2.54, -2.54),
                ]));
                result.graphics.push(line((2.54, -2.54), (2.54, 2.54)));
                if d.kind == "zener" {
                    result.graphics.extend([
                        line((1.54, -3.04), (2.54, -2.54)),
                        line((2.54, 2.54), (3.54, 3.04)),
                    ]);
                }
                if d.kind == "led" {
                    result.graphics.extend([
                        line((0., -3.5), (2., -5.5)),
                        poly(&[(0.8, -5.5), (2., -5.5), (2., -4.3)]),
                    ]);
                }
            }
            "source" | "source_ac" | "current_source" | "motor" => {
                result.graphics.push(SymbolGraphic::Circle {
                    center: point(0., 0.),
                    radius: 2.54,
                });
                if d.kind == "source" {
                    result.graphics.extend([
                        line((-1.5, -0.6), (-0.5, -0.6)),
                        line((-1., -1.1), (-1., -0.1)),
                        line((0.5, 0.6), (1.5, 0.6)),
                    ]);
                }
                if d.kind == "motor" {
                    result.graphics.push(poly(&[
                        (-1.4, 1.2),
                        (-1.4, -1.2),
                        (0., 0.5),
                        (1.4, -1.2),
                        (1.4, 1.2),
                    ]));
                }
                if d.kind == "source_ac" {
                    result.graphics.push(poly(&[
                        (-1.8, 0.),
                        (-1., -1.),
                        (0., 0.),
                        (1., 1.),
                        (1.8, 0.),
                    ]));
                }
            }
            "switch" => {
                result.graphics.push(line((-2.54, 0.), (1.8, -2.54)));
                result.graphics.push(SymbolGraphic::Circle {
                    center: point(2.54, 0.),
                    radius: 0.35,
                });
            }
            "inductor" => result.graphics.push(poly(&[
                (-2.54, 0.),
                (-2.1, -1.5),
                (-1.3, -1.5),
                (-0.8, 0.),
                (-0.4, -1.5),
                (0.4, -1.5),
                (0.8, 0.),
                (1.3, -1.5),
                (2.1, -1.5),
                (2.54, 0.),
            ])),
            _ => {
                result.graphics.push(SymbolGraphic::Rectangle {
                    from: point(-2.54, -1.27),
                    to: point(2.54, 1.27),
                });
                if ["thermistor", "ptc", "fuse"].contains(&d.kind.as_str()) {
                    result.graphics.push(line((-3.2, 2.), (3.2, -2.)));
                }
            }
        }
    } else {
        match d.kind.as_str() {
            "switch_spdt" => {
                result.pins = vec![
                    pin("1", -7.62, 0., 0.),
                    pin("2", 7.62, -2.54, 180.),
                    pin("3", 7.62, 2.54, 180.),
                ];
                result.graphics.extend([
                    line((-7.62, 0.), (-2.54, 0.)),
                    line((-2.54, 0.), (2.2, 2.54)),
                    line((2.54, -2.54), (7.62, -2.54)),
                    line((2.54, 2.54), (7.62, 2.54)),
                ]);
            }
            "potentiometer" => {
                result.pins = vec![
                    pin("1", -7.62, 0., 0.),
                    pin("2", 0., -7.62, 270.),
                    pin("3", 7.62, 0., 180.),
                ];
                result.height = 15.24;
                result.graphics.extend([
                    SymbolGraphic::Rectangle {
                        from: point(-3., -1.27),
                        to: point(3., 1.27),
                    },
                    line((-7.62, 0.), (-3., 0.)),
                    line((3., 0.), (7.62, 0.)),
                    line((0., -7.62), (0., -1.5)),
                    poly(&[(-1., -2.8), (0., -1.5), (1., -2.8)]),
                ]);
            }
            "bjt" | "mosfet" => {
                result.pins = vec![
                    pin("1", -7.62, 0., 0.),
                    pin("2", 7.62, -5.08, 180.),
                    pin("3", 7.62, 5.08, 180.),
                ];
                result.graphics.extend([
                    line((-7.62, 0.), (-2., 0.)),
                    line((-2., -3.), (-2., 3.)),
                    poly(&[(-1., -2.), (3., -5.08), (7.62, -5.08)]),
                    poly(&[(-1., 2.), (3., 5.08), (7.62, 5.08)]),
                ]);
                if d.kind == "bjt" {
                    let pnp = d
                        .parameters
                        .iter()
                        .find(|p| p.key == "polarity")
                        .is_some_and(|p| p.initial < 0.);
                    result.graphics.push(if pnp {
                        poly(&[(1.5, 4.8), (0., 2.8), (2.5, 3.2)])
                    } else {
                        poly(&[(1., 4.6), (3., 5.08), (2.3, 2.8)])
                    });
                } else {
                    result.graphics.push(line((-1., -3.), (-1., 3.)));
                }
            }
            "regulator" => {
                result.pins = vec![
                    pin("1", -7.62, 0., 0.),
                    pin("2", 0., 7.62, 90.),
                    pin("3", 7.62, 0., 180.),
                ];
                result.graphics.extend([
                    SymbolGraphic::Rectangle {
                        from: point(-4., -3.),
                        to: point(4., 3.),
                    },
                    line((-7.62, 0.), (-4., 0.)),
                    line((4., 0.), (7.62, 0.)),
                    line((0., 3.), (0., 7.62)),
                ]);
            }
            "opamp" => {
                result.height = 20.32;
                result.pins = vec![
                    pin("3", -7.62, -2.54, 0.),
                    pin("2", -7.62, 2.54, 0.),
                    pin("7", 0., -7.62, 270.),
                    pin("4", 0., 7.62, 90.),
                    pin("6", 7.62, 0., 180.),
                ];
                result.graphics.extend([
                    poly(&[(-3.81, -5.08), (3.81, 0.), (-3.81, 5.08), (-3.81, -5.08)]),
                    line((-7.62, -2.54), (-3.81, -2.54)),
                    line((-7.62, 2.54), (-3.81, 2.54)),
                    line((3.81, 0.), (7.62, 0.)),
                    line((0., -7.62), (0., -2.54)),
                    line((0., 2.54), (0., 7.62)),
                    line((-3., -2.54), (-1.8, -2.54)),
                    line((-2.4, -3.14), (-2.4, -1.94)),
                    line((-3., 2.54), (-1.8, 2.54)),
                ]);
            }
            _ => {
                let half = d.pins.len().div_ceil(2);
                let w = if d.pins.len() > 16 { 25.4 } else { 10.16 };
                let h = ((half + 1) as f64 * 2.54).max(10.16);
                result.width = w + 10.16;
                result.height = h + 5.08;
                result.graphics.push(SymbolGraphic::Rectangle {
                    from: point(-w / 2., -h / 2.),
                    to: point(w / 2., h / 2.),
                });
                for (i, p) in d.pins.iter().enumerate() {
                    let left = i < half;
                    let y = (i % half) as f64 * 2.54 - (half as f64 - 1.) * 1.27;
                    let edge = if left { -w / 2. } else { w / 2. };
                    let x = edge + if left { -5.08 } else { 5.08 };
                    result
                        .pins
                        .push(pin(&p.id, x, y, if left { 0. } else { 180. }));
                    result.graphics.push(line((x, y), (edge, y)));
                }
            }
        }
    }
    // Keep every physical pin addressable, including explicitly labelled NC pins.
    let mut extra = 0;
    for p in &d.pins {
        if !result.pins.iter().any(|s| s.id == p.id) {
            let y = 10.16 + extra as f64 * 2.54;
            result.pins.push(pin(&p.id, -7.62, y, 0.));
            extra += 1;
            result.height = result.height.max(y * 2. + 5.08);
        }
    }
    result
}
pub fn pin_position(p: &ProjectSnapshot, node: &PinRef) -> Option<Point> {
    let c = p.components.iter().find(|c| c.id == node.component_id)?;
    let d = crate::catalog::definition(p, &c.definition_id).ok()?;
    let model = definition(d);
    let pin = model.pins.iter().find(|pin| pin.id == node.pin_id)?;
    let s = p.schematic.get(&c.id)?;
    let (sin, cos) = s.rotation.to_radians().sin_cos();
    Some(Point {
        x: s.position.x + pin.position.x * cos - pin.position.y * sin,
        y: s.position.y + pin.position.x * sin + pin.position.y * cos,
    })
}
