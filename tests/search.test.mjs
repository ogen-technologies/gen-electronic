import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalize,
  circuitEntries,
  searchItems,
} from "../apps/desktop/src/features/search/model.ts";
const catalog = JSON.parse(
  readFileSync(
    new URL("../data/catalog/components.json", import.meta.url),
    "utf8",
  ),
);
const resistor = catalog.find((d) => d.id === "resistor");
const project = {
  definitions: [resistor],
  components: [
    {
      id: "load",
      reference: "R1",
      definitionId: "resistor",
      values: { resistance: 4700, ratedPower: 0.25, tempco: 100 },
    },
  ],
};
const actions = [
  {
    id: "simulation",
    kind: "action",
    label: "Démarrer le laboratoire",
    detail: "Simuler le circuit",
    icon: "play",
    keywords: "simulation simuler",
  },
  {
    id: "studies",
    kind: "action",
    label: "Étudier les variantes",
    detail: "Paramètres et tolérances",
    icon: "chart",
    keywords: "études",
  },
  {
    id: "code",
    kind: "view",
    label: "Code ESP32",
    detail: "Programme",
    icon: "code",
    keywords: "code firmware",
  },
];
const items = [...actions, ...circuitEntries(project, catalog)];
test("global search handles accents, Greek units and exact board references before catalog noise", () => {
  assert.equal(normalize("Résistance 4,7 kΩ"), "resistance 4.7kohm");
  assert.equal(searchItems(items, "R1")[0].id, "load");
  assert.equal(searchItems(items, "4,7 kΩ")[0].id, "load");
  assert.equal(searchItems(items, "etudes")[0].id, "studies");
  assert.ok(
    searchItems(items, "+ résistance").every((r) => r.kind === "catalog"),
  );
  assert.ok(searchItems(items, "@ r1").every((r) => r.kind === "project"));
  assert.equal(searchItems(items, "> code")[0].id, "code");
});
test("bounded typo matching, category filters and disabled results preserve predictable ranking", () => {
  assert.equal(searchItems(items, "simulaton")[0].id, "simulation");
  assert.equal(
    searchItems(items, "something_that_never_exists_84654").length,
    0,
  );
  assert.ok(searchItems(items, "").length <= 60);
  assert.equal(searchItems(items, "")[0].id, "simulation");
  const disabled = { ...actions[0], disabled: "Arrêtez l’essai" };
  assert.equal(
    searchItems([disabled], "simulation")[0].disabled,
    "Arrêtez l’essai",
  );
  assert.ok(
    searchItems(items, "resistance", "catalog").every(
      (r) => r.kind === "catalog",
    ),
  );
});
