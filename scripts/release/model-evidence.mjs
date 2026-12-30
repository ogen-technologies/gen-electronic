import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, join, relative, isAbsolute } from "node:path";
import { digest } from "../pinned-download.mjs";
import { parseArgs } from "node:util";
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { model: { type: "string" }, revision: { type: "string" } },
});
const root = resolve(positionals[0] || ".tooling/release-validation/evidence");
const references = ["convoyeur", "bras-6r", "pneumatique", "pcb", "automate"];
if (values.model && !references.includes(values.model))
  throw Error("Référence physique inconnue.");
let missing = 0;
async function check(label, fn) {
  try {
    await fn();
    console.log("OK    " + label);
  } catch (e) {
    missing++;
    console.log(
      "ATTENTE  " +
        label +
        " · " +
        (e.code === "ENOENT" ? "preuve absente" : e.message),
    );
  }
}
function requireValue(value, description) {
  if (!value) throw Error(description);
}
async function evidence(name) {
  const j = JSON.parse(await readFile(join(root, name + ".json"), "utf8"));
  requireValue(
    /^[a-f0-9]{64}$/.test(j.modelRevision) &&
      (!values.revision || j.modelRevision === values.revision),
    "révision du modèle différente ou absente",
  );
  return j;
}
async function artifact(entry) {
  requireValue(
    typeof entry?.file === "string" && /^[a-f0-9]{64}$/.test(entry.sha256),
    "fichier ou SHA-256 absent",
  );
  const path = await realpath(resolve(root, entry.file)),
    rel = relative(await realpath(root), path);
  requireValue(
    !isAbsolute(rel) &&
      rel !== ".." &&
      !rel.startsWith("../") &&
      !rel.startsWith("..\\"),
    "fichier hors du dossier des preuves",
  );
  requireValue(
    (await stat(path)).isFile() && (await digest(path)) === entry.sha256,
    "contenu différent du SHA-256",
  );
  return path;
}
for (const reference of references.filter(
  (k) => k !== "automate" && (!values.model || values.model === k),
))
  await check("Qualification physique · " + reference, async () => {
    const j = await evidence(reference);
    requireValue(
      j.reference === reference &&
        typeof j.instrument === "string" &&
        j.instrument.trim() &&
        j.units &&
        j.calibrationDate &&
        j.operator,
      "traçabilité de mesure absente",
    );
    for (const a of [
      j.configuration,
      j.calibration,
      j.rawMeasurements,
      j.independentMeasurements,
      j.comparison,
    ])
      await artifact(a);
    requireValue(
      j.rawMeasurements.sha256 !== j.independentMeasurements.sha256,
      "la validation indépendante réutilise la même série de mesures",
    );
    const result = JSON.parse(await readFile(await artifact(j.comparison)));
    requireValue(
      result.modelRevision === j.modelRevision &&
        result.unit === j.units &&
        Number.isFinite(result.rmse) &&
        result.rmse >= 0 &&
        Number.isFinite(result.rmseLimit) &&
        result.rmseLimit > 0 &&
        result.rmse <= result.rmseLimit &&
        result.reference === reference,
      "écart ou unité hors du protocole de mesure",
    );
    if (reference === "pcb") {
      await artifact(j.fabrication);
      await artifact(j.erc);
      await artifact(j.drc);
    }
  });
if (!values.model || values.model === "automate")
  await check("Banc automate et ESP32", async () => {
    const j = await evidence("automate");
    requireValue(
      j.plc &&
        j.esp32 &&
        j.watchdogStopped &&
        j.disconnectStopped &&
        j.nominalCycles >= 100,
      "cycle automate incomplet",
    );
    for (const a of [j.registerMap, j.firmware, j.capture]) await artifact(a);
  });
process.exitCode = missing ? 2 : 0;
