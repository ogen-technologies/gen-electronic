import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";

// Render each size from the vector, including the small Windows taskbar icons.
const desktop = new URL("../apps/desktop/", import.meta.url);
const svg = await readFile(new URL("public/brand/logo.svg", desktop));
const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const png = new Map();
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
try {
  const page = await browser.newPage({ colorScheme: "light" });
  await page.setContent(
    `<body style="margin:0"><img src="data:image/svg+xml;base64,${svg.toString("base64")}"></body>`,
  );
  const logo = page.locator("img");
  for (const size of sizes) {
    await logo.evaluate(async (img, width) => {
      img.width = img.height = width;
      await img.decode();
    }, size);
    png.set(size, await logo.screenshot({ omitBackground: true }));
  }
} finally {
  await browser.close();
}

// ICO stores a little-endian directory followed by the individual PNGs.
function ico() {
  const frames = sizes.filter((size) => size <= 256);
  const directory = Buffer.alloc(6 + 16 * frames.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [i, size] of frames.entries()) {
    const entry = 6 + 16 * i;
    directory[entry] = directory[entry + 1] = size % 256;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.get(size).length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.get(size).length;
  }
  return Buffer.concat([directory, ...frames.map((size) => png.get(size))]);
}

// ICNS tags distinguish standard and Retina representations of the same size.
function icns() {
  const frames = {
    icp4: 16,
    icp5: 32,
    icp6: 64,
    ic07: 128,
    ic08: 256,
    ic09: 512,
    ic10: 1024,
    ic11: 32,
    ic12: 64,
    ic13: 256,
    ic14: 512,
  };
  function chunk(tag, data) {
    const header = Buffer.alloc(8);
    header.write(tag);
    header.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([header, data]);
  }
  const icons = Object.entries(frames).map(([tag, size]) =>
    chunk(tag, png.get(size)),
  );
  return chunk("icns", Buffer.concat(icons));
}

for (const [name, data] of [
  ["assets/brand/logo.png", png.get(1024)],
  ["public/brand/logo-128.png", png.get(128)],
  ["src-tauri/icons/icon.png", png.get(256)],
  ["src-tauri/icons/icon.ico", ico()],
  ["src-tauri/icons/icon.icns", icns()],
]) {
  await writeFile(new URL(name, desktop), data);
}
