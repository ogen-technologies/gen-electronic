import { spawnSync, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digest } from "./pinned-download.mjs";

export async function writeDebianControl({
  app,
  packageRoot,
  stage,
  version,
  arch,
}) {
  await mkdir(join(stage, "debian"));
  await writeFile(
    join(stage, "debian/control"),
    "Source: gen-electronic\nSection: electronics\nPriority: optional\nMaintainer: Gen Electronic contributors\n\nPackage: gen-electronic\nArchitecture: any\nDescription: Local electronic circuit workbench\n",
  );
  const binaries = [
    "gen-electronic",
    "chrome-sandbox",
    "chrome_crashpad_handler",
    "resources/gen-host",
    "resources/native/cad/gen-solid",
    ...(await readdir(join(app, "resources/native/cad")))
      .filter((n) => n.endsWith(".7.9") || n.endsWith(".12"))
      .map((n) => "resources/native/cad/" + n),
    "resources/native/structural/gmsh",
    "resources/native/structural/ccx",
    "resources/native/structural/libgfortran.so.4",
    "resources/native/bin/ngspice",
    "resources/native/bin/gen-esp32-bridge",
    "resources/native/bin/gen-build-sandbox",
    "resources/native/lib/libqemu-xtensa.so",
    "libffmpeg.so",
    "libEGL.so",
    "libGLESv2.so",
    "libvk_swiftshader.so",
    "libvulkan.so.1",
  ];
  const dependencies = spawnSync(
    "dpkg-shlibdeps",
    [
      "--ignore-missing-info",
      "-O",
      `-l${app}`,
      `-l${app}/resources/native/lib`,
      `-l${app}/resources/native/cad`,
      `-l${app}/resources/native/structural`,
      ...binaries
        .filter((name) => existsSync(join(app, name)))
        .map((name) => `-e${join(app, name)}`),
    ],
    { cwd: stage, encoding: "utf8", maxBuffer: 4_000_000 },
  );
  if (dependencies.status !== 0)
    throw Error(`Dépendances Linux non déterminées : ${dependencies.stderr}`);
  const depends = dependencies.stdout
    .split("\n")
    .find((line) => line.startsWith("shlibs:Depends="))
    ?.slice("shlibs:Depends=".length);
  if (!depends) throw Error("Dépendances Linux absentes.");
  const control = `Package: gen-electronic\nVersion: ${version}\nArchitecture: ${arch}\nMaintainer: Gen Electronic contributors\nSection: electronics\nPriority: optional\nDepends: ${depends}, xdg-utils, shared-mime-info, desktop-file-utils, python3, curl, ca-certificates, tar, unzip\nDescription: Gen Electronic - electronic circuit workbench\n Offline 3D, schematic and PCB editor with a Rust circuit engine\n and an isolated Electron/Chromium desktop interface.\n`;
  await writeFile(join(packageRoot, "DEBIAN/control"), control);
}

// Compute the dependencies against the target distribution’s installed library metadata.
async function repack(input, directory) {
  const packageFile = resolve(input);
  const field = (key) =>
    execFileSync("dpkg-deb", ["--field", packageFile, key], {
      encoding: "utf8",
    }).trim();
  const version = field("Version"),
    arch = field("Architecture");
  if (
    field("Package") !== "gen-electronic" ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    arch !== "amd64"
  )
    throw Error("Paquet Gen Electronic amd64 attendu.");
  const output = resolve(directory);
  const name = `gen-electronic_${version}_${arch}.deb`;
  if (join(output, name) === packageFile)
    throw Error(
      "Le paquet cible doit se trouver dans un dossier distinct de sa source.",
    );
  await mkdir(output, { recursive: true });
  const stage = await mkdtemp(join(output, ".debian-"));
  try {
    const packageRoot = join(stage, "package");
    execFileSync("dpkg-deb", ["--raw-extract", packageFile, packageRoot]);
    const app = join(packageRoot, "usr/lib/gen-electronic");
    await writeDebianControl({ app, packageRoot, stage, version, arch });
    execFileSync(
      "dpkg-deb",
      ["--root-owner-group", "--build", packageRoot, join(stage, name)],
      { stdio: "inherit" },
    );
    const checksum = await digest(join(stage, name));
    await writeFile(join(stage, "SHA256SUMS"), checksum + "  " + name + "\n");
    await rename(join(stage, name), join(output, name));
    await rename(join(stage, "SHA256SUMS"), join(output, "SHA256SUMS"));
    console.log(join(output, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv.length !== 4)
    throw Error(
      "Indiquez un paquet source et un dossier de sortie dédié à la distribution.",
    );
  await repack(process.argv[2], process.argv[3]);
}
