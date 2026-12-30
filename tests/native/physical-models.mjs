import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { Host } from "../helpers/host.mjs";
const dir = await mkdtemp(join(tmpdir(), "gen-physical-")),
  h = new Host(dir);
const values = (d) =>
  Object.fromEntries(d.parameters.map((p) => [p.key, p.initial]));
try {
  const { catalog } = await h.call("bootstrap");
  const { project: base } = await h.call("generate", {
    template: "resistorLab",
    name: "Comparaison physique",
    boardWidth: 120,
    boardHeight: 90,
    inputVoltage: 6,
    loadCurrent: 0.1,
  });
  const profile = (id) => catalog.find((d) => d.id === id);
  for (const [id, vz, temp] of [
    ["zener-3p3v", 3.3, 25],
    ["zener-5p1v", 5.1, 25],
    ["zener-12v", 12, 50],
  ]) {
    const diode = profile(id);
    const p = structuredClone(base);
    const { breakdownTempco, breakdownTestCurrent: amps } = values(diode);
    const expected = vz * (1 + (breakdownTempco * (temp - 25)) / 100);
    const source = p.components.find((c) => c.id === "source");
    Object.assign(source.values, {
      voltage: expected + amps * 50,
      internalResistance: 50,
    });
    const load = p.components.find((c) => c.id === "load");
    Object.assign(load, { definitionId: diode.id, values: values(diode) });
    p.definitions.push(diode);
    for (const n of p.nets)
      for (const pin of n.nodes)
        if (pin.componentId === load.id)
          pin.pinId = pin.pinId === "1" ? "2" : "1";
    p.simulationSettings.ambient = temp;
    p.simulationSettings.duration = 0.01;
    const rail = p.nets.find((n) => n.name !== "GND" && n.name !== "0").id;
    for (const mode of ["interactive", "detailed"]) {
      p.simulationSettings.mode = mode;
      await h.call("import", p);
      const run = await h.call("simulate");
      const voltage = run.samples.at(-1).nodes[rail];
      assert.ok(
        Math.abs(voltage - expected) < 0.003,
        diode.id + " " + mode + " " + voltage + " V, attendu " + expected,
      );
    }
    console.log(
      diode.id +
        " · deux moteurs · " +
        expected.toFixed(3) +
        " V à " +
        amps * 1000 +
        " mA et " +
        temp +
        " °C",
    );
  }
  const original = JSON.parse(
    await readFile(
      new URL("../../data/catalog/components.json", import.meta.url),
      "utf8",
    ),
  );
  const legacy = structuredClone(base);
  delete legacy.board.thermalStack;
  legacy.definitions = legacy.definitions.map((d) =>
    original.find((o) => o.id === d.id),
  );
  for (const c of legacy.components) {
    const def = legacy.definitions.find((d) => d.id === c.definitionId);
    c.values = Object.fromEntries(
      Object.entries(c.values).filter(([k]) =>
        def.parameters.some((s) => s.key === k),
      ),
    );
  }
  legacy.components.find((c) => c.id === "load").values.resistance = 197.25;
  const old = (await h.call("import", legacy)).project;
  const delta = await h.call("previewModelUpgrade");
  assert.ok(delta.length && delta.every((d) => !d.blocked));
  assert.deepEqual((await h.call("session")).project, old);
  const { project: upgraded } = await h.call("apply", {
    expectedRevision: old.revision,
    commands: [
      {
        type: "upgradeModels",
        definitionIds: delta.map((d) => d.id),
        thermal: true,
      },
    ],
  });
  assert.ok(upgraded.board.thermalStack);
  assert.ok(upgraded.definitions.every((d) => d.package));
  assert.equal(
    upgraded.components.find((c) => c.id === "load").values.resistance,
    197.25,
  );
  assert.deepEqual(upgraded.nets, old.nets);
  const reverted = (await h.call("undo")).project;
  assert.deepEqual({ ...reverted, revision: old.revision }, old);
  const motor = profile("pololu-998-hp-6v");
  const motorProject = structuredClone(base);
  const load = motorProject.components.find((c) => c.id === "load");
  load.definitionId = motor.id;
  load.values = values(motor);
  motorProject.definitions.push(motor);
  motorProject.components.find(
    (c) => c.id === "source",
  ).values.internalResistance = 0.001;
  motorProject.simulationSettings.duration = 0.6;
  await h.call("import", motorProject);
  let r = await h.call("simulate");
  const free = r.samples.at(-1).readings.load;
  const rpm = (free.angularVelocity * 60) / (2 * Math.PI);
  assert.ok(Math.abs(rpm - 590) < 3);
  assert.ok(Math.abs(free.current - 0.1) < 0.003);
  motorProject.simulationSettings.fault = "stall";
  await h.call("import", motorProject);
  r = await h.call("simulate");
  const stall = r.samples.at(-1).readings.load;
  assert.ok(Math.abs(stall.current - 1.6) < 0.003);
  assert.equal(stall.angularVelocity, 0);
  console.log(
    "Pololu 998 · " +
      rpm.toFixed(2) +
      " tr/min · " +
      free.current.toFixed(4) +
      " A à vide · " +
      stall.current.toFixed(4) +
      " A au blocage",
  );
  const p = structuredClone(base);
  const ac = catalog.find((d) => d.kind === "source_ac"),
    cap = catalog.find((d) => d.package?.family === "mlcc");
  const source = p.components.find((c) => c.id === "source");
  source.definitionId = ac.id;
  source.values = { ...values(ac), voltage: 5, frequency: 50 };
  p.definitions.push(ac, cap);
  const cc = {
    ...structuredClone(load),
    id: "mlcc",
    reference: "C1",
    definitionId: cap.id,
    position: { x: 80, y: 50 },
    values: {
      ...values(cap),
      capacitance: 1e-6,
      esr: 0.1,
      biasLoss: 60,
      voltageRating: 10,
    },
  };
  p.components.push(cc);
  p.schematic.mlcc = structuredClone(p.schematic.load);
  const gnd = p.nets.find((n) => n.name === "GND"),
    sig = p.nets.find((n) => n.name !== "GND");
  const loadGnd = gnd.nodes.find((n) => n.componentId === "load");
  gnd.nodes = gnd.nodes.filter((n) => n !== loadGnd);
  gnd.nodes.push({ componentId: "mlcc", pinId: "2" });
  p.nets.push({
    id: "filtered",
    name: "FILTERED",
    nodes: [loadGnd, { componentId: "mlcc", pinId: "1" }],
  });
  p.components.find((c) => c.id === "load").values.resistance = 1000;
  p.simulationSettings.duration = 0.04;
  p.simulationSettings.maxTimeStep = 0.000025;
  await h.call("import", p);
  const a = await h.call("simulate");
  p.simulationSettings.mode = "detailed";
  await h.call("import", p);
  const b = await h.call("simulate");
  let max = 0;
  for (const pt of a.samples) {
    const i = b.samples.findIndex((s) => s.time >= pt.time);
    if (i < 1) continue;
    const l = b.samples[i - 1],
      r = b.samples[i],
      fraction = (pt.time - l.time) / (r.time - l.time);
    const value =
      l.nodes.filtered + (r.nodes.filtered - l.nodes.filtered) * fraction;
    max = Math.max(max, Math.abs(pt.nodes.filtered - value));
  }
  assert.ok(max < 0.035, "Écart RC non linéaire " + max + " V");
  console.log(
    "MLCC polarisé · écart maximal MNA / ngspice " +
      max.toFixed(5) +
      " V sur deux périodes",
  );
} finally {
  await h.close();
  await rm(dir, { recursive: true, force: true });
}
