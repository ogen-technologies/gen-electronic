//! Device command decoders, driven by electrical GPIO edges or native I²C transactions.
#[derive(Clone)]
pub struct Lcd {
    ram: [u8; 128],
    pub cgram: [u8; 64],
    address: u8,
    cgram_mode: bool,
    four: bool,
    nibble: Option<(u8, bool)>,
    pub enabled: bool,
    increment: bool,
    shift: i32,
    pub latch: u8,
    busy: f64,
}
impl Default for Lcd {
    fn default() -> Self {
        Self {
            ram: [b' '; 128],
            cgram: [0; 64],
            address: 0,
            cgram_mode: false,
            four: false,
            nibble: None,
            enabled: false,
            increment: true,
            shift: 0,
            latch: 0,
            busy: 0.,
        }
    }
}
impl Lcd {
    pub fn edge(&mut self, data: u8, rs: bool, time: f64) {
        if self.four {
            if let Some((high, old_rs)) = self.nibble.take() {
                if old_rs == rs {
                    self.byte(high | (data >> 4), rs, time);
                }
            } else {
                self.nibble = Some((data & 0xf0, rs));
            }
        } else {
            self.byte(data, rs, time);
        }
    }
    fn byte(&mut self, data: u8, rs: bool, time: f64) {
        if time + 1e-9 < self.busy {
            return;
        }
        self.busy = time + 37e-6;
        if rs {
            if self.cgram_mode {
                self.cgram[(self.address & 63) as usize] = data & 31;
            } else {
                self.ram[(self.address & 127) as usize] = data;
            }
            self.address = if self.increment {
                self.address.wrapping_add(1)
            } else {
                self.address.wrapping_sub(1)
            } & 127;
        } else if data & 0x80 != 0 {
            self.address = data & 127;
            self.cgram_mode = false;
        } else if data & 0x40 != 0 {
            self.address = data & 63;
            self.cgram_mode = true;
        } else if data & 0x20 != 0 {
            self.four = data & 0x10 == 0;
        } else if data & 0x10 != 0 {
            let delta = if data & 4 != 0 { -1 } else { 1 };
            if data & 8 != 0 {
                self.shift += delta;
            } else {
                self.address = self.address.wrapping_add(delta as u8) & 127;
            }
        } else if data & 8 != 0 {
            self.enabled = data & 4 != 0;
        } else if data & 4 != 0 {
            self.increment = data & 2 != 0;
        } else if data & 3 != 0 {
            if data == 1 {
                self.ram.fill(b' ');
            }
            self.address = 0;
            self.shift = 0;
            self.cgram_mode = false;
            self.busy = time + 0.00152;
        }
    }
    pub fn pcf(&mut self, data: u8, time: f64) -> Result<(), String> {
        if self.latch & 4 != 0 && data & 4 == 0 {
            if data & 2 != 0 {
                return Err("LCD : lecture RW non prise en charge ; reliez RW à GND ou utilisez les écritures PCF8574.".into());
            }
            self.edge(data & 0xf0, data & 1 != 0, time);
        }
        self.latch = data;
        Ok(())
    }
    pub fn text(&self, cols: usize, rows: usize, powered: bool) -> Vec<String> {
        (0..rows)
            .map(|row| {
                (0..cols)
                    .map(|col| {
                        if !powered || !self.enabled {
                            return ' ';
                        }
                        let base = [0, 64, cols, 64 + cols][row];
                        let addr = (base / 64) * 64
                            + ((base % 64 + col) as i32 + self.shift).rem_euclid(40) as usize;
                        let byte = self.ram[addr & 127];
                        if byte < 8 {
                            char::from_u32(0x2580 + byte as u32).unwrap()
                        } else if byte.is_ascii_graphic() || byte == 32 {
                            byte as char
                        } else {
                            '·'
                        }
                    })
                    .collect()
            })
            .collect()
    }
}

