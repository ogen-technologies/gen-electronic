//! Two finite-volume sheets share the substrate heat capacity. Copper coverage is
//! rasterized from the stored lands and routes, independently on each face.
use crate::{catalog, *};

impl Default for ThermalStack {
    fn default() -> Self {
        Self {
            copper_um: 35.,
            substrate_conductivity: 0.30,
            volumetric_capacity: 1.6e6,
            convection: 8.,
            cell_mm: 6.,
        }
    }
}
impl ThermalStack {
    pub fn validate(&self) -> DomainResult<()> {
        for (v, lo, hi) in [
            (self.copper_um, 5., 350.),
            (self.substrate_conductivity, 0.08, 10.),
            (self.volumetric_capacity, 3e5, 5e6),
            (self.convection, 0., 500.),
            (self.cell_mm, 0.5, 50.),
        ] {
            if !(lo..=hi).contains(&v) {
                return Err("Propriété du modèle thermique de carte hors limites".into());
            }
        }
        Ok(())
    }
}
pub struct Grid {
    cols: usize,
    rows: usize,
    dx: f64,
    dy: f64,
    capacity: Vec<f64>,
    temperature: Vec<f64>,
    energy: Vec<f64>,
    edges: Vec<(usize, usize, f64)>,
    convection: f64,
    elapsed: f64,
}
impl Grid {
    pub fn new(p: &ProjectSnapshot, ambient: f64) -> Option<Self> {
        let b = &p.board;
        let s = b.thermal_stack.as_ref()?;
        // Bound the recorded time series independently of the physical board size.
        let cols = (b.width / s.cell_mm).ceil().clamp(2., 24.) as usize;
        let rows = (b.height / s.cell_mm).ceil().clamp(2., 24.) as usize;
        let n = cols * rows;
        let dx = b.width / cols as f64;
        let dy = b.height / rows as f64;
        let mut grid = Self {
            cols,
            rows,
            dx,
            dy,
            temperature: vec![ambient; 2 * n],
            energy: vec![0.; 2 * n],
            capacity: vec![0.; 2 * n],
            edges: vec![],
            convection: s.convection * dx * dy * 1e-6,
            elapsed: 0.,
        };
        let mut coverage = vec![0.; 2 * n];
        let mut through = vec![0.; n];
        let cell_area = dx * dy;
        let thickness = b.thickness * 1e-3;
        let copper = s.copper_um * 1e-6;
        for c in &p.components {
            let d = catalog::definition(p, &c.definition_id).ok()?;
            let angle = c.rotation.to_radians();
            for pin in &d.pins {
                let x = c.position.x + pin.x * angle.cos() - pin.y * angle.sin();
                let y = c.position.y + pin.x * angle.sin() + pin.y * angle.cos();
                let i = grid.cell(x, y);
                let pad = catalog::pad_geometry(d, pin);
                let area = pad.width
                    * pad.height
                    * if pad.shape == "circle" {
                        std::f64::consts::FRAC_PI_4
                    } else {
                        1.
                    };
                coverage[i] += area / cell_area;
                if let Some(hole) = pad.drill {
                    coverage[i + n] += area / cell_area;
                    through[i] += hole * 1e-3 * std::f64::consts::PI * 25e-6 * 390. / thickness;
                }
            }
        }
        for t in &p.traces {
            let offset = if t.layer == "B.Cu" { n } else { 0 };
            for ab in t.points.windows(2) {
                let (a, b) = (&ab[0], &ab[1]);
                let length = (a.x - b.x).hypot(a.y - b.y);
                let count = (length / (dx.min(dy) * 0.5)).ceil().max(1.) as usize;
                for j in 0..count {
                    let f = (j as f64 + 0.5) / count as f64;
                    let i = grid.cell(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
                    coverage[i + offset] += length * t.width / (count as f64 * cell_area);
                }
            }
        }
        for via in &p.vias {
            let i = grid.cell(via.position.x, via.position.y);
            let area = std::f64::consts::FRAC_PI_4 * (via.diameter.powi(2) - via.drill.powi(2));
            coverage[i] += area / cell_area;
            coverage[i + n] += area / cell_area;
            through[i] += via.drill * 1e-3 * std::f64::consts::PI * 25e-6 * 390. / thickness;
        }
        for cover in &mut coverage {
            *cover = cover.min(1.);
        }
        let sheet =
            |i: usize| s.substrate_conductivity * thickness / 2. + 390. * copper * coverage[i];
        for i in 0..2 * n {
            grid.capacity[i] = cell_area
                * 1e-6
                * (s.volumetric_capacity * thickness / 2. + 3.45e6 * copper * coverage[i]);
            for (j, ratio, exists) in [
                (i + 1, dy / dx, i % cols + 1 < cols),
                (i + cols, dx / dy, i % n / cols + 1 < rows),
            ] {
                if exists {
                    grid.edges.push((
                        i,
                        j,
                        ratio * 2. * sheet(i) * sheet(j) / (sheet(i) + sheet(j)),
                    ));
                }
            }
            if i < n {
                grid.edges.push((
                    i,
                    i + n,
                    s.substrate_conductivity * cell_area * 1e-6 / thickness + through[i],
                ));
            }
        }
        Some(grid)
    }
    pub fn cell(&self, x: f64, y: f64) -> usize {
        (y / self.dy).floor().clamp(0., (self.rows - 1) as f64) as usize * self.cols
            + (x / self.dx).floor().clamp(0., (self.cols - 1) as f64) as usize
    }
    /// Package-to-board path distributed over soldered lands. The z transfer
    /// of plated holes is already represented by the barrel conductance.
    pub fn contacts(&self, c: &ComponentInstance, d: &ComponentDefinition) -> Vec<(usize, f64)> {
        let angle = c.rotation.to_radians();
        let mut weights = std::collections::BTreeMap::new();
        for pin in &d.pins {
            let pad = catalog::pad_geometry(d, pin);
            let x = c.position.x + angle.cos() * pin.x - angle.sin() * pin.y;
            let y = c.position.y + angle.sin() * pin.x + angle.cos() * pin.y;
            let area = pad.width
                * pad.height
                * (if pad.shape == "circle" {
                    std::f64::consts::FRAC_PI_4
                } else {
                    1.
                })
                - std::f64::consts::FRAC_PI_4 * pad.drill.unwrap_or(0.).powi(2);
            *weights.entry(self.cell(x, y)).or_insert(0.) += area.max(0.001);
        }
        if weights.is_empty() {
            return vec![(self.cell(c.position.x, c.position.y), 1.)];
        }
        let total = weights.values().sum::<f64>();
        weights.into_iter().map(|(i, w)| (i, w / total)).collect()
    }
    pub fn local(&self, i: usize) -> f64 {
        self.temperature[i] + self.energy[i] / self.capacity[i]
    }
    pub fn deposit(&mut self, i: usize, joules: f64) {
        self.energy[i] += joules;
    }
    pub fn advance(&mut self, dt: f64, ambient: f64) {
        self.elapsed += dt;
        if self.elapsed < 0.02 {
            return;
        }
        for ((t, q), c) in self
            .temperature
            .iter_mut()
            .zip(&mut self.energy)
            .zip(&self.capacity)
        {
            *t += *q / c;
            *q = 0.;
        }
        let h = self.elapsed / 2.;
        // Symmetric pair splitting. Each exchange conserves energy exactly and
        // remains bounded even with thin copper-rich cells and conductive vias.
        for &(i, j, g) in self.edges.iter().chain(self.edges.iter().rev()) {
            let inv = 1. / self.capacity[i] + 1. / self.capacity[j];
            let q = (self.temperature[i] - self.temperature[j]) * (-(-h * g * inv).exp_m1()) / inv;
            self.temperature[i] -= q / self.capacity[i];
            self.temperature[j] += q / self.capacity[j];
        }
        for (t, c) in self.temperature.iter_mut().zip(&self.capacity) {
            *t = ambient + (*t - ambient) * (-self.elapsed * self.convection / c).exp();
        }
        self.elapsed = 0.;
    }
    pub fn field(&self) -> BoardTemperature {
        let plane = self.cols * self.rows;
        BoardTemperature {
            columns: self.cols,
            rows: self.rows,
            layers: (0..2)
                .map(|l| {
                    (0..plane)
                        .map(|k| (self.local(l * plane + k) * 1000.).round() / 1000.)
                        .collect()
                })
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closed_board_conserves_heat_and_transfers_it_to_the_back() {
        let mut p = crate::generator::generate(
            &DesignIntent {
                name: "Thermal test".into(),
                template: "resistorLab".into(),
                input_voltage: 5.,
                load_current: 0.05,
                board_width: 120.,
                board_height: 90.,
            },
            &catalog::builtin_catalog(),
        )
        .unwrap();
        p.components.clear();
        p.traces.clear();
        p.vias.clear();
        let stack = p.board.thermal_stack.as_mut().unwrap();
        stack.convection = 0.;
        stack.cell_mm = 5.;
        let mut g = Grid::new(&p, 25.).unwrap();
        let i = g.cell(10., 10.);
        g.deposit(i, 0.25);
        for _ in 0..250 {
            g.advance(0.02, 25.);
        }
        let energy = g
            .temperature
            .iter()
            .zip(&g.capacity)
            .map(|(t, c)| (t - 25.) * c)
            .sum::<f64>();
        assert!((energy - 0.25).abs() < 1e-10);
        assert!(g.local(i) > g.local(i + g.rows * g.cols));
        assert!(g.local(i + g.rows * g.cols) > 25.);
    }
}
