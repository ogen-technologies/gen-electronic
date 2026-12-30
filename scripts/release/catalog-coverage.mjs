import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Host } from "../../tests/helpers/host.mjs";
import { digest } from "../pinned-download.mjs";

const { values } = parseArgs({
  options: {
    out: { type: "string", default: ".tooling/catalogue" },
    host: {
      type: "string",
      default:
        process.env.GEN_TEST_HOST ||
        "target/debug/gen-host" + (process.platform === "win32" ? ".exe" : ""),
    },
  },
});
const engine = resolve(values.host);
const directory = await mkdtemp(join(tmpdir(), "genelec-inventaire-"));
const host = new Host(directory, { executable: engine });
try {
  const { catalog } = await host.call("bootstrap");
  const ids = new Set(),
    scopes = {},
    electricalModels = {};
  const records = catalog.map((d) => {
    if (
      ids.has(d.id) ||
      !d.package ||
      ![d.width, d.depth, d.height].every((v) => Number.isFinite(v) && v > 0)
    )
      throw Error("Définition incomplète ou en double " + d.id);
    ids.add(d.id);
    const { data, manufacturerPart, family } = d.package;
    const scope = data.some((v) => !v.basis)
      ? manufacturerPart
        ? "référence identifiée"
        : "circuit du module"
      : data.some((v) => v.basis === "family")
        ? "famille documentée"
        : data.some((v) => v.basis === "preferredValue")
          ? "valeur normalisée seule"
          : "paramètres estimés";
    scopes[scope] = (scopes[scope] ?? 0) + 1;
    electricalModels[d.electricalModel] =
      (electricalModels[d.electricalModel] ?? 0) + 1;
    return {
      id: d.id,
      name: d.name,
      family,
      manufacturerPart,
      scope,
      electricalModel: d.electricalModel,
      widthMm: d.width,
      depthMm: d.depth,
      heightMm: d.height,
      pins: d.pins.length,
      description: d.description,
      source: d.source,
      data,
      parameters: d.parameters,
      qualification: d.qualification,
    };
  });
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const summary = {
    total: records.length,
    scopes,
    electricalModels,
    engineSha256: await digest(engine),
  };
  const columns = [
    "id",
    "name",
    "family",
    "manufacturerPart",
    "scope",
    "electricalModel",
    "widthMm",
    "depthMm",
    "heightMm",
    "pins",
    "source",
  ];
  const csv = [
    columns,
    ...records.map((record) => columns.map((key) => record[key])),
  ]
    .map((row) =>
      row
        .map((value) => '"' + String(value ?? "").replaceAll('"', '""') + '"')
        .join(","),
    )
    .join("\r\n");
  await writeFile(join(out, "catalogue.csv"), csv + "\r\n");
  await writeFile(
    join(out, "catalogue.json"),
    JSON.stringify({ ...summary, records }, null, 2) + "\n",
  );
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await host.close();
  await rm(directory, { recursive: true, force: true });
}
