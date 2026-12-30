//! Nominal 11 dB transfer, including the high-end knee, for the emulated 1107 mV Vref.
//! Calibration coefficients: ESP-IDF v5.5.5 adc_cali_line_fitting.c (Espressif, Apache-2.0).
//! https://github.com/espressif/esp-idf/blob/v5.5.5/components/esp_adc/esp32/adc_cali_line_fitting.c
const LOW: [[u32; 20]; 2] = [
    [
        2240, 2297, 2352, 2405, 2457, 2512, 2564, 2616, 2664, 2709, 2754, 2795, 2832, 2868, 2903,
        2937, 2969, 3000, 3030, 3060,
    ],
    [
        2238, 2293, 2347, 2399, 2451, 2507, 2561, 2613, 2662, 2710, 2754, 2792, 2831, 2869, 2904,
        2937, 2968, 2999, 3029, 3059,
    ],
];
const HIGH: [[u32; 20]; 2] = [
    [
        2667, 2706, 2745, 2780, 2813, 2844, 2873, 2901, 2928, 2956, 2982, 3006, 3032, 3059, 3084,
        3110, 3135, 3160, 3184, 3209,
    ],
    [
        2657, 2698, 2738, 2774, 2807, 2838, 2867, 2894, 2921, 2946, 2971, 2996, 3020, 3043, 3067,
        3092, 3116, 3139, 3162, 3185,
    ],
];
fn millivolts(unit: usize, raw: u32) -> u32 {
    let coefficient = 1107 * [196602, 197170][unit] / 4096;
    let linear = (coefficient * raw + 32768) / 65536 + [142, 128][unit];
    if raw < 2880 {
        return linear;
    }
    let i = ((raw - 2880) / 64) as usize;
    let dy = (raw - 2880) % 64;
    let voltage = (LOW[unit][i] * 93 * (64 - dy)
        + HIGH[unit][i] * 107 * (64 - dy)
        + LOW[unit][i + 1] * 93 * dy
        + HIGH[unit][i + 1] * 107 * dy
        + 6400)
        / 12800;
    if raw <= 2944 {
        (linear * (64 - (raw - 2880)) + voltage * (raw - 2880) + 32) / 64
    } else {
        voltage
    }
}
pub(super) fn quantize(channel: u8, voltage: f64) -> u16 {
    let unit = usize::from(channel >= 8);
    let target = voltage.clamp(0., 3.3) * 1000.;
    let (mut low, mut high) = (0, 4095);
    while low < high {
        let mid = (low + high) / 2;
        if (millivolts(unit, mid) as f64) < target {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    if low > 0
        && (millivolts(unit, low - 1) as f64 - target).abs()
            < (millivolts(unit, low) as f64 - target).abs()
    {
        low -= 1;
    }
    low as u16
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nominal_calibrated_reading_round_trips_and_saturates_at_the_actual_knee() {
        for channel in [0, 6, 8, 17] {
            let unit = usize::from(channel >= 8);
            for mv in (150..=3080).step_by(17) {
                let raw = quantize(channel, mv as f64 / 1000.);
                assert!((millivolts(unit, raw as u32) as i32 - mv).abs() <= 2);
            }
            assert_eq!(quantize(channel, 0.), 0);
            assert_eq!(quantize(channel, 3.3), 4095);
        }
    }
    #[test]
    fn raw_values_are_monotonic_across_the_linear_to_nonlinear_transition() {
        for channel in [6, 8] {
            let mut last = 0;
            for mv in 0..=3300 {
                let next = quantize(channel, mv as f64 / 1000.);
                assert!(next >= last);
                last = next;
            }
        }
    }
}
