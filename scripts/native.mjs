/** Pinned Ubuntu native payload. SDK downloads remain managed by Rust at first use. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { digest, pinned } from "./pinned-download.mjs";
import { openSync, closeSync, existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  cp,
  rm,
  rename,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = join(root, ".tooling/native");
const runtime = join(work, "runtime");
const lock = JSON.parse(
  await readFile(join(root, "data/native/runtime.lock.json"), "utf8"),
);
if (process.platform !== "linux" || process.arch !== "x64")
  throw Error("Le paquet natif qualifié cible Linux x86_64.");
await mkdir(join(work, "archives"), { recursive: true });
await mkdir(join(work, "logs"), { recursive: true });
function run(exe, args, cwd = root, name = exe.replaceAll("/", "-")) {
  const file = join(work, "logs", `${name}.log`),
    fd = openSync(file, "w");
  try {
    const result = spawnSync(exe, args, {
      cwd,
      stdio: ["ignore", fd, fd],
      timeout: 600000,
    });
    if (result.status !== 0)
      throw Error(`${exe} a échoué ; consultez ${file}\n${result.error ?? ""}`);
  } finally {
    closeSync(fd);
  }
}
const buildHash = createHash("sha256");
for (const path of [
  "data/native/runtime.lock.json",
  "native/esp32/bridge.c",
  "native/compiler/sandbox.c",
  "scripts/native.mjs",
  "scripts/pinned-download.mjs",
])
  buildHash.update(await readFile(join(root, path)));
const buildKey = buildHash.digest("hex");
try {
  const previous = JSON.parse(
    await readFile(join(runtime, "manifest.json"), "utf8"),
  );
  if (
    previous.buildKey === buildKey &&
    (
      await Promise.all(
        Object.entries(previous.hashes).map(
          async ([file, hash]) =>
            existsSync(join(runtime, file)) &&
            (await digest(join(runtime, file))) === hash,
        ),
      )
    ).every(Boolean)
  ) {
    console.log("Moteurs natifs déjà prêts.");
    process.exit(0);
  }
} catch {}
for (const archive of lock.archives)
  await pinned(join(work, "archives"), {
    ...archive,
    sha256: archive.checksum,
  });
const src = (name) => join(work, name + "-src"),
  archive = (name) => join(work, "archives", name);
async function extract(name, destination = src(name)) {
  await mkdir(destination, { recursive: true });
  if (!existsSync(join(destination, ".extracted"))) {
    run(
      "tar",
      [
        "-xf",
        archive(name),
        "--strip-components=1",
        "--no-same-owner",
        "-C",
        destination,
      ],
      root,
      "extract-" + name,
    );
    await writeFile(join(destination, ".extracted"), "1");
  }
}
console.log("Construction des moteurs ngspice et ESP32…");
// The CLI sources ship without extraction. Reject a truncated archive here.
run("tar", ["-tzf", archive("cli-source")], root, "check-cli-source");
await extract("libfdt");
await extract("qemu-source");
const stage = join(work, "runtime-stage");
await rm(stage, { recursive: true, force: true });
for (const path of ["bin", "lib", "share/esp32", "licenses", "sources"])
  await mkdir(join(stage, path), { recursive: true });

// Autotools requires a space-free build path. DESTDIR keeps the installation
// local and prevents the developer's checkout path from entering the binary.
const temp = /\s/.test(tmpdir()) ? "/tmp" : tmpdir();
const build = await mkdtemp(join(temp, "gen-ngspice-"));
try {
  const source = join(build, "src");
  const prefix = "/usr/lib/gen-electronic/resources/native";
  await extract("ngspice", source);
  run(
    "./configure",
    [
      `--prefix=${prefix}`,
      "--with-x=no",
      "--with-readline=no",
      "--disable-debug",
      "--enable-xspice",
      "--enable-cider",
    ],
    source,
    "configure-ngspice",
  );
  run("make", ["-j4"], source, "build-ngspice");
  run("make", ["install", `DESTDIR=${build}`], source, "install-ngspice");
  const output = join(build, prefix);
  await cp(join(output, "bin/ngspice"), join(stage, "bin/ngspice"));
  await cp(join(output, "share/ngspice"), join(stage, "share/ngspice"), {
    recursive: true,
  });
  await cp(join(source, "COPYING"), join(stage, "licenses/ngspice.txt"));
} finally {
  await rm(build, { recursive: true, force: true });
}
const picsim = join(work, "picsimlab");
await mkdir(picsim, { recursive: true });
run(
  "dpkg-deb",
  ["--extract", archive("picsimlab"), picsim],
  root,
  "extract-picsimlab",
);
await cp(
  join(picsim, "usr/lib/picsimlab/qemu/libqemu-xtensa.so"),
  join(stage, "lib/libqemu-xtensa.so"),
);
for (const name of ["esp32-v3-rom.bin", "esp32-v3-rom-app.bin"])
  await cp(
    join(picsim, "usr/lib/picsimlab/qemu/fw", name),
    join(stage, "share/esp32", name),
  );
const fdtFiles = [
  "fdt",
  "fdt_ro",
  "fdt_wip",
  "fdt_sw",
  "fdt_rw",
  "fdt_strerror",
  "fdt_empty_tree",
  "fdt_addresses",
  "fdt_overlay",
  "fdt_check",
].map((n) => join(src("libfdt"), "libfdt", n + ".c"));
run(
  "gcc",
  [
    "-shared",
    "-fPIC",
    "-O2",
    "-Wl,-soname,libfdt.so.1",
    "-I" + join(src("libfdt"), "libfdt"),
    ...fdtFiles,
    "-o",
    join(stage, "lib/libfdt.so.1"),
  ],
  root,
  "build-fdt",
);
run(
  "tar",
  ["-xf", archive("arduino-cli"), "-C", join(stage, "bin"), "arduino-cli"],
  root,
  "extract-cli",
);
run(
  "gcc",
  [
    "-std=c11",
    "-O2",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(root, "native/esp32/bridge.c"),
    "-ldl",
    "-lm",
    "-Wl,-rpath,$ORIGIN/../lib",
    "-o",
    join(stage, "bin/gen-esp32-bridge"),
  ],
  root,
  "build-esp32-bridge",
);
run(
  "gcc",
  [
    "-std=c11",
    "-O2",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-Wno-misleading-indentation",
    join(root, "native/compiler/sandbox.c"),
    "-o",
    join(stage, "bin/gen-build-sandbox"),
  ],
  root,
  "build-compiler-sandbox",
);
await writeFile(
  join(stage, "share/ngspice/scripts/spinit"),
  "* Gen Electronic: explicit batch models, no user initialization.\nset num_threads=2\n",
);
await cp(
  join(picsim, "usr/share/doc/picsimlab/copyright"),
  join(stage, "licenses/picsimlab.txt"),
);
await cp(
  join(src("libfdt"), "BSD-2-Clause"),
  join(stage, "licenses/libfdt.txt"),
);
await cp(join(src("qemu-source"), "COPYING"), join(stage, "licenses/qemu.txt"));
run(
  "tar",
  ["-xf", archive("arduino-cli"), "-C", join(stage, "licenses"), "LICENSE.txt"],
  root,
  "cli-license",
);
await rename(
  join(stage, "licenses/LICENSE.txt"),
  join(stage, "licenses/arduino-cli.txt"),
);
for (const name of ["ngspice", "libfdt", "qemu-source", "cli-source"])
  if (existsSync(archive(name)))
    await cp(archive(name), join(stage, "sources", name + ".tar.gz"));
await cp(join(root, "native"), join(stage, "sources/gen-electronic-native"), {
  recursive: true,
});
await cp(
  join(root, "data/native/runtime.lock.json"),
  join(stage, "sources/runtime.lock.json"),
);
await cp(fileURLToPath(import.meta.url), join(stage, "sources/native.mjs"));
await cp(
  join(root, "scripts/pinned-download.mjs"),
  join(stage, "sources/pinned-download.mjs"),
);
const hashes = {};
for (const path of [
  "bin/ngspice",
  "bin/arduino-cli",
  "bin/gen-esp32-bridge",
  "bin/gen-build-sandbox",
  "lib/libqemu-xtensa.so",
  "lib/libfdt.so.1",
  "share/esp32/esp32-v3-rom.bin",
  "share/esp32/esp32-v3-rom-app.bin",
])
  hashes[path] = await digest(join(stage, path));
await writeFile(
  join(stage, "manifest.json"),
  JSON.stringify(
    {
      version: 1,
      buildKey,
      platform: lock.platform,
      ngspice: "47",
      arduino: "1.6.0",
      qemu: "9.2.2 / PICSimLab 0.9.3",
      sourceCommit: lock.qemuSourceCommit,
      hashes,
    },
    null,
    2,
  ) + "\n",
);
// CAD and FEM are provisioned independently and may already be in use.
for (const engine of ["cad", "structural"]) {
  const existing = join(runtime, engine);
  if (existsSync(existing)) await rename(existing, join(stage, engine));
}
await rm(runtime, { recursive: true, force: true });
await rename(stage, runtime);
console.log(`Moteurs prêts : ${runtime}`);
