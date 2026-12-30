use crate::{
    catalog::*,
    commands::{validate_project, validate_settings},
    *,
};
use std::collections::BTreeMap;

pub fn time_step(s: &SimulationSettings) -> f64 {
    (s.duration / 2000.)
        .min(1. / s.frequency / 32.)
        .min(s.max_time_step.unwrap_or(f64::INFINITY))
}

pub fn netlist(p: &ProjectSnapshot, s: &SimulationSettings) -> DomainResult<String> {
    validate_project(p)?;
    validate_settings(s)?;
    if let Some(recipe) = &p.simulation_recipe {
        if recipe
            .firmware
            .as_ref()
            .is_some_and(|b| b.mode == "program")
        {
            return Err("Le programme ESP32 s’exécute dans le laboratoire ; l’analyse SPICE utilise uniquement des stimuli électriques".into());
        }
        if !recipe.stimuli.is_empty() {
            return Err("Cette recette contient des interventions datées ; utilisez le laboratoire pour la rejouer. Retirez les interventions pour une analyse SPICE indépendante.".into());
        }
    }
    if !p.nets.iter().any(|n| n.name == "GND" || n.name == "0") {
        return Err("Un réseau GND est nécessaire pour l’analyse SPICE".into());
    }
    let mut names = BTreeMap::new();
    for n in &p.nets {
        names.insert(
            n.id.clone(),
            if n.name == "GND" || n.name == "0" {
                "0".into()
            } else {
                format!("n{}", names.len() + 1)
            },
        );
    }
    let actual_node = |c: &str, pin: &str| -> DomainResult<String> {
        net_for(p, c, pin)
            .and_then(|n| names.get(&n.id))
            .cloned()
            .ok_or_else(|| format!("Broche {c}.{pin} non connectée"))
    };
    let mut out = String::from(
        "Gen Electronic - netlist generee, modeles fonctionnels\n* Unites SI. Aucun modele constructeur implicite.\n",
    );
    for (id, name) in &names {
        out.push_str(&format!(
            "* {name} = {}\n",
            id.chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                .collect::<String>()
        ));
    }
    for (i, c) in p.components.iter().enumerate() {
        let d = definition(p, &c.definition_id)?;
        if d.electrical_model == "geometry" {
            return Err(format!("{} : modèle SPICE indisponible", c.reference));
        }
        let get = |k, v| {
            p.simulation_recipe
                .as_ref()
                .and_then(|r| r.physics.get(&c.id))
                .and_then(|profile| profile.parameters.get(k))
                .copied()
                .unwrap_or_else(|| value(c, k, v))
        };
        let mut measured = BTreeMap::new();
        if !["mcu", "connector"].contains(&d.kind.as_str()) {
            for pin in &d.pins {
                let external = actual_node(&c.id, &pin.id).or_else(|e| {
                    if crate::devices::optional_pins(&d.kind).contains(&pin.id.as_str()) {
                        Ok(format!("unused{i}_{}", pin.id))
                    } else {
                        Err(e)
                    }
                })?;
                if net_for(p, &c.id, &pin.id).is_none() {
                    out.push_str(&format!("Rreference{i}_{} {external} 0 1e12\n", pin.id));
                }
                let internal = format!("p{i}_{}", pin.id);
                out.push_str(&format!("Vgen{i}_{} {external} {internal} 0\n", pin.id));
                measured.insert(pin.id.clone(), internal);
            }
        }
        let node = |component: &str, pin: &str| -> DomainResult<String> {
            if component == c.id {
                if let Some(value) = measured.get(pin) {
                    return Ok(value.clone());
                }
            }
            actual_node(component, pin)
        };
        if d.kind == "connector" {
            continue;
        }
        if d.kind == "mcu" {
            let named = |name: &str| {
                d.pins
                    .iter()
                    .filter(|pin| pin.name == name)
                    .find_map(|pin| node(&c.id, &pin.id).ok())
            };
            let g = named("GND").ok_or("La masse ESP32 doit être connectée.")?;
            let output_ohm = crate::physics::BENCH_OUTPUT_OHM;
            if let Some(v) = named("3V3").filter(|_| bench_supplies_logic(p, c)) {
                out.push_str(&format!(
                    "Vlogic{i} logic{i} {g} {}\nRlogic{i} logic{i} {v} {output_ohm}\n",
                    get("logicVoltage", 3.3)
                ));
            }
            if let Some(v) = named("IO23") {
                let period = 1. / s.frequency;
                out.push_str("* PWM de banc, firmware non execute\n");
                out.push_str(&format!("Rbench{i} pwm{i} {v} {output_ohm}\n"));
                if s.duty == 0. || s.duty == 1. {
                    out.push_str(&format!(
                        "Vbench{i} pwm{i} {g} {}\n",
                        get("logicVoltage", 3.3) * s.duty
                    ));
                } else {
                    out.push_str(&format!(
                        "Vbench{i} pwm{i} {g} PULSE(0 {} 0 1n 1n {} {})\n",
                        get("logicVoltage", 3.3),
                        s.duty * period,
                        period
                    ));
                }
            }
            continue;
        }
        if let Some(pins) = crate::devices::pins(&d.kind) {
            if crate::peripherals::pins(&d.kind).is_some()
                || ["relay", "timer", "opto", "battery"].contains(&d.kind.as_str())
            {
                return Err(format!(
                    "{} : le modèle dynamique nécessite le moteur interactif ; aucune substitution statique n’est exportée.",
                    c.reference
                ));
            }
            let ports = pins
                .iter()
                .map(|pin| {
                    node(&c.id, pin).or_else(|error| {
                        if crate::devices::optional_pins(&d.kind).contains(pin) {
                            Ok(format!("unused{i}_{pin}"))
                        } else {
                            Err(error)
                        }
                    })
                })
                .collect::<DomainResult<Vec<_>>>()?;
            out.push_str(&active_netlist(&d.kind, c, &ports, i)?);
            continue;
        }
        let (a, b) = if d.kind == "mosfet" {
            (node(&c.id, "2")?, node(&c.id, "3")?)
        } else {
            (node(&c.id, "1")?, node(&c.id, "2")?)
        };
        let line = match d.kind.as_str() {
            "source" | "source_ac" if get("currentLimit", f64::INFINITY).is_finite() => {
                let limit = get("currentLimit", 1.);
                let amplitude = get("voltage", 12.) * if s.fault == "reverse" { -1. } else { 1. };
                let wave = if d.kind == "source_ac" {
                    format!("({amplitude}*sin(2*pi*{}*time))", get("frequency", 50.))
                } else {
                    amplitude.to_string()
                };
                format!(
                    "B{i} {a} {b} I=min(max((V({a},{b})-{wave})/{},-{limit}),{limit})\n",
                    get("internalResistance", 0.05)
                )
            }
            "source" => format!(
                "V{i} src{i} {b} {}\nRsrc{i} src{i} {a} {}\n",
                get("voltage", 12.) * if s.fault == "reverse" { -1. } else { 1. },
                get("internalResistance", 0.05)
            ),
            "source_ac" => format!(
                "V{i} src{i} {b} SIN(0 {} {})\nRsrc{i} src{i} {a} {}\n",
                get("voltage", 5.) * if s.fault == "reverse" { -1. } else { 1. },
                get("frequency", 50.),
                get("internalResistance", 0.05)
            ),
            "current_source" => format!("I{i} {a} {b} {}\n", get("current", 0.01)),
            "resistor" => format!(
                "R{i} {a} {b} {}\n",
                if s.fault == "short" && c.id == "load" {
                    0.05
                } else {
                    // Electrical-only runs hold the part at ambient temperature.
                    crate::physics::resistor_ohms(
                        get("resistance", 1000.),
                        get("tempco", 0.),
                        s.ambient,
                    )
                }
            ),
            "thermistor" => format!(
                "R{i} {a} {b} {}\n",
                get("resistance", 10000.)
                    * (get("beta", 3950.) * (1. / (s.ambient + 273.15) - 1. / 298.15)).exp()
            ),
            "photoresistor" => format!("R{i} {a} {b} {}\n", crate::devices::photoresistance(c)),
            "zener" if c.values.contains_key("breakdownTestCurrent") => {
                let curve = crate::physics::ZenerCurve::from_component(c, s.ambient).unwrap();
                let v = format!("V({a},{b})");
                format!(
                    "B{i} {a} {b} I=max({v}-{},0)/{}-{}*min(max(-{v}/{},0),1)^{}-max(-{v}-{},0)/{}+{v}*1e-12\n",
                    get("forwardVoltage", 0.7),
                    get("forwardResistance", 5.),
                    curve.current,
                    curve.voltage,
                    curve.exponent,
                    curve.voltage,
                    curve.resistance
                )
            }
            "zener" => format!(
                "B{i} {a} {b} I=max((V({a},{b})-{})/{},0)-max((-V({a},{b})-{})/{},0)+V({a},{b})*1e-9\n",
                get("forwardVoltage", 0.7),
                get("dynamicResistance", 5.),
                get("breakdownVoltage", 5.1),
                get("dynamicResistance", 5.)
            ),
            "crystal" => {
                let frequency = crate::physics::crystal_series_hz(c, s.ambient);
                let c = get("motionalCapacitance", 3e-15);
                let l = 1. / ((std::f64::consts::TAU * frequency).powi(2) * c);
                format!(
                    "Cparallel{i} {a} {b} {}\nRmotion{i} {a} mr{i} {}\nLmotion{i} mr{i} ml{i} {l}\nCmotion{i} ml{i} {b} {c}\n",
                    get("parallelCapacitance", 1e-12),
                    get("motionalResistance", 35000.)
                )
            }
            "capacitor" if get("biasLoss", 0.) > 0. => {
                let c = get("capacitance", 1e-6);
                let k = get("biasLoss", 0.) / 100.;
                let r = get("voltageRating", 50.);
                let x = format!("v(cap{i},{b})");
                let u = format!("min(abs({x}),{r})");
                format!(
                    "Resr{i} {a} cap{i} {}\nC{i} cap{i} {b} Q='{c}*({x}-sgn({x})*{k}*({u}^2/(2*{r})+abs({x})-{u}))'\n",
                    get("esr", 0.1)
                )
            }
            "capacitor" => format!(
                "Resr{i} {a} cap{i} {}\nC{i} cap{i} {b} {}\n",
                get("esr", 0.1),
                get("capacitance", 1e-6)
            ),
            "inductor" => format!(
                "Rdc{i} {a} coil{i} {}\nL{i} coil{i} {b} {}\n",
                get("resistance", 0.2),
                get("inductance", 1e-3)
            ),
            "diode" | "led"
                if p.simulation_recipe
                    .as_ref()
                    .and_then(|r| r.physics.get(&c.id))
                    .map_or(d.package.is_some(), |p| p.model == "engineering-v2") =>
            {
                let n = get("ideality", 2.);
                let saturation = get(
                    "saturationCurrent",
                    0.02 / ((get("forwardVoltage", 0.7) / (n * 8.617333262e-5 * 298.15))
                        .clamp(1., 80.)
                        .exp()
                        - 1.),
                );
                format!(
                    "D{i} {a} {b} Dgen{i}\n.model Dgen{i} D(IS={saturation} N={n} RS={} TNOM=25)\n",
                    get("dynamicResistance", 0.1)
                )
            }
            "diode" | "led" => format!(
                "B{i} {a} {b} I=max((V({a},{b})-{})/{},0)+V({a},{b})*1e-9\n",
                get("forwardVoltage", 0.7),
                get("dynamicResistance", 0.1)
            ),
            "mosfet" => {
                let g = node(&c.id, "1")?;
                if p.simulation_recipe
                    .as_ref()
                    .and_then(|r| r.physics.get(&c.id))
                    .map_or(d.package.is_some(), |p| p.model == "engineering-v2")
                {
                    let vt = get("threshold", 2.);
                    let span = if d.package.is_some() {
                        (get("ratedGateVoltage", 3.3) - vt).max(0.1)
                    } else {
                        2.5
                    };
                    let vf = get("bodyDiodeVoltage", 0.7);
                    let r = get("onResistance", 0.04)
                        * (1. + get("onResistanceTempco", 0.004) * (s.ambient - 25.)).max(0.1);
                    let cap = get("gateCapacitance", 0.);
                    let mut net = format!(
                        "B{i} {a} {b} I=V({a},{b})*({}+min(max((V({g},{b})-{vt})/{span},0),1)^2/{r})-10*max(-V({a},{b})-{vf},0)\n",
                        get("leakage", 1e-9)
                    );
                    if cap > 0. {
                        net.push_str(&format!("Rg{i} {g} gate{i} 0.1\nCg{i} gate{i} {b} {cap}\n"));
                    }
                    net
                } else {
                    format!(
                        "B{i} {a} {b} I=V({a},{b})*(V({g},{b})>{}?{}:1e-9)\n",
                        get("threshold", 2.),
                        1. / get("onResistance", 0.04)
                    )
                }
            }
            "switch" => format!(
                "R{i} {a} {b} {}\n",
                if get("closed", 1.) > 0.5 {
                    get("contactResistance", 0.001)
                } else {
                    get("offResistance", 1e12)
                }
            ),
            "fuse" => format!(
                "* Fuse {i}: cold resistance only; clearing model available in interactive engine\nR{i} {a} {b} {}\n",
                get("resistance", 0.04)
            ),
            "tvs" => format!(
                "B{i} {a} {b} I=max(abs(V({a},{b}))-{},0)*sgn(V({a},{b}))/{}+V({a},{b})*1e-9\n",
                get("breakdownVoltage", 15.),
                get("dynamicResistance", 0.5)
            ),
            "ptc" => format!(
                "* PTC: ambient-temperature resistance only; self heating in interactive engine\nR{i} {a} {b} {}\n",
                get("resistance", 0.2)
                    * (1.
                        + get("tripMultiplier", 1000.)
                            / (1.
                                + ((get("tripTemperature", 90.) - s.ambient)
                                    / get("transitionWidth", 5.))
                                .clamp(-40., 40.)
                                .exp()))
            ),
            "motor" if s.fault == "stall" => format!(
                "Rwind{i} {a} winding{i} {}\nLmotor{i} winding{i} {b} {}\n",
                get("resistance", 4.),
                get("inductance", 0.002)
            ),
            "motor" => format!(
                "Rwind{i} {a} winding{i} {}\nLmotor{i} winding{i} emf{i} {}\nBemf{i} emf{i} {b} V={}*V(omega{i})\nCmechanical{i} omega{i} 0 {}\nBtorque{i} 0 omega{i} I={}*I(Lmotor{i})-{}*V(omega{i})-{}\n",
                get("resistance", 4.),
                get("inductance", 0.002),
                get("motorConstant", 0.02),
                get("inertia", 0.00002),
                get("shaftTorqueConstant", get("motorConstant", 0.02)),
                get("friction", 0.00001),
                get("loadTorque", 0.)
            ),
            _ => return Err(format!("{} : modèle SPICE indisponible", c.reference)),
        };
        out.push_str(&line);
    }
    let time_step = time_step(s);
    out.push_str(".save");
    for name in names.values() {
        if name != "0" {
            out.push_str(&format!(" v({name})"));
        }
    }
    for (i, c) in p.components.iter().enumerate() {
        let d = definition(p, &c.definition_id)?;
        if !["mcu", "connector"].contains(&d.kind.as_str()) {
            for pin in &d.pins {
                out.push_str(&format!(" i(Vgen{i}_{})", pin.id));
                if net_for(p, &c.id, &pin.id).is_none() {
                    out.push_str(&format!(" v(unused{i}_{})", pin.id));
                }
            }
            if d.kind == "motor" && s.fault != "stall" {
                out.push_str(&format!(" v(omega{i})"));
            }
        }
    }
    out.push('\n');
    out.push_str(&format!(
        ".options reltol=1e-5 abstol=1e-10 tnom=25\n.temp {}\n.tran {} {} 0 {}\n.end\n",
        s.ambient, time_step, s.duration, time_step
    ));
    Ok(out)
}

