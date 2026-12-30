import { mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { entry, logged, writeJSON, version } from "./evidence.mjs";
import { sourceRevision } from "./source.mjs";

const root = resolve(process.argv[2] || "release/" + version),
  dir = join(root, "source");
const start = await sourceRevision();
if (!start.clean)
  throw Error(
    "Le dossier de qualification doit utiliser une révision Git propre.",
  );
await mkdir(dir, { recursive: true });
const tests = {};
for (const [key, script] of [
  ["core", "check"],
  ["ui", "test:e2e"],
]) {
  const file = join(dir, key + ".log");
  await logged(file, process.execPath, [
    process.env.npm_execpath,
    "run",
    script,
  ]);
  tests[key] = await entry(root, file);
  console.log("OK", script);
}
if (JSON.stringify(await sourceRevision()) !== JSON.stringify(start))
  throw Error("Révision modifiée pendant les essais");
await writeJSON(join(dir, "receipt.json"), { ...start, tests });
