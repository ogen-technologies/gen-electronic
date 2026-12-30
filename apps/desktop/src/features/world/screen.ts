import type { PeripheralReading } from "../../../../../packages/contracts";
// One bitmap renderer serves the live device tray and textures in the physical scene.
export function drawScreen(
  canvas: HTMLCanvasElement,
  reading: PeripheralReading | undefined,
  kind: string,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = 512;
  canvas.height = kind.startsWith("lcd") ? 160 : 256;
  ctx.fillStyle = kind.startsWith("lcd") ? "#183a29" : "#060e18";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!reading) return;
  if (kind.startsWith("lcd")) {
    ctx.fillStyle = "#b9efbb";
    ctx.font = `${Math.min(reading.height === 4 ? 30 : 48, 480 / reading.width / 0.61)}px monospace`;
    ctx.textBaseline = "top";
    reading.text.forEach((line, row) =>
      [...line].forEach((ch, col) =>
        ctx.fillText(
          ch,
          12 + (col * (canvas.width - 24)) / reading.width,
          8 + (row * (canvas.height - 16)) / reading.height,
        ),
      ),
    );
    // HD44780 custom character codes 0..7 use the transmitted CGRAM bitmap.
    reading.text.forEach((line, row) =>
      [...line].forEach((ch, col) => {
        const glyph = ch.codePointAt(0)! - 0x2580;
        if (glyph < 0 || glyph > 7) return;
        const cw = (canvas.width - 24) / reading.width,
          chh = (canvas.height - 16) / reading.height;
        ctx.fillStyle = "#183a29";
        ctx.fillRect(12 + col * cw, 8 + row * chh, cw, chh);
        ctx.fillStyle = "#b9efbb";
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 5; x++)
            if ((reading.pixels[glyph * 8 + y] ?? 0) & (1 << (4 - x)))
              ctx.fillRect(
                12 + col * cw + (x * cw) / 6,
                8 + row * chh + (y * chh) / 9,
                cw / 7,
                chh / 10,
              );
      }),
    );
  } else if (kind === "seven_segment") {
    const segments = [
      [140, 24, 160, 16],
      [292, 38, 16, 80],
      [292, 130, 16, 80],
      [140, 208, 160, 16],
      [124, 130, 16, 80],
      [124, 38, 16, 80],
      [140, 116, 160, 16],
      [330, 206, 16, 16],
    ] as const;
    segments.forEach((s, i) => {
      ctx.fillStyle = reading.pixels.includes(i) ? "#ff5366" : "#351c26";
      ctx.fillRect(s[0], s[1], s[2], s[3]);
    });
  } else {
    const w = reading.width || 128,
      h = reading.height || 64;
    ctx.fillStyle = kind === "led_matrix" ? "#ff5366" : "#9ee9ff";
    reading.pixels.forEach((i) =>
      ctx.fillRect(
        ((i % w) * canvas.width) / w,
        (Math.floor(i / w) * canvas.height) / h,
        canvas.width / w,
        canvas.height / h,
      ),
    );
  }
}