#[derive(Clone)]
pub struct Oled {
    pub ram: [u8; 1024],
    pub enabled: bool,
    pub inverted: bool,
    pub all_on: bool,
    pub segment_reverse: bool,
    pub com_reverse: bool,
    pub offset: u8,
    pub start_line: u8,
    mode: u8,
    column: usize,
    page: usize,
    columns: [usize; 2],
    pages: [usize; 2],
    control: u8,
    first: bool,
    command: u8,
    args: Vec<u8>,
    remaining: usize,
}
impl Default for Oled {
    fn default() -> Self {
        Self {
            ram: [0; 1024],
            enabled: false,
            inverted: false,
            all_on: false,
            segment_reverse: false,
            com_reverse: false,
            offset: 0,
            start_line: 0,
            mode: 2,
            column: 0,
            page: 0,
            columns: [0, 127],
            pages: [0, 7],
            control: 0,
            first: true,
            command: 0,
            args: vec![],
            remaining: 0,
        }
    }
}
impl Oled {
    pub fn start(&mut self) {
        self.first = true;
    }
    pub fn write(&mut self, data: u8) -> Result<(), String> {
        if self.first {
            self.control = data;
            self.first = false;
            return Ok(());
        }
        let control = self.control;
        if control & 0x40 != 0 {
            self.ram[self.page.min(7) * 128 + self.column.min(127)] = data;
            if self.mode == 1 {
                self.page += 1;
                if self.page > self.pages[1] {
                    self.page = self.pages[0];
                    self.column += 1;
                }
            } else {
                self.column += 1;
                if self.column > self.columns[1] {
                    self.column = self.columns[0];
                    if self.mode == 0 {
                        self.page += 1;
                    }
                }
            }
            if self.column > self.columns[1] {
                self.column = self.columns[0];
            }
            if self.page > self.pages[1] {
                self.page = self.pages[0];
            }
        } else if self.remaining > 0 {
            self.args.push(data);
            self.remaining -= 1;
            if self.remaining == 0 {
                match self.command {
                    0x20 => self.mode = self.args[0] & 3,
                    0x21 => {
                        self.columns = [
                            self.args[0].min(127) as usize,
                            self.args[1].min(127) as usize,
                        ];
                        self.column = self.columns[0];
                    }
                    0x22 => {
                        self.pages = [(self.args[0] & 7) as usize, (self.args[1] & 7) as usize];
                        self.page = self.pages[0];
                    }
                    0xd3 => self.offset = self.args[0] & 63,
                    _ => {}
                }
            }
        } else {
            match data {
                0xae => self.enabled = false,
                0xaf => self.enabled = true,
                0xa4 => self.all_on = false,
                0xa5 => self.all_on = true,
                0xa6 => self.inverted = false,
                0xa7 => self.inverted = true,
                0xa0 => self.segment_reverse = false,
                0xa1 => self.segment_reverse = true,
                0xc0 => self.com_reverse = false,
                0xc8 => self.com_reverse = true,
                0x00..=0x0f => self.column = (self.column & 0x70) | data as usize,
                0x10..=0x1f => self.column = (self.column & 15) | (((data & 7) as usize) << 4),
                0xb0..=0xb7 => self.page = (data & 7) as usize,
                0x40..=0x7f => self.start_line = data & 63,
                0x21 | 0x22 => {
                    self.command = data;
                    self.args.clear();
                    self.remaining = 2;
                }
                0x20 | 0x81 | 0x8d | 0xa8 | 0xd3 | 0xd5 | 0xd9 | 0xda | 0xdb => {
                    self.command = data;
                    self.args.clear();
                    self.remaining = 1;
                }
                0x2e => {}
                0x26 | 0x27 | 0x29 | 0x2a | 0x2f | 0xa3 => {
                    return Err(
                        "SSD1306 : défilement matériel non modélisé ; utilisez le framebuffer."
                            .into(),
                    );
                }
                _ => {}
            }
        }
        self.first = control & 0x80 != 0;
        Ok(())
    }
    pub fn pixels(&self, height: usize, powered: bool) -> Vec<u32> {
        let mut lit = vec![];
        if !powered || !self.enabled {
            return lit;
        }
        for y in 0..height {
            for x in 0..128 {
                let sx = if self.segment_reverse { 127 - x } else { x };
                let sy = ((if self.com_reverse { height - 1 - y } else { y })
                    + self.offset as usize
                    + self.start_line as usize)
                    % height;
                let on = self.all_on || self.ram[(sy / 8) * 128 + sx] & (1 << (sy % 8)) != 0;
                if on ^ self.inverted {
                    lit.push((y * 128 + x) as u32);
                }
            }
        }
        lit
    }
}
