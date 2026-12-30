import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import { Host } from "./helpers/host.mjs";
import {
  filterCatalog,
  indexCatalog,
} from "../apps/desktop/src/features/library/catalog.ts";
import { catalogModel } from "../apps/desktop/src/features/viewport/catalog-models.ts";

const catalog = JSON.parse(
  await readFile(
    new URL("../data/catalog/components.json", import.meta.url),
    "utf8",
  ),
);
const sources = JSON.parse(
  await readFile(
    new URL("../data/catalog/sources.json", import.meta.url),
    "utf8",
  ),
);

test("catalog is reproducible and every cited source exists in the provenance registry", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/extend-catalog.mjs", "--check"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(new Set(catalog.map((d) => d.id)).size, catalog.length);
  assert.ok(catalog.length >= 800);
  const known = new Set(sources.references.map((ref) => ref.id));
  for (const part of catalog) {
    for (const match of part.source.matchAll(/\[([a-z0-9-]+)\]/g))
      assert.ok(known.has(match[1]), `${part.id}: ${match[1]}`);
  }
  for (const ref of sources.references)
    assert.equal(new URL(ref.url).protocol, "https:");
  const cr = catalog.find((d) => d.id === "battery-cr2032");
  assert.equal(cr.parameters.find((p) => p.key === "capacity").initial, 810);
  assert.equal(cr.width, 20);
  assert.equal(cr.height, 3.2);
  assert.equal(
    catalog.find((d) => d.id === "wire-xh-2p").pins[1].x -
      catalog.find((d) => d.id === "wire-xh-2p").pins[0].x,
    2.5,
  );
});

test("library search handles multiple terms, accents, micro units, ohms and switch aliases", () => {
  const index = indexCatalog(catalog);
  const find = (query, category = "Tous") =>
    filterCatalog(index, query, category).map((d) => d.id);
  assert.deepEqual(find("cr2032 pile", "Piles primaires"), ["battery-cr2032"]);
  assert.ok(
    find("10kohm 0805", "Résistances CMS").includes(
      "resistor-0805-10000ohm-smd",
    ),
  );
  assert.ok(
    find("10 kΩ 0805", "Résistances CMS").includes(
      "resistor-0805-10000ohm-smd",
    ),
  );
  assert.ok(
    find("electrolytique 4,7uF 25V").includes("electrolytic-0p0000047f-25v"),
  );
  assert.ok(find("interrupteur dpdt").includes("switch-toggle-dpdt"));
  assert.ok(find("lifepo4 18650").includes("battery-lifepo4-18650"));
  assert.deepEqual(find("composant-absent-unique"), []);
});

test("battery and control geometries use actual catalog dimensions and finite bounds", () => {
  const definitions = catalog.filter(
    (d) =>
      d.kind === "battery" ||
      d.kind === "potentiometer" ||
      d.kind.startsWith("switch"),
  );
  for (const d of definitions) {
    const c = {
      id: d.id,
      definitionId: d.id,
      reference: "DUT",
      position: { x: 0, y: 0 },
      rotation: 0,
      values: Object.fromEntries(d.parameters.map((p) => [p.key, p.initial])),
    };
    const materials = [
      new THREE.MeshStandardMaterial(),
      new THREE.MeshStandardMaterial(),
      new THREE.MeshStandardMaterial(),
    ];
    const model = catalogModel(d, c, ...materials);
    const bounds = new THREE.Box3().setFromObject(model);
    assert.ok(
      [
        bounds.min.x,
        bounds.min.y,
        bounds.min.z,
        bounds.max.x,
        bounds.max.y,
        bounds.max.z,
      ].every(Number.isFinite),
      d.id,
    );
    assert.ok(bounds.max.x - bounds.min.x <= d.width + 0.2, d.id);
    assert.ok(bounds.max.y <= d.height + 3, d.id);
    model.traverse((object) => object.geometry?.dispose());
    materials.forEach((material) => material.dispose());
  }
});

test("Rust runtime simulates a catalog battery, exports its real symbol and preserves frozen profiles", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "gen-electronic-catalog-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  const boot = await host.call("bootstrap");
  const interfaces = JSON.parse(
    await readFile(
      new URL("../data/catalog/industrial.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(
    boot.catalog.map((d) => d.id),
    [...catalog, ...interfaces].map((d) => d.id).concat("pololu-998-hp-6v","energizer-e91-aa","vishay-crcw0603-10k-1pct-smd"),
  );
  const session = await host.call("generate", {
    name: "Battery integration",
    template: "resistorLab",
    inputVoltage: 3,
    loadCurrent: 0.01,
    boardWidth: 120,
    boardHeight: 90,
  });
  const p = structuredClone(session.project);
  const battery = boot.catalog.find((d) => d.id === "battery-cr2032");
  const source = p.components.find((c) => c.id === "source");
  source.definitionId = battery.id;
  source.reference = "BT1";
  source.values = Object.fromEntries(
    battery.parameters.map((s) => [s.key, s.initial]),
  );
  p.definitions = [
    ...p.definitions.filter((d) => d.id !== "supply-dc"),
    battery,
  ];
  const imported = await host.call("import", p);
  const run = await host.call("simulate");
  const reading = run.samples.at(-1).readings.source;
  assert.ok(
    reading.current > 0 &&
      reading.voltage > 0 &&
      reading.stateOfCharge < 1 &&
      reading.stateOfCharge > 0.99,
  );
  const bundle = await host.call("exportDesign");
  assert.ok(
    bundle.files.some(
      (f) => f.name === "board.kicad_sch" && f.content.includes("BT1"),
    ),
  );
  assert.ok(!bundle.files.some((f) => f.name === "circuit.cir"));
  assert.ok(bundle.warnings.some((w) => w.includes("modèle dynamique")));
  await host.call("save");
  const reopened = new Host(dir);
  try {
    const restored = (await reopened.call("bootstrap")).session.project;
    assert.deepEqual(restored, imported.project);
    assert.deepEqual(
      restored.definitions.find((d) => d.id === battery.id),
      battery,
    );
  } finally {
    await reopened.close();
  }
});
