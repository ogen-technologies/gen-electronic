// Archives are named by their digest, as consumed by the Rust firmware manager.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pinned } from "./pinned-download.mjs";
const target = process.argv[2] ?? process.platform;
if (!["linux", "win32"].includes(target))
  throw Error("Choisissez linux ou win32.");
const manifest = JSON.parse(
  await readFile(
    "data/native/toolchain" +
      (target === "win32" ? ".windows" : "") +
      ".lock.json",
  ),
);
const destination = resolve(
  process.argv[3] ?? "release/sdk-" + target + "-x64",
);
await mkdir(destination, { recursive: true });
for (const file of manifest.archives)
  await pinned(destination, { ...file, sha256: file.checksum }, file.checksum);
await writeFile(
  join(destination, "manifest.json"),
  JSON.stringify(manifest, null, 2),
);
console.log("Kit ESP32 hors ligne vérifié · " + destination);
