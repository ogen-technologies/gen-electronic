/** Remove generated caches and superseded local builds. */
import { execFileSync } from "node:child_process";
import { lstat, readFile, readdir, realpath, rm } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { digest } from "./pinned-download.mjs";

const root = await realpath(
  resolve(dirname(fileURLToPath(import.meta.url)), ".."),
);
const flags = process.argv.slice(2);
if (
  flags.some(
    (flag) =>
      !["--dry-run", "--builds", "--downloads", "--help"].includes(flag),
  )
)
  throw Error("Options acceptées : --dry-run, --builds, --downloads, --help");
if (flags.includes("--help")) {
  console.log(
    "npm run clean [-- [--dry-run] [--builds] [--downloads]]\nSupprime les caches de compilation, les SDK des essais et les anciens paquets de développement.\n--builds retire aussi les extractions d’outils de recette et les candidats locaux remplacés.\n--downloads retire les téléchargements natifs dont le SHA-256 correspond aux archives verrouillées du projet.\nArrêtez les compilations avant le nettoyage.",
  );
  process.exit(0);
}
if (!(await lstat(join(root, ".git")).catch(() => null))) {
  console.error(
    "Le nettoyage nécessite un clone Git pour identifier les fichiers suivis. Aucun fichier supprimé.",
  );
  process.exit(1);
}
const current = JSON.parse(
  await readFile(join(root, "package.json"), "utf8"),
).version;
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
const localPath = async (target) => {
  const absolute = join(root, target);
  if (!absolute.startsWith(root + sep))
    throw Error(`Nettoyage hors du projet refusé : ${target}`);
  const info = await lstat(absolute).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info || info.isSymbolicLink()) return null;
  if ((await realpath(absolute)) !== absolute)
    throw Error(`Nettoyage hors du projet refusé : ${target}`);
  return info;
};
const directory = async (target) =>
  (await localPath(target))?.isDirectory()
    ? readdir(join(root, target), { withFileTypes: true })
    : [];

async function cachedDownloads() {
  const lock = async (name) =>
    JSON.parse(await readFile(join(root, "data/native", name), "utf8"));
  const [linux, cad, windows] = await Promise.all([
    lock("runtime.lock.json"),
    lock("cad.lock.json"),
    lock("windows-engines.lock.json"),
  ]);
  const caches = [
    [[".tooling/native/archives"], linux.archives],
    [[".tooling/occt", ".tooling/release-validation/kicad"], cad],
    [
      [".tooling/windows", ".tooling/release-validation/windows"],
      [...windows.msys, ...Object.values(windows.upstream)],
    ],
  ];
  const downloads = [];
  for (const [directories, archives] of caches) {
    const hashes = new Map(
      archives.map((a) => [a.name, a.sha256 ?? a.checksum]),
    );
    for (const base of directories) {
      for (const file of await directory(base)) {
        if (!file.isFile() || !hashes.has(file.name)) continue;
        const path = `${base}/${file.name}`;
        if ((await digest(join(root, path))) === hashes.get(file.name))
          downloads.push(path);
      }
    }
  }
  return downloads;
}

const containsProject = async (target) => {
  if (!(await localPath(target))?.isDirectory()) return false;
  const entries = await readdir(join(root, target), {
    recursive: true,
    withFileTypes: true,
  });
  return entries.some(({ name }) =>
    /^(\.git|\.data)$|\.(genelec(?:\.json)?|kicad_pro)$/i.test(name),
  );
};

async function replacedCandidates() {
  const base = "release/candidates";
  const prefix = current + "-";
  const names = (await directory(base))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => entry.name);
  if (!names.length) return [];

  const [head, ...history] = git("log", "--format=%h", "--abbrev=7", "HEAD")
    .trim()
    .split("\n");
  const currentName = prefix + head;
  if (!names.includes(currentName)) return [];

  const currentCandidate = `${base}/${currentName}`;
  const platform = /^(ubuntu-\d{2}\.\d{2}|windows-11)$/;
  const installers = [
    `gen-electronic_${current}_amd64.deb`,
    `GenElectronic-${current}-windows-x64-Setup.exe`,
  ];
  const platforms = (await directory(currentCandidate)).filter(
    (entry) => entry.isDirectory() && platform.test(entry.name),
  );
  const packages = await Promise.all(
    platforms.map(({ name }) => directory(`${currentCandidate}/${name}`)),
  );
  if (
    !packages
      .flat()
      .some((entry) => entry.isFile() && installers.includes(entry.name))
  )
    return [];

  const earlier = new Set(history.map((revision) => prefix + revision));
  const candidates = [];
  for (const name of names.filter((name) => earlier.has(name))) {
    const candidate = `${base}/${name}`;
    const entries = await directory(candidate);
    const intermediate =
      entries.length &&
      entries.every(
        (entry) =>
          entry.isDirectory() &&
          (platform.test(entry.name) ||
            ["source", "sdk-linux-x64"].includes(entry.name)),
      );
    if (intermediate && !(await containsProject(candidate)))
      candidates.push(candidate);
  }
  return candidates;
}

