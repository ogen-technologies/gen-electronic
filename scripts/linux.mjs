import { spawnSync } from "node:child_process";
import { writeDebianControl } from "./debian-package.mjs";
import { sourceRevision, stamp } from "./release/source.mjs";
import { digest } from "./pinned-download.mjs";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { licenses } from "./notices.mjs";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const metadata = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
function run(bin, args, options = {}) {
  const result = spawnSync(bin, args, {
    cwd: root,
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(`${bin} a échoué (code ${result.status ?? "signal"}).`);
  return result;
}

const require = createRequire(import.meta.url);
function runtime() {
  try {
    return require("electron");
  } catch {
    throw Error(
      "Electron manque. Exécutez npm run setup puis vérifiez l’accès au téléchargement d’Electron.",
    );
  }
}
async function packageLinux() {
  const source = await sourceRevision();
  if (!source.clean)
    console.log(
      "Construction locale hors révision Git propre. Ce paquet ne pourra pas être qualifié.",
    );

  // Notices include target-specific crates absent from a native build alone.
  run(process.execPath, ["scripts/cargo.mjs", "fetch", "--locked"]);
  run("npm", ["run", "build:engines"]);
  run("npm", ["run", "check:desktop"]);
  run("npm", ["run", "build"]);
  run(process.execPath, [
    "scripts/cargo.mjs",
    "build",
    "--locked",
    "--release",
    "-p",
    "gen-host",
  ]);
  const architecture = spawnSync("dpkg", ["--print-architecture"], {
    encoding: "utf8",
  });
  if (architecture.status !== 0)
    throw Error("dpkg est requis pour produire le paquet Ubuntu.");
  const arch = architecture.stdout.trim();
  if (arch !== "amd64")
    throw Error(`Architecture non prise en charge : ${arch}/${process.arch}`);
  const output = resolve(
    process.env.GEN_RELEASE_ROOT ?? join(root, "release"),
    "linux",
  );
  await mkdir(output, { recursive: true });
  const stage = await mkdtemp(join(output, ".stage-"));
  try {
    const installerOnly = process.argv.includes("--installer-only");
    const packageRoot = join(stage, "deb");
    const app = join(packageRoot, "usr/lib/gen-electronic");
    await mkdir(dirname(app), { recursive: true });
    await cp(dirname(runtime()), app, { recursive: true });
    // Electron discovers resources/app/package.json when started as the packaged binary.
    await rm(join(app, "resources/default_app.asar"), { force: true });
    await rm(join(app, "electron.d.ts"), { force: true });
    await rename(join(app, "electron"), join(app, "gen-electronic"));
    await mkdir(join(app, "resources/app"), { recursive: true });
    for (const name of (await readdir(join(root, "apps/electron"))).filter(
      (name) => name.endsWith(".cjs") || name === "package.json",
    ))
      await cp(
        join(root, "apps/electron", name),
        join(app, "resources/app", name),
      );
    await cp(
      join(root, "target/release/gen-host"),
      join(app, "resources/gen-host"),
    );
    await cp(
      join(root, ".tooling/native/runtime"),
      join(app, "resources/native"),
      { recursive: true },
    );
    await cp(join(root, "dist"), join(app, "resources/ui"), {
      recursive: true,
    });
    await cp(
      join(root, "apps/desktop/src-tauri/icons/icon.png"),
      join(app, "resources/icon.png"),
    );
    await cp(join(root, "LICENSE"), join(app, "LICENSE-GenElectronic.txt"));
    await writeFile(join(app, "THIRD_PARTY_NOTICES.txt"), await licenses(root));
    const launcher = (directory) =>
      `#!/bin/sh\nset -eu\n${directory}\nif [ "\${1:-}" = "--check" ]; then\n  exec env ELECTRON_RUN_AS_NODE=1 "$app_dir/gen-electronic" "$app_dir/resources/app/check.cjs"\nfi\nexec "$app_dir/gen-electronic" "$@"\n`;
    await writeFile(
      join(app, "GenElectronic"),
      launcher('app_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)'),
    );
    for (const name of [
      "GenElectronic",
      "gen-electronic",
      "chrome-sandbox",
      "chrome_crashpad_handler",
      "resources/gen-host",
    ])
      await chmod(join(app, name), 0o755);
    await stamp(join(app, "resources"), source);
    run(join(app, "GenElectronic"), ["--check"]);
    for (const path of [
      "DEBIAN",
      "usr/bin",
      "usr/share/applications",
      "usr/share/mime/packages",
      "usr/share/icons/hicolor/256x256/apps",
      "usr/share/icons/hicolor/scalable/apps",
      "usr/share/doc/gen-electronic",
    ])
      await mkdir(join(packageRoot, path), { recursive: true });
    // dpkg records the original Chromium helper as root-owned and setuid.
    await chmod(join(app, "chrome-sandbox"), 0o4755);
    await cp(
      join(app, "resources/icon.png"),
      join(
        packageRoot,
        "usr/share/icons/hicolor/256x256/apps/com.genelectronic.studio.png",
      ),
    );
    await cp(
      join(app, "resources/ui/brand/logo.svg"),
      join(
        packageRoot,
        "usr/share/icons/hicolor/scalable/apps/com.genelectronic.studio.svg",
      ),
    );
    await cp(
      join(app, "THIRD_PARTY_NOTICES.txt"),
      join(packageRoot, "usr/share/doc/gen-electronic/THIRD_PARTY_NOTICES.txt"),
    );
    const desktop = join(
      packageRoot,
      "usr/share/applications/com.genelectronic.studio.desktop",
    );
    await cp(
      join(root, "packaging/gen-electronic.xml"),
      join(packageRoot, "usr/share/mime/packages/gen-electronic.xml"),
    );
    await cp(
      join(root, "apps/electron/com.genelectronic.studio.desktop"),
      desktop,
    );
    await writeFile(
      join(packageRoot, "usr/bin/gen-electronic"),
      launcher("app_dir=/usr/lib/gen-electronic"),
    );
    await chmod(join(packageRoot, "usr/bin/gen-electronic"), 0o755);
    await writeDebianControl({
      app,
      packageRoot,
      stage,
      version: metadata.version,
      arch,
    });
    run("desktop-file-validate", [desktop]);
    const deb = `gen-electronic_${metadata.version}_${arch}.deb`;
    run("dpkg-deb", [
      "--root-owner-group",
      "--build",
      packageRoot,
      join(stage, deb),
    ]);
    const packages = [deb];
    if (!installerOnly) {
      const portable = `gen-electronic-${metadata.version}-linux-${arch}.tar.gz`;
      const unpacked = join(stage, "GenElectronic");
      await chmod(join(app, "chrome-sandbox"), 0o755);
      await rename(app, unpacked);
      run("tar", [
        "--owner=0",
        "--group=0",
        "--numeric-owner",
        "-czf",
        join(stage, portable),
        "-C",
        stage,
        "GenElectronic",
      ]);
      packages.push(portable);
      const destination = join(output, "GenElectronic");
      const previous = join(stage, "previous");
      if (existsSync(destination)) await rename(destination, previous);
      try {
        await rename(unpacked, destination);
      } catch (error) {
        if (existsSync(previous)) await rename(previous, destination);
        throw error;
      }
    }
    const sums = [];
    for (const name of packages)
      sums.push((await digest(join(stage, name))) + "  " + name);
    await writeFile(join(stage, "SHA256SUMS"), sums.join("\n") + "\n");
    for (const name of [...packages, "SHA256SUMS"])
      await rename(join(stage, name), join(output, name));
    console.log(
      `\nApplication Ubuntu Electron créée : ${join(output, deb)}\nInstallation : sudo apt install "${join(output, deb)}"\nPuis ouvrir Gen Electronic dans le menu Applications.\nContrôle graphique sur un bureau : gen-electronic --smoke-test`,
    );
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
try {
  if (process.platform !== "linux" || process.arch !== "x64")
    throw Error(
      "Ce paquet cible Ubuntu x64. Pour le navigateur, utilisez npm run dev.",
    );
  await packageLinux();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
