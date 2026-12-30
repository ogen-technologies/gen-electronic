/** Consolidate real recorded executions; keep revision provenance and recheck current assertions. */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { scenarios } from "./scenarios.mjs";

const directory = resolve(".tooling/assistant-validation");
const root = join(directory, "extended");
const latest = new Map();
const campaigns = [];
for (const folder of (await readdir(root)).sort()) {
  let doc, manifest;
  try {
    doc = JSON.parse(await readFile(join(root, folder, "results.json")));
    manifest = JSON.parse(await readFile(join(root, folder, "manifest.json")));
  } catch (error) {
    if (error.code === "ENOENT") continue;
    throw error;
  }
  campaigns.push({
    folder,
    completed: doc.results.length,
    passed: doc.results.filter((r) => r.status === "passed").length,
    failures: doc.results
      .filter((r) => r.status !== "passed")
      .map((r) => r.name),
  });
  for (const result of doc.results)
    latest.set(result.name, { folder, result, manifest });
}
const rows = [];
for (const spec of scenarios) {
  const entry = latest.get(spec.name);
  if (!entry) {
    rows.push({ name: spec.name, status: "missing" });
    continue;
  }
  const { folder, result, manifest } = entry;
  let status = result.status,
    currentAssertions = "not_applicable",
    assertionFailure;
  if (status === "passed" && spec.check) {
    try {
      spec.check(result);
      currentAssertions = "passed";
    } catch (error) {
      status = "failed";
      currentAssertions = "failed";
      assertionFailure = error.message;
    }
  }
  const generations = result.turns.flatMap((turn) => turn.generations);
  rows.push({
    name: spec.name,
    status,
    recordedStatus: result.status,
    currentAssertions,
    assertionFailure,
    campaign: folder,
    resultFile: join("extended", folder, spec.name, "result.json"),
    binarySha256: manifest.binarySha256,
    promptHashes: manifest.promptHashes,
    turns: result.turns.length,
    generations: generations.length,
    inputTokens: generations.map((g) => g.inputTokens),
    largestReservedContext: Math.max(
      0,
      ...generations.map((g) => g.inputTokens + g.reservedOutput + 64),
    ),
    elapsedMs: result.elapsedMs,
    model: generations[0]?.model,
    firmware: result.firmware,
  });
}
const report = {
  date: new Date().toISOString(),
  version: JSON.parse(await readFile("package.json")).version,
  policy:
    "Latest completed real execution per scenario, with current independent assertions rechecked on recorded native results. Targeted reruns across revisions; this is not one final 26-case cohort.",
  summary: {
    scenarios: rows.length,
    passed: rows.filter((r) => r.status === "passed").length,
    failedOrMissing: rows.filter((r) => r.status !== "passed").length,
    largestReservedContext: Math.max(
      0,
      ...rows.map((r) => r.largestReservedContext ?? 0),
    ),
  },
  campaigns,
  scenarios: rows,
};
await writeFile(
  join(directory, "qualification-extended.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report.summary, null, 2));
if (report.summary.failedOrMissing) process.exitCode = 1;
