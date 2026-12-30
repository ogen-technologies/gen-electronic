import { windowsStructural } from "./windows-structural.mjs";
import { embedWindowsIcon, windowsSetup } from "./release/windows-setup.mjs";
import { sourceRevision, stamp } from "./release/source.mjs";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, pinned, run } from "./pinned-download.mjs";
import { licenses } from "./notices.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  win = process.platform === "win32";
process.chdir(root);
const source = await sourceRevision();
const version = source.version;
const lock = JSON.parse(
  await readFile("data/native/windows-engines.lock.json"),
);
if (!win && !process.argv.includes("--cross"))
  throw Error(
    "Depuis Linux, passez --cross avec GEN_WINDOWS_HOST, GEN_WINDOWS_CC et GEN_WINDOWS_CXX.",
  );
const cache = resolve(process.env.GEN_WINDOWS_CACHE ?? ".tooling/windows");
const release = resolve(process.env.GEN_RELEASE_ROOT ?? "release", "windows");
await mkdir(release, { recursive: true });
await mkdir(cache, { recursive: true });
const stage = await mkdtemp(join(release, ".pack-"));
const app = join(stage, "GenElectronic"),
  resources = join(app, "resources"),
  native = join(resources, "native");
function unzip(file, to) {
  win
    ? run(process.env.GEN_ARCHIVE_TOOL ?? "tar", ["-xf", file, "-C", to])
    : run("unzip", ["-oq", file, "-d", to]);
}
async function copy(from, to) {
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to, { recursive: true });
}
async function addHashes(dir, base = "", out = {}) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = base + entry.name;
    if (entry.isDirectory())
      await addHashes(join(dir, entry.name), rel + "/", out);
    else out[rel] = await digest(join(dir, entry.name));
  }
  return out;
}
try {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw Error("Lancez npm run build:windows.");
  run(process.execPath, ["scripts/cargo.mjs", "fetch", "--locked"]);
  run(process.execPath, [npmCli, "run", "build"]);
  if (win)
    run(process.execPath, [
      "scripts/cargo.mjs",
      "build",
      "--release",
      "--locked",
      "-p",
      "gen-host",
    ]);
  const host = win
    ? resolve("target/release/gen-host.exe")
    : process.env.GEN_WINDOWS_HOST;
  if (!host || (await readFile(host)).readUInt16LE() !== 0x5a4d)
    throw Error("Hôte PE x64 requis.");
  await mkdir(app);
  unzip(await pinned(cache, lock.upstream.electron), app);
  await rename(join(app, "electron.exe"), join(app, "GenElectronic.exe"));
  await rm(join(resources, "default_app.asar"), { force: true });
  await writeFile(
    join(app, "version"),
    lock.upstream.electron.name.match(/electron-v([^/]+?)-win32/)[1],
  );
  for (const name of (await readdir("apps/electron")).filter(
    (n) => n.endsWith(".cjs") || n === "package.json",
  ))
    await copy(join("apps/electron", name), join(resources, "app", name));
  await copy("dist", join(resources, "ui"));
  await copy(host, join(resources, "gen-host.exe"));
  for (const icon of ["icon.png", "icon.ico"])
    await copy(
      join("apps/desktop/src-tauri/icons", icon),
      join(resources, icon),
    );
  await embedWindowsIcon(
    join(app, "GenElectronic.exe"),
    join(resources, "icon.ico"),
  );
  for (const sub of ["bin", "lib", "cad", "licenses", "share/esp32", "sources"])
    await mkdir(join(native, sub), { recursive: true });
  await windowsStructural(cache, native);
  const src = join(stage, "sources");
  await mkdir(src);
  const cli = join(src, "arduino");
  await mkdir(cli);
  unzip(await pinned(cache, lock.upstream.arduino), cli);
  await copy(join(cli, "arduino-cli.exe"), join(native, "bin/arduino-cli.exe"));
  const picsim = join(src, "picsim");
  await mkdir(picsim);
  unzip(await pinned(cache, lock.upstream.picsim), picsim);
  const qemu = join(picsim, "picsimlab_win64/lib/qemu");
  await copy(
    join(qemu, "libqemu-xtensa.dll"),
    join(native, "lib/libqemu-xtensa.dll"),
  );
  for (const file of lock.qemu)
    await copy(join(picsim, file), join(native, "lib", basename(file)));
  for (const file of ["esp32-v3-rom.bin", "esp32-v3-rom-app.bin"])
    await copy(join(qemu, "fw", file), join(native, "share/esp32", file));
  await copy(
    join(picsim, "picsimlab_win64/COPYING"),
    join(native, "licenses/picsimlab.txt"),
  );
  const cliLicense = (await readdir(cli)).find((n) => /^license/i.test(n));
  if (cliLicense)
    await copy(join(cli, cliLicense), join(native, "licenses/arduino-cli.txt"));
  await rm(src, { recursive: true });
  const sys = join(cache, "msys"),
    pkgDir = join(sys, "ucrt64"),
    markers = join(sys, ".verified");
  await mkdir(markers, { recursive: true });
  for (const pkg of lock.msys) {
    const file = await pinned(cache, pkg),
      marker = join(markers, pkg.sha256);
    if (!existsSync(marker)) {
      const tar = process.env.GEN_ARCHIVE_TOOL ?? "tar";
      const args = win
        ? ["-xf", file, "-C", sys, "ucrt64"]
        : ["-xf", file, "-C", sys, "--wildcards", "ucrt64/*"];
      run(tar, args);
      await writeFile(marker, pkg.sha256);
    }
  }
  await copy(join(pkgDir, "bin/ngspice.exe"), join(native, "bin/ngspice.exe"));
  for (const dll of lock.spice)
    await copy(join(pkgDir, "bin", dll), join(native, "bin", dll));
  for (const dll of lock.cad)
    await copy(join(pkgDir, "bin", dll), join(native, "cad", dll));
  await copy(join(pkgDir, "share/ngspice"), join(native, "share/ngspice"));
  await copy(join(pkgDir, "share/licenses"), join(native, "licenses/msys2"));
  const cc = process.env.GEN_WINDOWS_CC ?? (win ? "gcc" : null),
    cxx = process.env.GEN_WINDOWS_CXX ?? (win ? "g++" : null);
  if (!cc || !cxx) throw Error("Compilateurs Windows x64 absents");
  run(cc, [
    "-O2",
    "-municode",
    "native/esp32/bridge.c",
    "-o",
    join(native, "bin/gen-esp32-bridge.exe"),
  ]);
  run(cxx, [
    "-std=gnu++17",
    "-O2",
    "-static",
    "-municode",
    "native/compiler/windows.cpp",
    "-luserenv",
    "-ladvapi32",
    "-o",
    join(native, "bin/gen-build-sandbox.exe"),
  ]);
  run(cxx, [
    "-std=gnu++17",
    "-O2",
    "native/cad/solid.cpp",
    "-I" + join(pkgDir, "include/opencascade"),
    "-L" + join(pkgDir, "lib"),
    ...[
      "TKDESTEP",
      "TKXSBase",
      "TKBO",
      "TKMesh",
      "TKPrim",
      "TKTopAlgo",
      "TKBRep",
      "TKMath",
      "TKG3d",
      "TKernel",
    ].map((n) => "-l" + n),
    "-o",
    join(native, "cad/gen-solid.exe"),
  ]);
  for (const f of [
    "native/cad/solid.cpp",
    "native/esp32/bridge.c",
    "native/compiler/windows.cpp",
    "data/native/windows-engines.lock.json",
    "data/native/runtime.lock.json",
    "scripts/windows.mjs",
    "scripts/windows-structural.mjs",
  ])
    await copy(f, join(native, "sources", f));
  await writeFile(
    join(native, "manifest.json"),
    JSON.stringify(
      {
        version: 1,
        platform: "win32-x64",
        ngspice: "47",
        arduino: "1.6.0",
        hashes: await addHashes(native),
      },
      null,
      2,
    ),
  );
  await copy("LICENSE", join(app, "LICENSE-GenElectronic.txt"));
  await writeFile(join(app, "THIRD_PARTY_NOTICES.txt"), await licenses(root));
  await stamp(resources, source, "gen-host.exe");
  const setup = await windowsSetup(stage, app, version);
  const packages = [setup];
  if (!process.argv.includes("--installer-only")) {
    const name = `gen-electronic_${version}_windows-x64.zip`;
    const archive = join(stage, name);
    if (win)
      run("tar", ["-a", "-cf", archive, "GenElectronic"], { cwd: stage });
    else run("zip", ["-q", "-r", archive, "GenElectronic"], { cwd: stage });
    packages.unshift(name);
  }
  const sums = [];
  for (const name of packages)
    sums.push((await digest(join(stage, name))) + "  " + name);
  await writeFile(join(stage, "SHA256SUMS"), sums.join("\n") + "\n");
  for (const name of [...packages, "SHA256SUMS"])
    await rename(join(stage, name), join(release, name));
  console.log(join(release, setup));
} finally {
  await rm(stage, { force: true, recursive: true });
}
