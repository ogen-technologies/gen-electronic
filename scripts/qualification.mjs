import { readFile } from "node:fs/promises";
import { gitRevision } from "./release/source.mjs";
import { parseArgs } from "node:util";
import { resolve, join, basename } from "node:path";
import {
  targets,
  version,
  readJSON,
  verified,
  validateViewport,
  validateIndustrial,
} from "./release/evidence.mjs";

const { values } = parseArgs({
  options: {
    target: { type: "string", default: "ubuntu" },
    dir: { type: "string", default: "release/" + version },
    revision: { type: "string" },
  },
});
const list =
  values.target === "ubuntu"
    ? targets.slice(0, 2)
    : values.target === "all"
      ? targets
      : [values.target];
if (list.some((t) => !targets.includes(t))) throw Error("Cible inconnue");
const root = resolve(values.dir);
const expectedRevision =
  values.revision === "HEAD" ? gitRevision() : values.revision;
if (expectedRevision === null) {
  console.error(
    "HEAD indisponible dans une archive. Utilisez un clone Git ou indiquez la révision complète.",
  );
  process.exit(2);
}
if (
  values.revision !== undefined &&
  !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(expectedRevision)
)
  throw Error("Indiquez HEAD ou la révision Git complète à qualifier.");
for (const target of list) {
  try {
    const suite = await readJSON(join(root, "source", "receipt.json"));
    if (
      suite.version !== version ||
      !suite.clean ||
      !/^[0-9a-f]{40,64}$/.test(suite.revision)
    )
      throw Error("Révision source non qualifiée");
    if (expectedRevision && suite.revision !== expectedRevision)
      throw Error(
        `Essais de la révision ${suite.revision}, révision demandée ${expectedRevision}`,
      );
    for (const name of ["core", "ui"])
      await verified(root, suite.tests?.[name]);
    const r = await readJSON(join(root, target, "receipt.json"));
    if (
      r.version !== version ||
      r.revision !== suite.revision ||
      r.target !== target ||
      r.arch !== "x64"
    )
      throw Error("Version, révision ou système différent");
    const pkg = await verified(root, r.package);
    const filename =
      target === "windows-11"
        ? "GenElectronic-" + version + "-windows-x64-Setup.exe"
        : "gen-electronic_" + version + "_amd64.deb";
    const sums = (
      await readFile(join(root, target, "SHA256SUMS"), "utf8")
    ).trim();
    if (
      sums !== r.package.sha256 + "  " + filename ||
      !(await readFile(join(root, target, "INSTALLATION.md"), "utf8")).includes(
        ".genelec",
      )
    )
      throw Error("Somme de contrôle ou instructions de distribution absentes");
    if (basename(pkg) !== filename) throw Error("Installateur inattendu");
    for (const k of ["fresh", "upgrade"]) {
      const install = await readJSON(await verified(root, r[k]));
      if (
        install.target !== target ||
        install.mode !== k ||
        install.version !== version ||
        install.packageSha256 !== r.package.sha256 ||
        (k === "upgrade" &&
          (!install.preserved ||
            !install.previousVersion ||
            install.previousVersion === version))
      )
        throw Error("Installation " + k + " non reliée au paquet");
      await verified(root, install.log);
      if (k === "upgrade") await verified(root, install.previousLog);
    }
    for (const name of [
      "bootstrap",
      "graphical",
      "workflow",
      "industrialLog",
      "viewportLog",
    ])
      await verified(root, r[name]);
    const build = await readJSON(await verified(root, r.build));
    if (
      !build.clean ||
      build.revision !== r.revision ||
      build.version !== version ||
      build.engineSha256 !== r.engineSha256
    )
      throw Error("Binaire construit sur une autre révision");
    const industrial = await readJSON(await verified(root, r.industrial));
    validateIndustrial(industrial);
    if (industrial.engineSha256 !== r.engineSha256)
      throw Error("Essais réalisés sur un autre moteur");
    const view = await readJSON(await verified(root, r.renderer));
    const p95 = validateViewport(
      view,
      await readJSON(await verified(root, r.frameTimings)),
      target,
    );
    console.log("OK", target, filename, view.renderer, p95.toFixed(1) + " ms");
  } catch (e) {
    process.exitCode = 2;
    console.error(
      "EN ATTENTE",
      target,
      e.code === "ENOENT" ? "Justificatif absent : " + e.path : e.message,
    );
  }
}
