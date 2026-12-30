import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compatibleHelper } from "./electron-runtime.mjs";
import { host, rustTools } from "./toolchain.mjs";

const tools = rustTools();
const preflight = process.argv.includes("--preflight");
const metadata = JSON.parse(readFileSync("package.json", "utf8"));
const nodeMinimum = metadata.engines.node.replace(/^>=/, "");
const rustMinimum = readFileSync("Cargo.toml", "utf8").match(
  /^rust-version = "([^"]+)"/m,
)[1];
const probe = (bin, args, options = {}) =>
  spawnSync(bin, args, {
    encoding: "utf8",
    timeout: 10000,
    input: "",
    ...options,
  });

function report(ok, name, detail, required = false) {
  if (!ok && required) process.exitCode = 1;
  console.log((ok ? "✓ " : required ? "✗ " : "– ") + name + " · " + detail);
}
function version(name, actual, minimum, advice) {
  const [major, minor] = minimum.split(".").map(Number);
  const [a, b] = (actual || "").split(".").map(Number);
  const ok = a > major || (a === major && b >= minor);
  report(
    ok,
    name,
    ok
      ? actual
      : `${actual || "absent"} · version ≥ ${minimum} requise. ${advice}`,
    true,
  );
  return ok;
}
function installed(name, bin, args, options) {
  const result = probe(bin, args, options);
  const line = (result.stdout || result.stderr || "")
    .split("\n")
    .map((v) => v.trim())
    .find((v) => v && !/^\*+$/.test(v));
  report(
    result.status === 0,
    name,
    result.status === 0 ? line || "disponible" : "non détecté",
  );
}

console.log(`Préparation de l’atelier · ${process.platform} ${process.arch}`);
version(
  "Node.js",
  process.versions.node,
  nodeMinimum,
  "Utilisez Node.js 24 avec npm.",
);
const rustAdvice =
  "Installez Rust stable via rustup ou vérifiez GEN_RUST_TOOLCHAIN.";
const rustVersion = (bin) =>
  probe(bin, ["--version"], { env: tools.env }).stdout?.match(
    /\d+\.\d+\.\d+/,
  )?.[0];
version("Cargo", rustVersion(tools.cargo), rustMinimum, rustAdvice);
if (version("Rust", rustVersion(tools.rustc), rustMinimum, rustAdvice)) {
  // A working linker can be discovered by rustc even when it isn't on PATH (MSVC).
  const dir = mkdtempSync(join(tmpdir(), "gen-electronic-doctor-"));
  try {
    const source = join(dir, "probe.rs");
    writeFileSync(source, "fn main() {}\n");
    const link = probe(
      tools.rustc,
      ["--edition=2024", "--out-dir", dir, source],
      { env: tools.env, timeout: 30000 },
    );
    report(
      link.status === 0,
      "Compilation et édition de liens",
      link.status === 0
        ? "programme Rust compilé"
        : `${link.stderr?.split("\n")[0] || link.error?.message} · Voir docs/demarrage.md`,
      true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (preflight) {
  if (!process.exitCode) console.log("Prérequis de compilation disponibles.");
  process.exit(process.exitCode ?? 0);
}

const missing = Object.entries({
  ...metadata.dependencies,
  ...metadata.devDependencies,
})
  .filter(([name, version]) => {
    try {
      return (
        JSON.parse(
          readFileSync(join("node_modules", name, "package.json"), "utf8"),
        ).version !== version
      );
    } catch {
      return true;
    }
  })
  .map(([name]) => name);
report(
  !missing.length,
  "Dépendances npm",
  missing.length
    ? `${missing.join(", ")} · lancez npm run setup`
    : "versions attendues",
  true,
);

console.log("\nOutils complémentaires");
installed("rustfmt · npm run check", tools.cargo, ["fmt", "--version"], {
  env: tools.env,
});
installed("Git · contributions et livraisons", "git", ["--version"]);
if (process.platform === "linux") {
  installed("C++ · CAO", "c++", ["--version"]);
  installed("curl · archives natives", "curl", ["--version"]);
  installed("dpkg-deb · CAO et paquets", "dpkg-deb", ["--version"]);
  installed("make · ngspice", "make", ["--version"]);
  // Importing electron's entry point can trigger a runtime download.
  const runtime = resolve("node_modules/electron/dist/electron");
  if (existsSync(runtime)) {
    const result = probe("ldd", [runtime], {
      env: { ...process.env, LC_ALL: "C" },
    });
    const missing = (result.stdout || "")
      .split("\n")
      .filter((line) => line.includes("not found"));
    const ok = result.status === 0 && !missing.length;
    report(
      ok,
      "Electron",
      ok
        ? "test graphique avec npm run test:desktop"
        : missing.join(", ").trim() || "ldd indisponible",
    );
    const helper = await compatibleHelper(runtime);
    if (helper) report(true, "Isolation Chromium", helper);
  } else report(false, "Electron", "runtime téléchargé au premier npm start");
  const gtk = probe("pkg-config", ["--exists", "gtk+-3.0", "webkit2gtk-4.1"]);
  report(gtk.status === 0, "Tauri GTK/WebKit", "interface alternative");
}

console.log("\nMoteurs de simulation");
let engines;
if (existsSync(host)) {
  const result = probe(host, ["--engines"]);
  try {
    if (result.status === 0) engines = JSON.parse(result.stdout);
  } catch {
    /* Missing or outdated discovery protocol. */
  }
}
if (Array.isArray(engines) && engines.length) {
  for (const e of engines) {
    if (e.id === "freerouting") continue;
    report(
      e.available,
      e.name,
      e.id === "llama" && e.available
        ? "Adresse configurée. Test de connexion avec npm run verify:native."
        : e.detail,
    );
  }
} else {
  report(
    false,
    "Cœur local",
    "lancez npm run build:core pour détecter les moteurs intégrés",
  );
  installed("ngspice", process.env.GEN_NGSPICE || "ngspice", ["--version"]);
  installed("KiCad", process.env.GEN_KICAD_CLI || "kicad-cli", ["version"]);
  installed("esptool", process.env.GEN_ESPTOOL || "esptool", ["version"]);
}
installed("ESP-IDF", process.env.GEN_IDF_PY || "idf.py", ["--version"]);
installed("QEMU ESP32", process.env.GEN_QEMU_ESP32 || "qemu-system-xtensa", [
  "--version",
]);
console.log(
  process.exitCode
    ? "\nCorrigez les lignes ✗ puis lancez npm run setup."
    : "\nPrêt pour npm run dev. Les lignes – indiquent les options absentes.",
);
