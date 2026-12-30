//! Byte-level I²C targets driven by the ESP32 bridge and converged pin voltages.
//! A burst reads a coherent sample even when the electrical clock advances between bytes.
use crate::catalog::value;
use crate::{ComponentInstance, DomainResult};
pub struct Target {
    reg: [u8; 256],
    words: [u16; 6],
    pointer: u8,
    index: usize,
    expecting_pointer: bool,
    deadline: f64,
    clock_fraction: f64,
    pending: bool,
    powered: bool,
    burst: [u8; 256],
}
fn bcd(n: u8) -> u8 {
    (n / 10) * 16 + n % 10
}
fn decimal(n: u8) -> u8 {
    (n >> 4) * 10 + (n & 15)
}
impl Target {
    pub fn new(k: &str) -> Self {
        let mut s = Self {
            reg: [0; 256],
            words: [0; 6],
            pointer: 0,
            index: 0,
            expecting_pointer: true,
            deadline: 0.,
            clock_fraction: 0.,
            pending: false,
            powered: false,
            burst: [0; 256],
        };
        match k {
            "ads1115" => s.words = [0, 0x8583, 0x8000, 0x7fff, 0, 0],
            "ina219" => s.words[0] = 0x399f,
            "ds3231" => {
                s.reg[3..7].copy_from_slice(&[1, 1, 1, 0]);
                s.reg[14] = 0x1c;
                s.reg[15] = 0x88;
            }
            "bme280" => {
                s.reg[0xd0] = 0x60;
                // Synthetic factory coefficients chosen for an invertible linear
                // transfer. Firmware still uses Bosch's published compensation.
                for (reg, coef) in [(0x88, 16384u16), (0x8a, 16384), (0x8e, 32768), (0xe1, 256)] {
                    s.reg[reg..reg + 2].copy_from_slice(&coef.to_le_bytes());
                }
                s.reg[0xf7..0xff].copy_from_slice(&[0x80, 0, 0, 0x80, 0, 0, 0x80, 0]);
            }
            _ => {}
        }
        s
    }
    fn tick_clock(&mut self) {
        for (reg, mask, limit) in [(0, 0x7f, 60), (1, 0x7f, 60)] {
            let n = decimal(self.reg[reg] & mask) + 1;
            self.reg[reg] = bcd(n % limit);
            if n < limit {
                return;
            }
        }
        let h = self.reg[2];
        let twelve = h & 0x40 != 0;
        let hour = if twelve {
            decimal(h & 0x1f) % 12 + if h & 0x20 != 0 { 12 } else { 0 }
        } else {
            decimal(h & 0x3f)
        };
        let next = (hour + 1) % 24;
        self.reg[2] = if twelve {
            0x40 | if next >= 12 { 0x20 } else { 0 }
                | bcd(if next % 12 == 0 { 12 } else { next % 12 })
        } else {
            bcd(next)
        };
        if next != 0 {
            return;
        }
        self.reg[3] = self.reg[3] % 7 + 1;
        let month = decimal(self.reg[5] & 0x1f);
        let year =
            decimal(self.reg[6]) as u16 + 2000 + if self.reg[5] & 128 != 0 { 100 } else { 0 };
        let days = match month {
            2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
            2 => 28,
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        };
        let day = decimal(self.reg[4]) + 1;
        if day <= days {
            self.reg[4] = bcd(day);
            return;
        }
        self.reg[4] = 1;
        if month < 12 {
            self.reg[5] = (self.reg[5] & 128) | bcd(month + 1);
        } else {
            self.reg[5] = (self.reg[5] & 128) ^ if year % 100 == 99 { 129 } else { 1 };
            self.reg[6] = bcd(((year + 1) % 100) as u8);
        }
    }
    fn rate(&self) -> f64 {
        [8., 16., 32., 64., 128., 250., 475., 860.][((self.words[1] >> 5) & 7) as usize]
    }
    pub fn advance(
        &mut self,
        k: &str,
        c: &ComponentInstance,
        v: &[f64],
        temp: f64,
        time: f64,
        dt: f64,
    ) {
        let (lo, hi) = crate::peripherals::supply_range(k);
        let power = (lo..=hi).contains(&(v[0] - v[1]));
        let k = crate::peripherals::family(k);
        let backup = k == "ds3231" && (2.3..=5.5).contains(&(v[4] - v[1]));
        if !power && !backup {
            if self.powered {
                *self = Self::new(k);
            }
            return;
        }
        self.powered = true;
        match k {
            "ds3231" => {
                if power || self.reg[14] & 0x80 == 0 {
                    self.clock_fraction += dt;
                    while self.clock_fraction >= 1. {
                        self.tick_clock();
                        self.clock_fraction -= 1.;
                    }
                }
                let t = (temp * 4.).round() as i16;
                self.reg[0x11..0x13].copy_from_slice(&(t << 6).to_be_bytes());
            }
            "ads1115" if self.pending && time >= self.deadline => {
                let cfg = self.words[1];
                let mux = ((cfg >> 12) & 7) as usize;
                let (a, b) = [
                    (4, 5),
                    (4, 7),
                    (5, 7),
                    (6, 7),
                    (4, 1),
                    (5, 1),
                    (6, 1),
                    (7, 1),
                ][mux];
                let fs = [6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256]
                    [((cfg >> 9) & 7) as usize];
                self.words[0] =
                    ((v[a] - v[b]) * 32768. / fs).round().clamp(-32768., 32767.) as i16 as u16;
                self.pending = cfg & 0x100 == 0;
                self.deadline = time + 1. / self.rate();
                if !self.pending {
                    self.words[1] |= 0x8000;
                }
            }
            "ina219"
                if self.words[0] & 7 != 0 && self.words[0] & 7 != 4 && time >= self.deadline =>
            {
                let cfg = self.words[0];
                let range = 0.04 * (1 << ((cfg >> 11) & 3)) as f64;
                let shunt = ((v[4] - v[5]).clamp(-range, range) / 1e-5)
                    .round()
                    .clamp(-32768., 32767.) as i16;
                let bus = ((v[5] - v[1]).max(0.) / 0.004).floor().min(8191.) as u16;
                if cfg & 1 != 0 {
                    self.words[1] = shunt as u16;
                }
                if cfg & 2 != 0 {
                    self.words[2] = bus << 3;
                }
                let current = self.words[1] as i16 as i64 * i64::from(self.words[5]) / 4096;
                let power = current * i64::from(self.words[2] >> 3) / 5000;
                self.words[4] = current as u16;
                self.words[3] = power.max(0) as u16;
                self.words[2] =
                    (self.words[2] & !7) | 2 | u16::from(current.abs() > 32767 || power > 65535);
                let period = |bits: u16| match bits {
                    0 => 84e-6,
                    1 => 148e-6,
                    2 => 276e-6,
                    3..=8 => 532e-6,
                    n => 532e-6 * (1u32 << (n - 8)) as f64,
                };
                self.deadline = if cfg & 4 == 0 {
                    f64::INFINITY
                } else {
                    time + period((cfg >> 7) & 15) + period((cfg >> 3) & 15)
                };
            }
            "bme280" if self.reg[0xf4] & 3 != 0 && time >= self.deadline => {
                let t = (262144. + 5120. * temp).round().clamp(0., 1048575.) as u32;
                let p = (1048576. - value(c, "pressure", 101325.) * 32768. / 6250.)
                    .round()
                    .clamp(0., 1048575.) as u32;
                for (r, n, on) in [
                    (0xf7, p, self.reg[0xf4] & 28 != 0),
                    (0xfa, t, self.reg[0xf4] & 224 != 0),
                ] {
                    if on {
                        self.reg[r..r + 3].copy_from_slice(&[
                            (n >> 12) as u8,
                            (n >> 4) as u8,
                            (n << 4) as u8,
                        ]);
                    }
                }
                if self.reg[0xf2] & 7 != 0 {
                    self.reg[0xfd..0xff].copy_from_slice(
                        &((value(c, "humidity", 50.) * 256.).round() as u16).to_be_bytes(),
                    );
                }
                if self.reg[0xf4] & 3 != 3 {
                    self.reg[0xf4] &= !3;
                }
                self.reg[0xf3] = 0;
                self.deadline = time + self.bme_period();
            }
            _ => {}
        }
    }
    fn bme_period(&self) -> f64 {
        let oversample = |c: u8| {
            if c == 0 {
                0.
            } else {
                (1 << ((c.min(5)) - 1)) as f64
            }
        };
        let f = self.reg[0xf4];
        (1.25
            + 2.3 * oversample(f >> 5)
            + 2.3 * oversample((f >> 2) & 7)
            + 2.3 * oversample(self.reg[0xf2] & 7)
            + 1.15)
            / 1000.
    }
    pub fn event(&mut self, k: &str, event: u16, time: f64) -> DomainResult<u8> {
        let k = crate::peripherals::family(k);
        let word = matches!(k, "ads1115" | "ina219");
        match event & 255 {
            0 => {
                self.index = 0;
                self.burst = self.reg;
                if word {
                    let n = usize::from(self.pointer);
                    let w = self.words.get(n).copied().unwrap_or(0xffff);
                    self.burst[0..2].copy_from_slice(&w.to_be_bytes());
                }
            }
            1 | 2 => {
                self.expecting_pointer = true;
                self.index = 0;
            }
            5 => {
                let b = (event >> 8) as u8;
                if self.expecting_pointer {
                    self.pointer = b;
                    self.index = 0;
                    self.expecting_pointer = false;
                    return Ok(0);
                }
                let n = usize::from(self.pointer);
                if word {
                    if n >= self.words.len() {
                        return Ok(1);
                    }
                    if self.index == 0 {
                        self.burst[0] = b;
                    } else if self.index == 1 {
                        let w = u16::from_be_bytes([self.burst[0], b]);
                        if k == "ads1115" {
                            match n {
                                1 => {
                                    let start = w & 0x8100 != 0x0100;
                                    self.words[1] = w & 0x7fff;
                                    if start {
                                        self.pending = true;
                                        self.deadline = time + 1. / self.rate();
                                    } else if !self.pending {
                                        self.words[1] |= 0x8000;
                                    }
                                }
                                2 | 3 => self.words[n] = w,
                                _ => return Ok(1),
                            }
                        } else {
                            match n {
                                0 if w & 0x8000 != 0 => *self = Self::new(k),
                                0 => {
                                    self.words[0] = w;
                                    self.deadline = time;
                                }
                                5 => self.words[5] = w & 0xfffe,
                                _ => return Ok(1),
                            }
                        }
                    } else {
                        return Ok(1);
                    }
                } else {
                    if k == "ds3231" && n <= 0x10 {
                        self.reg[n] = b;
                        if n == 0 {
                            self.clock_fraction = 0.;
                        }
                    }
                    if k == "bme280" {
                        match n {
                            0xe0 if b == 0xb6 => *self = Self::new(k),
                            0xf2 | 0xf4 | 0xf5 => {
                                self.reg[n] = b;
                                if n == 0xf4 && b & 3 != 0 {
                                    self.deadline = time + self.bme_period();
                                    self.reg[0xf3] = 8;
                                }
                            }
                            _ => return Ok(1),
                        }
                    }
                    self.pointer = self.pointer.wrapping_add(1);
                }
                self.index += 1;
            }
            6 => {
                let byte = if word {
                    self.burst[self.index % 2]
                } else {
                    let byte = self.burst[self.pointer as usize];
                    self.pointer = self.pointer.wrapping_add(1);
                    byte
                };
                self.index += 1;
                return Ok(byte);
            }
            _ => {}
        }
        Ok(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn write(s: &mut Target, k: &str, bytes: &[u8]) {
        s.event(k, 1, 0.).unwrap();
        for &b in bytes {
            assert_eq!(s.event(k, (u16::from(b) << 8) | 5, 0.).unwrap(), 0);
        }
    }
    fn read(s: &mut Target, k: &str, reg: u8, len: usize) -> Vec<u8> {
        write(s, k, &[reg]);
        s.event(k, 0, 0.).unwrap();
        (0..len).map(|_| s.event(k, 6, 0.).unwrap()).collect()
    }
    fn c() -> ComponentInstance {
        ComponentInstance {
            placement_locked: None,
            id: "test".into(),
            definition_id: "test".into(),
            reference: "U1".into(),
            position: crate::Point { x: 0., y: 0. },
            rotation: 0.,
            values: Default::default(),
        }
    }
    #[test]
    fn adc_converts_on_deadline_with_selected_range_and_signed_input() {
        let mut s = Target::new("ads1115");
        let mut v = [0.; 10];
        v[0] = 3.3;
        v[4] = 0.5;
        v[5] = 0.75;
        write(&mut s, "ads1115", &[1, 0x83, 0x83]);
        s.advance("ads1115", &c(), &v, 25., 0.001, 0.001);
        assert_eq!(read(&mut s, "ads1115", 0, 2), [0, 0]);
        s.advance("ads1115", &c(), &v, 25., 1. / 128., 0.007);
        assert_eq!(read(&mut s, "ads1115", 0, 2), (-2000i16).to_be_bytes());
        assert_ne!(s.words[1] & 0x8000, 0);
    }
    #[test]
    fn rtc_leap_day_and_coherent_burst_on_backup() {
        let mut s = Target::new("ds3231");
        write(&mut s, "ds3231", &[0, 0x59, 0x59, 0x23, 3, 0x28, 2, 0x24]);
        let v = [0., 0., 0., 0., 3., 0., 0., 0.];
        s.advance("ds3231", &c(), &v, 21.25, 1., 1.);
        assert_eq!(read(&mut s, "ds3231", 0, 7), [0, 0, 0, 4, 0x29, 2, 0x24]);
        assert_eq!(read(&mut s, "ds3231", 0x11, 2), [21, 64]);
    }
    #[test]
    fn shunt_calibration_and_bosch_compensation_match_inputs() {
        let mut s = Target::new("ina219");
        write(&mut s, "ina219", &[5, 0x10, 0]);
        s.advance(
            "ina219",
            &c(),
            &[3.3, 0., 0., 0., 4.01, 4., 0., 0.],
            25.,
            0.01,
            0.01,
        );
        assert_eq!(read(&mut s, "ina219", 4, 2), 1000u16.to_be_bytes());
        assert_eq!(s.words[2] >> 3, 1000);
        let mut s = Target::new("bme280");
        write(&mut s, "bme280", &[0xf2, 1]);
        write(&mut s, "bme280", &[0xf4, 0x25]);
        s.advance(
            "bme280",
            &c(),
            &[3.3, 0., 0., 0., 3.3, 0., 3.3, 0.],
            -4.5,
            0.02,
            0.02,
        );
        let w = read(&mut s, "bme280", 0xf7, 8);
        let raw = |i: usize| {
            (i32::from(w[i]) << 12 | i32::from(w[i + 1]) << 4 | i32::from(w[i + 2]) >> 4) as f64
        };
        assert!(((raw(3) - 262144.) / 5120. + 4.5).abs() < 0.001);
        assert!(((1048576. - raw(0)) * 6250. / 32768. - 101325.).abs() < 0.1);
        assert_eq!(u16::from_be_bytes([w[6], w[7]]) as f64 / 256., 50.);
    }
}