fn active_netlist(
    kind: &str,
    c: &ComponentInstance,
    n: &[String],
    i: usize,
) -> DomainResult<String> {
    let get = |key, default| value(c, key, default);
    if let Some(branches) = crate::devices::controls::branches(kind, c) {
        let mut output =
            String::from("* Static resistive contact network; separate poles remain isolated\n");
        for (j, (a, b, resistance)) in branches.into_iter().enumerate() {
            output.push_str(&format!("Rcontact{i}_{j} {} {} {resistance}\n", n[a], n[b]));
        }
        // Only entirely unconnected internal poles need a numerical reference in SPICE.
        for (j, name) in n
            .iter()
            .enumerate()
            .filter(|(_, name)| name.starts_with("unused"))
        {
            output.push_str(&format!("Runused{i}_{j} {name} 0 1e12\n"));
        }
        return Ok(output);
    }
    let output = match kind {
        "regulator" => {
            let (input, g, out) = (&n[0], &n[1], &n[2]);
            format!(
                "* Functional linear regulator, no manufacturer model\n\
                 Vsense{i} driven{i} {out} 0\n\
                 Bpass{i} {g} driven{i} I=min(max((min(max(V({input},{g})-{},0),{})-V(driven{i},{g}))/{},0),{})\n\
                 Binput{i} {input} {g} I=max(I(Vsense{i}),0)+(V({input},{g})>0?{}:0)\n",
                get("dropoutVoltage", 2.), get("outputVoltage", 5.),
                get("outputResistance", 0.05), get("currentLimit", 1.), get("quiescentCurrent", 0.005)
            )
        }
        "buck" => {
            let (input, g, out, ret) = (&n[0], &n[1], &n[2], &n[3]);
            format!(
                "* Averaged buck, no switching ripple or control-loop dynamics\n\
                 Vsense{i} driven{i} {out} 0\n\
                 Bpass{i} {ret} driven{i} I=(V({input},{g})>{}?min(max((min(max(V({input},{g})-{},0),{})-V(driven{i},{ret}))/{},0),{}):0)\n\
                 Binput{i} {input} {g} I=(V({input},{g})>{}?max(V({out},{ret}),0)*max(I(Vsense{i}),0)/({}*max(V({input},{g}),{}))+{}:0)\n",
                get("undervoltage", 1.), get("dropoutVoltage", 0.5), get("outputVoltage", 5.),
                get("outputResistance", 0.1), get("currentLimit", 2.), get("undervoltage", 1.),
                get("efficiency", 0.9), get("undervoltage", 1.), get("quiescentCurrent", 0.005)
            )
        }
        "bjt" => {
            let (base, col, emitter) = (&n[0], &n[1], &n[2]);
            let s = get("polarity", 1.);
            format!(
                "* Piecewise BJT B/C/E, no stored charge or Early effect\n\
                 Bbase{i} {base} {emitter} I={s}*max(({s}*V({base},{emitter})-{})/{},0)\n\
                 Bcollector{i} {col} {emitter} I={s}*min({}*max(({s}*V({base},{emitter})-{})/{},0),max(({s}*V({col},{emitter})-{})/{},0))+V({col},{emitter})*1e-10\n",
                get("baseVoltage", 0.65), get("baseResistance", 10.), get("gain", 100.),
                get("baseVoltage", 0.65), get("baseResistance", 10.), get("saturationVoltage", 0.1), get("onResistance", 0.2)
            )
        }
        "bridge" => {
            let mut output=String::new();let saturation=0.02/((get("forwardVoltage",0.7)/(2.*8.617333262e-5*298.15)).exp()-1.);
            output.push_str(&format!(".model Dbridge{i} D(IS={saturation} N=2 RS={} TNOM=25 CJO=10p TT=5n)\n",get("dynamicResistance",0.1)));
            for(j,(a,b))in [(0,2),(1,2),(3,0),(3,1)].into_iter().enumerate(){output.push_str(&format!("Dbridge{i}_{j} {} {} Dbridge{i}\n",n[a],n[b]));}output
        }
        "opamp" => {
            let (plus, minus, vp, vm, out) = (&n[0], &n[1], &n[2], &n[3], &n[4]);
            let low = format!("min(V({vm})+{},V({vp}))", get("lowHeadroom", 0.01));
            let high = format!("max(V({vp})-{},{low})", get("highHeadroom", 1.5));
            let target = format!("min(max((V({vp})+V({vm}))/2+{}*V({plus},{minus}),{low}),{high})",get("openLoopGain", 100000.));
            format!(
                "* Static opamp, no bandwidth or slew-rate model\n\
                 Vsense{i} driven{i} {out} 0\n\
                 Boutput{i} {vm} driven{i} I=(V({vp},{vm})>0?min(max(({target}-V(driven{i}))/{},-{}),{}):-V(driven{i},{vm})*1e-9)\n\
                 Bsupply{i} {vp} {vm} I=max(I(Vsense{i}),0)+(V({vp},{vm})>0?{}:0)\n\
                 Rdiff{i} {plus} {minus} {}\n",
                get("outputResistance", 25.), get("currentLimit", 0.02), get("currentLimit", 0.02), get("quiescentCurrent", 0.001), get("inputResistance", 1e8)
            )
        }
        "relay" => return Err("Le relais temporisé nécessite le moteur interactif ; aucune commutation instantanée de remplacement n’est exportée.".into()),
        _ => return Err("Modèle actif SPICE inconnu".into()),
    };
    Ok(output)
}
