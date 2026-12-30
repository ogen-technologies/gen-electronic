import { parseArgs } from "node:util";
import {
  copyFile,
  mkdir,
  writeFile,
  mkdtemp,
  rm,
  stat,
} from "node:fs/promises";
import { join, resolve, basename, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { nativeTarget } from "./platform.mjs";
import { digest } from "../pinned-download.mjs";
import {
  entry,
  logged,
  readJSON,
  version,
  writeJSON,
  validateIndustrial,
  validateViewport,
} from "./evidence.mjs";
const { values: v } = parseArgs({
  options: {
    package: { type: "string" },
    dir: { type: "string", default: "release/" + version },
    app: { type: "string" },
  },
});
if (!v.package) throw Error("Indiquez --package <installateur>.");
const target = await nativeTarget(),
  win = target === "windows-11",
  root = resolve(v.dir),
  dir = join(root, target);
await mkdir(dir, { recursive: true });
const pkg = join(dir, basename(v.package));
if (resolve(v.package) !== pkg) await copyFile(v.package, pkg);
const app =
  v.app ||
  (win
    ? join(
        process.env.LOCALAPPDATA,
        "Programs",
        "Gen Electronic",
        "GenElectronic.exe",
      )
    : "/usr/lib/gen-electronic/gen-electronic");
const resources = join(dirname(app), "resources"),
  engine = join(resources, win ? "gen-host.exe" : "gen-host");
const installed = await readJSON(join(resources, "build.json"));
if (!installed.clean || installed.version !== version)
  throw Error("Version installée non qualifiable");
const receipt = {
  ...installed,
  target,
  arch: process.arch,
  package: await entry(root, pkg),
  engineSha256: await digest(engine),
};
for (const mode of ["fresh", "upgrade"]) {
  const path = join(dir, mode + ".json"),
    r = await readJSON(path);
  if (
    r.packageSha256 !== receipt.package.sha256 ||
    r.version !== version ||
    r.mode !== mode ||
    r.target !== target
  )
    throw Error("Installation " + mode + " à exécuter sur ce paquet");
  receipt[mode] = await entry(root, path);
}
if (!win) {
  if (
    execFileSync("dpkg-query", ["-W", "-f=${Version}", "gen-electronic"], {
      encoding: "utf8",
    }) !== version
  )
    throw Error("Paquet installé différent");
  const helper = await stat(join(dirname(app), "chrome-sandbox"));
  if (helper.uid !== 0 || !(helper.mode & 0o4000))
    throw Error("Helper du bac à sable mal installé");
}
await copyFile(join(resources, "build.json"), join(dir, "build.json"));
receipt.build = await entry(root, join(dir, "build.json"));
const profile = await mkdtemp(join(tmpdir(), "genelec-release-"));
try {
  const env = {
    GEN_DATA_DIR: profile,
    GEN_VIEWPORT_GPU: "hardware",
    GEN_VIEWPORT_EVIDENCE: dir,
    GEN_QUALIFICATION_DIR: dir,
    GEN_TEST_HOST: engine,
    GEN_NATIVE_DIR: join(resources, "native"),
    ...(!win && {
      GEN_DESKTOP_ENTRY:
        "/usr/share/applications/com.genelectronic.studio.desktop",
    }),
  };
  for (const [key, bin, args, extra] of [
    [
      "bootstrap",
      app,
      [join(resources, "app", "check.cjs")],
      { ELECTRON_RUN_AS_NODE: "1" },
    ],
    ["graphical", app, ["--smoke-test"], {}],
    [
      "workflow",
      process.execPath,
      ["tests/native/desktop-workflow.mjs", app],
      {},
    ],
    ["industrialLog", process.execPath, ["tests/native/industrial.mjs"], {}],
    ["viewportLog", process.execPath, ["tests/native/viewport.mjs", app], {}],
  ]) {
    const file = join(dir, key + ".log");
    await logged(file, bin, args, { ...env, ...extra });
    receipt[key] = await entry(root, file);
    console.log("OK", target, key);
  }
  for (const [key, name] of [
    ["industrial", "industrial.json"],
    ["renderer", "renderer.json"],
    ["frameTimings", "frame-times.json"],
  ])
    receipt[key] = await entry(root, join(dir, name));
  validateIndustrial(await readJSON(join(dir, "industrial.json")));
  validateViewport(
    await readJSON(join(dir, "renderer.json")),
    await readJSON(join(dir, "frame-times.json")),
    target,
  );
  await writeJSON(join(dir, "receipt.json"), receipt);
} finally {
  await rm(profile, { recursive: true, force: true });
}
await writeJSON(join(dir, "qualification.json"), {
  target,
  version,
  revision: receipt.revision,
  testedPackage: receipt.package,
  renderer: await readJSON(join(dir, "renderer.json")),
});
await writeFile(
  join(dir, "SHA256SUMS"),
  receipt.package.sha256 + "  " + basename(pkg) + "\n",
);
await copyFile("docs/installation.md", join(dir, "INSTALLATION.md"));
