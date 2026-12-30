// This command installs packages only on an explicitly selected clean qualification machine.
import { parseArgs } from "node:util";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { join, resolve, basename } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { Host } from "../../tests/helpers/host.mjs";
import { entry, logged, version, writeJSON } from "./evidence.mjs";
import { nativeTarget } from "./platform.mjs";
import { digest } from "../pinned-download.mjs";
const { values: v } = parseArgs({
  options: {
    package: { type: "string" },
    previous: { type: "string" },
    dir: { type: "string", default: "release/" + version },
  },
});
if (!v.package) throw Error("Indiquez --package sur la machine de recette.");
const target = await nativeTarget(),
  win = target === "windows-11",
  root = resolve(v.dir),
  dir = join(root, target);
const mode = v.previous ? "upgrade" : "fresh",
  pkg = resolve(v.package);
const installRoot = win
  ? join(process.env.LOCALAPPDATA, "Programs", "Gen Electronic")
  : "/usr/lib/gen-electronic";
const binary = (base) =>
  join(base, "resources", win ? "gen-host.exe" : "gen-host");
const installed = win
  ? await stat(join(installRoot, "GenElectronic.exe")).then(
      () => true,
      () => false,
    )
  : spawnSync(
      "dpkg-query",
      ["-W", "-f=${db:Status-Status}", "gen-electronic"],
      { encoding: "utf8" },
    ).stdout === "installed";
if (installed)
  throw Error(
    "Utilisez une machine de recette vierge pour cet essai d’installation.",
  );
await mkdir(dir, { recursive: true });
const temp = await mkdtemp(join(tmpdir(), "genelec-install-")),
  profile = join(temp, "profile"),
  file = join(temp, "Montage.genelec");
await mkdir(profile);
const log = join(dir, mode + ".log");
const install = (path, dest) =>
  win
    ? logged(dest, path, ["/S"])
    : logged(
        dest,
        process.getuid() === 0 ? "apt-get" : "sudo",
        [
          ...(process.getuid() === 0 ? [] : ["apt-get"]),
          "-y",
          "--no-install-recommends",
          "install",
          path,
        ],
        { DEBIAN_FRONTEND: "noninteractive" },
      );
const result = { mode, target, version, packageSha256: await digest(pkg) };
try {
  let prior, hash, original;
  if (v.previous) {
    const old = resolve(v.previous);
    let base = installRoot;
    if (win && old.toLowerCase().endsWith(".zip")) {
      await logged(join(dir, "previous-install.log"), "tar", [
        "-xf",
        old,
        "-C",
        temp,
      ]);
      base = join(temp, "GenElectronic");
    } else await install(old, join(dir, "previous-install.log"));
    result.previousLog = await entry(root, join(dir, "previous-install.log"));
    result.previousVersion = JSON.parse(
      await readFile(join(base, "resources", "app", "package.json")),
    ).version;
    if (result.previousVersion === version)
      throw Error("Version antérieure requise");
    prior = new Host(profile, { executable: binary(base) });
    try {
      original = (
        await prior.call("generate", {
          name: "Projet à conserver",
          template: "machineCarriage",
          inputVoltage: 12,
          loadCurrent: 1,
          boardWidth: 120,
          boardHeight: 90,
        })
      ).project;
      await writeFile(
        file,
        Buffer.from(
          await prior.call("exportPortable", {
            expectedRevision: original.revision,
          }),
          "base64",
        ),
      );
    } finally {
      await prior.close();
    }
    hash = await digest(file);
  }
  await install(pkg, log);
  if (
    !win &&
    execFileSync("dpkg-query", ["-W", "-f=${Version}", "gen-electronic"], {
      encoding: "utf8",
    }) !== version
  )
    throw Error("Version installée incorrecte");
  if (
    JSON.parse(
      await readFile(join(installRoot, "resources", "app", "package.json")),
    ).version !== version
  )
    throw Error("Version de l’interface incorrecte");
  const host = new Host(profile, { executable: binary(installRoot) });
  try {
    const b = await host.call("bootstrap");
    if (!b.catalog.length) throw Error("Catalogue vide");
    if (original) {
      const reopened = await host.call("readPortable", {
        archive: (await readFile(file)).toString("base64"),
      });
      if (
        hash !== (await digest(file)) ||
        b.session.project.name !== original.name ||
        reopened.name !== original.name ||
        JSON.stringify(reopened.assembly) !==
          JSON.stringify(b.session.project.assembly)
      )
        throw Error("Projet perdu à la mise à niveau");
      result.preserved = true;
      result.documentSha256 = hash;
    }
  } finally {
    await host.close();
  }
  result.log = await entry(root, log);
  await writeJSON(join(dir, mode + ".json"), result);
  console.log("OK", target, mode, basename(pkg));
} finally {
  await rm(temp, { recursive: true, force: true });
}
