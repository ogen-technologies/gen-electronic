//! Isothermal dry air, absolute chamber pressures, two atmospheric exhausts.
//! Orifice flow changes continuously between subsonic and choked regimes.
const ATM: f64 = 101325.;
const RT: f64 = 287.05 * 293.15;
const GAMMA: f64 = 1.4;
fn flow(p1: f64, p2: f64, area: f64) -> f64 {
    if area <= 0. || p1 == p2 {
        return 0.;
    }
    let high = p1.max(p2);
    let ratio = (p1.min(p2) / high).max((2. / (GAMMA + 1.)).powf(GAMMA / (GAMMA - 1.)));
    let term = ratio.powf(2. / GAMMA) - ratio.powf((GAMMA + 1.) / GAMMA);
    (p1 - p2).signum()
        * 0.7
        * area
        * high
        * (2. * GAMMA / (RT * (GAMMA - 1.)) * term.max(0.)).sqrt()
}
pub struct Cylinder {
    area: [f64; 2],
    mass: [f64; 2],
    dead: f64,
    travel: f64,
    supply: f64,
    port: f64,
    leak: f64,
    pub pressure: [f64; 2],
}
impl Cylinder {
    pub fn new(
        bore: f64,
        rod: f64,
        dead: f64,
        travel: f64,
        bar: f64,
        port: f64,
        leak: f64,
    ) -> Self {
        let circle = |mm: f64| std::f64::consts::PI * (mm * 0.0005).powi(2);
        let area = [circle(bore), circle(bore) - circle(rod)];
        let dead = dead * 1e-6;
        Self {
            area,
            mass: [ATM * dead / RT, ATM * (dead + area[1] * travel) / RT],
            dead,
            travel,
            supply: ATM + bar * 1e5,
            port: port * 1e-6,
            leak: leak * 1e-6,
            pressure: [ATM; 2],
        }
    }
    pub fn advance(&mut self, position: f64, demand: f64, dt: f64) -> f64 {
        let x = position.clamp(0., self.travel);
        let volumes = [
            self.dead + self.area[0] * x,
            self.dead + self.area[1] * (self.travel - x),
        ];
        // An energized 5/2 valve supplies A and exhausts B, its spring return reverses them.
        let targets = if demand >= 0.5 {
            [self.supply, ATM]
        } else {
            [ATM, self.supply]
        };
        for i in 0..2 {
            let p = self.mass[i] * RT / volumes[i];
            let mut dm = flow(targets[i], p, self.port) * dt;
            let equilibrium = (targets[i] - p) * volumes[i] / RT;
            dm = dm.clamp(equilibrium.min(0.), equilibrium.max(0.));
            let interim = (self.mass[i] + dm) * RT / volumes[i];
            let leak_eq = (ATM - interim) * volumes[i] / RT;
            dm += (flow(ATM, interim, self.leak) * dt).clamp(leak_eq.min(0.), leak_eq.max(0.));
            self.mass[i] += dm;
            self.pressure[i] = self.mass[i] * RT / volumes[i];
        }
        (self.pressure[0] - ATM) * self.area[0] - (self.pressure[1] - ATM) * self.area[1]
    }
    pub fn gauge(&self, i: usize) -> f64 {
        (self.pressure[i] - ATM) / 1e5
    }
}
