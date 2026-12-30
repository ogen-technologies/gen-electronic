use gen_domain::{
    pcb::{self, Bounds},
    *,
};

// A footprint's zone vertices are in board coordinates in .kicad_pcb and
// local coordinates in the standalone .kicad_mod. The other graphics stay local.
pub(crate) fn antenna_corners(
    d: &ComponentDefinition,
    placement: Option<&ComponentInstance>,
) -> Option<[Point; 4]> {
    let b = pcb::antenna_keepout(d, 0.)?.bounds();
    let corners = [
        b.min,
        Point {
            x: b.max.x,
            y: b.min.y,
        },
        b.max,
        Point {
            x: b.min.x,
            y: b.max.y,
        },
    ];
    Some(match placement {
        Some(c) => corners.map(|point| pcb::translate(pcb::rotate(point, c.rotation), c.position)),
        None => corners,
    })
}

pub(super) fn outlines(d: &ComponentDefinition, placement: Option<&ComponentInstance>) -> String {
    let body = pcb::body(d, 0.).bounds();
    let courtyard = pcb::footprint(d, 0.);
    let rect = |bounds: Bounds, layer: &str, width: f64| {
        format!(
            " (fp_rect (start {} {}) (end {} {}) (stroke (width {width}) (type default)) (fill none) (layer \"{layer}\"))\n",
            bounds.min.x, bounds.min.y, bounds.max.x, bounds.max.y
        )
    };
    let mut out = rect(body, "F.Fab", 0.1) + &rect(courtyard, "F.CrtYd", 0.05);
    if let Some(corners) = antenna_corners(d, placement) {
        // A non-conductive local rule area follows the footprint in KiCad.
        out.push_str(
            r#" (zone (net 0) (net_name "") (layers "F.Cu" "B.Cu")
 (name "GenElectronic_Antenna") (hatch edge 0.5)
 (connect_pads (clearance 0)) (min_thickness 0.1)
 (keepout (tracks not_allowed) (vias not_allowed) (pads not_allowed)
  (copperpour not_allowed) (footprints allowed))
 (fill (thermal_gap 0.3) (thermal_bridge_width 0.3)) (polygon (pts"#,
        );
        for pt in corners {
            out.push_str(&format!(" (xy {:.6} {:.6})", pt.x, pt.y));
        }
        out.push_str(")))\n");
    }
    out
}