const cargoProfiles = [
  "target/debug",
  "target/release",
  "target/x86_64-pc-windows-gnu/debug",
  "target/x86_64-pc-windows-gnu/release",
];
const targets = [
  ...cargoProfiles.flatMap((profile) =>
    ["incremental", "deps", "build", ".fingerprint", "examples"].map(
      (directory) => `${profile}/${directory}`,
    ),
  ),
  ".tooling/ui-tests",
  ".tooling/movement-tests",
  ".tooling/native/validation/firmware",
  ".tooling/native/world-validation/firmware",
  ".tooling/release-validation/coupled/firmware",
  ".tooling/multiphysics/machine/firmware",
  ".tooling/multiphysics/registers/firmware",
  ".tooling/occt/sysroot",
  ".tooling/windows/msys",
  ".tooling/release-validation/windows/msys",
  ...[
    "arduino",
    "dtc-src",
    "libfdt-src",
    "ngspice",
    "ngspice-src",
    "picsimlab",
    "qemu-src",
    "qemu-source-src",
    "runtime-stage",
  ].map((name) => `.tooling/native/${name}`),
  "test-results",
  "playwright-report",
];
const older = (version) => {
  const a = version.split(".").map(Number),
    b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
if (/^\d+\.\d+\.\d+$/.test(current)) {
  for (const [output, patterns] of [
    [
      "release/linux",
      [
        /^gen-electronic_(\d+\.\d+\.\d+)_amd64\.deb$/,
        /^gen-electronic-(\d+\.\d+\.\d+)-linux-amd64\.tar\.gz$/,
      ],
    ],
    [
      "release/windows",
      [
        /^GenElectronic-(\d+\.\d+\.\d+)-windows-x64-Setup\.exe$/,
        /^gen-electronic_(\d+\.\d+\.\d+)_windows-x64\.zip$/,
      ],
    ],
  ]) {
    const manifest = `${output}/SHA256SUMS`;
    const retained = (await localPath(manifest))?.isFile()
      ? await readFile(join(root, manifest), "utf8")
      : "";
    for (const entry of await directory(output)) {
      const version = patterns
        .map((p) => entry.name.match(p)?.[1])
        .find(Boolean);
      if (
        entry.isFile() &&
        version &&
        older(version) &&
        !retained.includes(entry.name)
      )
        targets.push(`${output}/${entry.name}`);
    }
  }
}

if (flags.includes("--builds")) {
  targets.push(
    ...cargoProfiles.map((profile) => `${profile}/libgen_host.rlib`),
    ".tooling/release-validation/kicad/sys",
    ".tooling/release-validation/windows/sys",
    ".tooling/multiphysics/windows/structural",
  );
  const windows = ".tooling/release-validation/windows";
  if ((await localPath(`${windows}/windows-std.tar.xz`))?.isFile())
    for (const entry of await directory(windows))
      if (
        entry.isDirectory() &&
        /^rust-std-[\d.]+-x86_64-pc-windows-gnu$/.test(entry.name)
      )
        targets.push(`${windows}/${entry.name}`);
  if (
    (
      await localPath(
        `release/linux/gen-electronic-${current}-linux-amd64.tar.gz`,
      )
    )?.isFile() &&
    !(await containsProject("release/linux/GenElectronic"))
  )
    targets.push("release/linux/GenElectronic");
  targets.push(...(await replacedCandidates()));
}
if (flags.includes("--downloads")) targets.push(...(await cachedDownloads()));

const tracked = git("ls-files", "--cached", "-z").split("\0").filter(Boolean);
const inside = (parent, child) =>
  child === parent || child.startsWith(parent + sep);
const protectedDirectories = await Promise.all(
  [
    join(root, ".git"),
    join(root, ".data"),
    ...(process.env.GEN_DATA_DIR
      ? [resolve(root, process.env.GEN_DATA_DIR)]
      : []),
  ].map((directory) =>
    realpath(directory).catch((error) => {
      if (error.code === "ENOENT") return directory;
      throw error;
    }),
  ),
);
const plan = [];
// Check every target before the first deletion; never traverse a link outside this project.
for (const target of targets) {
  if (!(await localPath(target))) continue;
  const absolute = join(root, target);
  if (
    protectedDirectories.some(
      (directory) => inside(absolute, directory) || inside(directory, absolute),
    )
  )
    throw Error(`Données ou métadonnées protégées : ${target}`);
  const local = relative(root, absolute).split(sep).join("/");
  if (tracked.some((file) => file === local || file.startsWith(local + "/")))
    throw Error(`Un fichier suivi par Git est protégé dans ${target}`);
  plan.push({ target, absolute });
}
const dry = flags.includes("--dry-run");
for (const { target, absolute } of plan) {
  if (!dry) await rm(absolute, { recursive: true, force: true, maxRetries: 3 });
  console.log(`${dry ? "Prévu" : "Supprimé"} : ${target}`);
}
console.log(
  `${dry ? "Aperçu" : "Nettoyage terminé"} : ${plan.length} éléments. Version ${current} conservée.`,
);
