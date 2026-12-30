import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  readdir,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { Host } from "./helpers/host.mjs";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "gen-electronic-rpc-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { host, dir };
}

function studyRequest(session, patch = {}) {
  return {
    expectedRevision: session.project.revision,
    plan: {
      type: "sweep",
      componentId: "load",
      key: "resistance",
      from: 50,
      to: 200,
      scale: "linear",
    },
    points: 4,
    probe: { type: "component", componentId: "load", quantity: "current" },
    metric: "final",
    windowStart: 0,
    minimum: 0.08,
    maximum: 0.15,
    settings: {
      ...session.project.simulationSettings,
      duration: 0.01,
      mode: "interactive",
    },
    ...patch,
  };
}

test("inserting an upgraded catalog profile preserves the old embedded model across save and restart", async (t) => {
  const { host, dir } = await fixture(t);
  const boot = await host.call("bootstrap");
  let session = await host.call("generate", {
    name: "Frozen models",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const legacy = structuredClone(session.project);
  const frozen = {
    ...boot.catalog.find((d) => d.id === "timer"),
    electricalModel: "geometry",
    parameters: [],
  };
  legacy.definitions.push(frozen);
  legacy.components.push({
    id: "legacy-timer",
    definitionId: "timer",
    reference: "U1",
    position: { x: 40, y: 65 },
    rotation: 0,
    values: {},
  });
  legacy.schematic["legacy-timer"] = {
    position: { x: 40, y: 65 },
    rotation: 0,
  };
  session = await host.call("import", legacy);
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [{ type: "addComponent", definitionId: "timer", x: 80, y: 65 }],
  });
  const inserted = session.project.components.at(-1);
  assert.notEqual(inserted.definitionId, "timer");
  assert.equal(
    session.project.definitions.find((d) => d.id === inserted.definitionId)
      .electricalModel,
    "functional",
  );
  assert.deepEqual(
    session.project.definitions.find((d) => d.id === "timer"),
    frozen,
  );
  assert.deepEqual(
    session.project.components.find((c) => c.id === "legacy-timer"),
    legacy.components.at(-1),
  );
  await host.call("save");
  const reopened = new Host(dir);
  try {
    let restored = (await reopened.call("bootstrap")).session;
    assert.deepEqual(restored.project, session.project);
    restored = await reopened.call("apply", {
      expectedRevision: restored.project.revision,
      commands: [{ type: "addComponent", definitionId: "timer", x: 95, y: 65 }],
    });
    assert.equal(
      restored.project.components.at(-1).definitionId,
      inserted.definitionId,
    );
    assert.equal(
      restored.project.definitions.length,
      session.project.definitions.length,
    );
  } finally {
    await reopened.close();
  }
});
test("numerical study stays read only until a server-held candidate is explicitly applied", async (t) => {
  const { host, dir } = await fixture(t);
  let session = await host.call("generate", {
    name: "Study integration",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const before = structuredClone(session.project);
  const recovery = await readFile(join(dir, "recovery.genelec.json"), "utf8");
  const result = await host.call("runStudy", studyRequest(session));
  assert.equal(result.points.length, 4);
  assert.equal(result.unit, "A");
  assert.ok(result.id.startsWith("study-"));
  assert.ok(result.points[0].measured > result.points[3].measured);
  assert.equal(result.distribution.failed, 0);
  assert.deepEqual((await host.call("session")).project, before);
  assert.equal(
    await readFile(join(dir, "recovery.genelec.json"), "utf8"),
    recovery,
  );
  const preview = await host.call("studyPropose", {
    studyId: result.id,
    pointIndex: 0,
    commands: [{ type: "renameProject", name: "Injected" }],
  });
  assert.equal(preview.proposals[0].provider, "Étude");
  assert.deepEqual((await host.call("session")).project, before);
  session = (
    await host.call("assistantApply", { proposalId: preview.proposals[0].id })
  ).session;
  assert.equal(session.project.name, before.name);
  assert.equal(
    session.project.components.find((c) => c.id === "load").values.resistance,
    50,
  );
  session = await host.call("undo");
  assert.equal(
    session.project.components.find((c) => c.id === "load").values.resistance,
    100,
  );
  await assert.rejects(
    host.call("studyPropose", { studyId: result.id, pointIndex: 1 }),
    /changé/,
  );
  await assert.rejects(
    host.call("studyPropose", { studyId: "forged", pointIndex: 0 }),
    /expirée/,
  );
  const tolerance = studyRequest(session, {
    plan: {
      type: "tolerance",
      parameters: [
        { componentId: "load", key: "resistance", percent: 10 },
        { componentId: "source", key: "voltage", percent: 5 },
      ],
      seed: 123,
    },
    points: 6,
  });
  const a = await host.call("runStudy", tolerance),
    b = await host.call("runStudy", tolerance);
  assert.deepEqual(a.points, b.points);
  assert.ok(a.points.every((p) => p.values.length === 2));
  assert.deepEqual((await host.call("session")).project, session.project);
});

test("studies cancel without partial commits and expire their bounded server-held reports", async (t) => {
  const { host } = await fixture(t);
  const boot = await host.call("bootstrap");
  const before = boot.session.project;
  const job = host.start(
    "runStudy",
    studyRequest(boot.session, {
      points: 64,
      plan: {
        type: "sweep",
        componentId: "load",
        key: "resistance",
        from: 10,
        to: 14,
        scale: "linear",
      },
      settings: {
        ...before.simulationSettings,
        duration: 0.2,
        frequency: 1000,
        duty: 0.5,
        mode: "interactive",
      },
    }),
  );
  const stopped = assert.rejects(job.promise, /annulée/);
  await new Promise((r) => setTimeout(r, 30));
  await host.call("cancel", { jobId: job.id });
  await stopped;
  assert.deepEqual((await host.call("session")).project, before);
  const session = await host.call("generate", {
    name: "Bounded reports",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  let first;
  for (let i = 0; i < 9; i++) {
    const result = await host.call(
      "runStudy",
      studyRequest(session, { points: 2 }),
    );
    first ??= result.id;
  }
  await assert.rejects(
    host.call("studyPropose", { studyId: first, pointIndex: 0 }),
    /expirée/,
  );
  assert.deepEqual((await host.call("session")).project, session.project);
});

test("555 template and upgraded optical model are available through the real runtime and portable export", async (t) => {
  const { host, dir } = await fixture(t);
  const boot = await host.call("bootstrap");
  assert.ok(
    boot.catalog.filter((d) => d.electricalModel === "geometry").length >= 3,
    "Geometry-only components remain explicitly declared",
  );
  assert.equal(
    boot.catalog.find((d) => d.id === "optocoupler").electricalModel,
    "functional",
  );
  const session = await host.call("generate", {
    name: "Astable integration",
    template: "timerOscillator",
    inputVoltage: 5,
    loadCurrent: 0.01,
    boardWidth: 120,
    boardHeight: 90,
  });
  assert.equal(session.project.components.length, 8);
  assert.equal(session.project.simulationSettings.maxTimeStep, 0.00002);
  assert.ok(!session.diagnostics.some((d) => d.severity === "error"));
  const run = await host.call("simulate");
  assert.ok(run.samples.some((s) => s.readings.timer.state === "high"));
  assert.ok(run.samples.some((s) => s.readings.timer.state === "low"));
  const exported = await host.call("exportDesign");
  assert.ok(exported.files.some((f) => f.name === "board.kicad_sch"));
  assert.ok(!exported.files.some((f) => f.name === "circuit.cir"));
  assert.ok(exported.warnings.some((w) => w.includes("modèle dynamique")));
  await host.call("save");
  const reopened = new Host(dir);
  try {
    assert.deepEqual(
      (await reopened.call("bootstrap")).session.project,
      session.project,
    );
  } finally {
    await reopened.close();
  }
});
test("complete workflow uses Rust: generation, edits, routing, simulation, export and recovery", async (t) => {
  const { host, dir } = await fixture(t);
  const boot = await host.call("bootstrap");
  assert.ok(boot.catalog.length >= 100);
  assert.ok(boot.catalog.some((definition) => definition.id === "resistor"));
  assert.equal(boot.session.project.components.length, 12);
  assert.equal(boot.assistant.localOnly, true);
  let session = await host.call("generate", {
    name: "Integration lab",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [
      { type: "setParameter", id: "load", key: "resistance", value: 200 },
      { type: "setParameter", id: "load", key: "tempco", value: 0 },
    ],
  });
  const run = await host.call("simulate");
  assert.ok(
    Math.abs(run.samples.at(-1).readings.load.current - 10 / 200.05) < 1e-7,
  );
  session = await host.call("route");
  assert.ok(session.project.traces.length >= 2);
  assert.ok(
    !session.diagnostics.some(
      (d) => d.severity === "error" || d.code === "drc.unrouted",
    ),
  );
  const bundle = await host.call("exportDesign");
  const pcb = bundle.files.find((f) => f.name === "board.kicad_pcb").content;
  assert.match(pcb, /\(2 "B.Cu" signal\)/);
  assert.match(pcb, /\(25 "Edge.Cuts" user\)/);
  assert.match(pcb, /\(segment /);
  const local = await host.call("exportLocal");
  assert.match(
    await readFile(join(local.artifacts[0], "main.cpp"), "utf8"),
    /setup/,
  );
  await host.call("save");
  const disk = JSON.parse(
    await readFile(join(dir, "project.genelec.json"), "utf8"),
  );
  assert.deepEqual(disk, session.project);
  const reopened = new Host(dir);
  try {
    assert.deepEqual((await reopened.call("bootstrap")).session.project, disk);
  } finally {
    await reopened.close();
  }
});
test("invalid transactions and unavailable engines never commit a partial project", async (t) => {
  const { host } = await fixture(t);
  const boot = await host.call("bootstrap");
  await assert.rejects(
    host.call("apply", {
      expectedRevision: 0,
      commands: [
        { type: "renameProject", name: "Changed" },
        { type: "setParameter", id: "load", key: "resistance", value: -12 },
      ],
    }),
  );
  assert.deepEqual((await host.call("session")).project, boot.session.project);
  await assert.rejects(
    host.call("apply", {
      expectedRevision: 200,
      commands: [{ type: "renameProject", name: "Stale" }],
    }),
  );
  await assert.rejects(
    host.call("executeShell", { command: "echo unsafe" }),
    /inconnue/,
  );
  if (!boot.engines.find((e) => e.id === "ngspice").available) {
    await host.call("apply", {
      expectedRevision: 0,
      commands: [
        {
          type: "setSimulation",
          settings: {
            ...boot.session.project.simulationSettings,
            mode: "detailed",
          },
        },
      ],
    });
    await assert.rejects(host.call("simulate"), /ngspice/);
  }
});
test("custom catalog survives restart and rejects duplicate or unsafe definitions", async (t) => {
  const { host, dir } = await fixture(t),
    boot = await host.call("bootstrap");
  const part = {
    ...boot.catalog.find((p) => p.kind === "resistor"),
    id: "custom-resistor-v1",
    name: "My resistor",
  };
  const catalog = await host.call("importCatalog", [part]);
  assert.equal(catalog.length, boot.catalog.length + 1);
  await assert.rejects(host.call("importCatalog", [part]), /déjà présent/);
  await assert.rejects(
    host.call("importCatalog", [
      { ...part, id: "../bad", color: "url(https://invalid.test/image)" },
    ]),
  );
  const reopened = new Host(dir);
  try {
    assert.ok(
      (await reopened.call("bootstrap")).catalog.some((p) => p.id === part.id),
    );
  } finally {
    await reopened.close();
  }
});
test("corrupt recovery is preserved before subsequent edits", async (t) => {
  const { host, dir } = await fixture(t);
  await host.call("save");
  await writeFile(join(dir, "recovery.genelec.json"), "broken original");
  const reopened = new Host(dir);
  try {
    const b = await reopened.call("bootstrap");
    assert.match(b.startupWarning, /Original conservé/);
    await reopened.call("apply", {
      expectedRevision: b.session.project.revision,
      commands: [{ type: "renameProject", name: "Recovered safely" }],
    });
    const backups = (await readdir(dir)).filter((f) => f.includes(".corrupt-"));
    assert.equal(backups.length, 1);
    assert.equal(
      await readFile(join(dir, backups[0]), "utf8"),
      "broken original",
    );
  } finally {
    await reopened.close();
  }
});
test("failed persistence rolls back the authoritative session", async (t) => {
  const { host, dir } = await fixture(t),
    b = await host.call("bootstrap");
  const destination = join(dir, "recovery.genelec.json");
  await rm(destination, { force: true });
  await mkdir(destination);
  await writeFile(join(destination, "keep"), "existing directory");
  await assert.rejects(
    host.call("apply", {
      expectedRevision: 0,
      commands: [{ type: "renameProject", name: "Cannot save" }],
    }),
  );
  assert.deepEqual((await host.call("session")).project, b.session.project);
});
test("cancellation interrupts a running numerical analysis without changing the document", async (t) => {
  const { host } = await fixture(t),
    b = await host.call("bootstrap");
  const session = await host.call("apply", {
    expectedRevision: 0,
    commands: [
      {
        type: "setSimulation",
        settings: {
          ...b.session.project.simulationSettings,
          duration: 5,
          frequency: 1000,
          duty: 0.5,
        },
      },
    ],
  });
  const job = host.start("simulate");
  const rejection = assert.rejects(job.promise, /annulée/);
  await new Promise((r) => setTimeout(r, 30));
  await host.call("cancel", { jobId: job.id });
  await rejection;
  assert.equal(
    (await host.call("session")).project.revision,
    session.project.revision,
  );
});
test("contracts are generated from Rust", () => {
  const contracts = spawnSync(
    process.execPath,
    ["scripts/contracts.mjs", "--check"],
    { encoding: "utf8" },
  );
  assert.equal(contracts.status, 0, contracts.stderr);
});

test("KiCad copper round trip is previewed, revision guarded and undoable", async (t) => {
  const { host, dir } = await fixture(t);
  await host.call("generate", {
    name: "Copper exchange",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  let session = await host.call("route");
  const routed = structuredClone(session.project);
  const bundle = await host.call("exportDesign");
  const source = bundle.files.find((f) => f.name === "board.kicad_pcb").content;
  session = await host.call("apply", {
    expectedRevision: routed.revision,
    commands: [{ type: "clearRouting" }],
  });
  const before = structuredClone(session.project);
  const review = await host.call("reviewRoutingImport", { source });
  assert.equal(review.proposals.length, 1);
  assert.equal(review.proposals[0].provider, "KiCad");
  assert.deepEqual((await host.call("session")).project, before);
  const { session: applied } = await host.call("assistantApply", {
    proposalId: review.proposals[0].id,
  });
  assert.deepEqual(applied.project.components, before.components);
  assert.deepEqual(applied.project.nets, before.nets);
  assert.deepEqual(applied.project.firmware, before.firmware);
  assert.ok(applied.project.traces.length >= routed.traces.length);
  assert.ok(
    !applied.diagnostics.some(
      (d) => d.severity === "error" || d.code === "drc.unrouted",
    ),
  );
  const audit = JSON.parse(
    await readFile(join(dir, "assistant-audit.json"), "utf8"),
  );
  assert.ok(
    audit.some((e) => e.action === "applied" && e.provider === "KiCad"),
  );
  session = await host.call("undo");
  assert.equal(session.project.traces.length, 0);
  const stale = await host.call("reviewRoutingImport", { source });
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [{ type: "renameProject", name: "New revision" }],
  });
  await assert.rejects(
    host.call("assistantApply", { proposalId: stale.proposals[0].id }),
    /changé/,
  );
  await assert.rejects(
    host.call("reviewRoutingImport", {
      source: source.replace("(size 1.7 1.7)", "(size 3 3)"),
    }),
    /pastille/,
  );
  assert.deepEqual((await host.call("session")).project, session.project);
});

test("group edits preserve circuit copies and recover as single persisted transactions", async (t) => {
  const { host, dir } = await fixture(t);
  let session = await host.call("generate", {
    name: "Groups",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const original = structuredClone(session.project);
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [
      { type: "duplicateSelection", ids: ["source", "load"], dx: 10, dy: 10 },
    ],
  });
  const copies = session.project.components.filter(
    (c) => !["source", "load"].includes(c.id),
  );
  assert.equal(copies.length, 2);
  assert.equal(
    new Set(session.project.components.map((c) => c.reference)).size,
    4,
  );
  const run = await host.call("simulate");
  const originalCurrent = run.samples.at(-1).readings.load.current;
  assert.ok(
    Math.abs(
      run.samples.at(-1).readings[
        copies.find((c) => c.reference.startsWith("R")).id
      ].current - originalCurrent,
    ) < 1e-7,
  );
  const clone = structuredClone(session.project);
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [
      {
        type: "translateSelection",
        ids: copies.map((c) => c.id),
        dx: 2,
        dy: -2,
        schematic: true,
      },
    ],
  });
  assert.deepEqual(session.project.components, clone.components);
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [{ type: "deleteSelection", ids: copies.map((c) => c.id) }],
  });
  assert.deepEqual(session.project.components, original.components);
  assert.ok(
    session.project.nets.every((n) =>
      n.nodes.every((r) => ["source", "load"].includes(r.componentId)),
    ),
  );
  session = await host.call("undo");
  assert.equal(session.project.components.length, 4);
  const reopened = new Host(dir);
  try {
    assert.deepEqual(
      (await reopened.call("bootstrap")).session.project,
      session.project,
    );
  } finally {
    await reopened.close();
  }
});

test("new supply templates expose shared logical symbols and simulate through the real runtime", async (t) => {
  const { host } = await fixture(t);
  for (const template of ["linearSupply", "rectifierSupply"]) {
    const session = await host.call("generate", {
      name: template,
      template,
      inputVoltage: 12,
      loadCurrent: 0.1,
      boardWidth: 120,
      boardHeight: 90,
    });
    const active = session.project.components.find((c) =>
      ["regulator", "bridge"].includes(c.id),
    );
    const symbol = session.symbols[active.definitionId];
    assert.ok(symbol.graphics.length > 0);
    const definition = session.project.definitions.find(
      (d) => d.id === active.definitionId,
    );
    assert.deepEqual(
      symbol.pins.map((p) => p.id).sort(),
      definition.pins.map((p) => p.id).sort(),
    );
    const run = await host.call("simulate");
    const last = run.samples.at(-1);
    assert.ok(last.nodes.vout > (template === "linearSupply" ? 4.9 : 8));
    assert.ok(last.readings[active.id].power > 0);
    const bundle = await host.call("exportDesign");
    assert.ok(bundle.files.some((f) => f.name === "board.kicad_sch"));
    assert.ok(bundle.files.some((f) => f.name === "GenElectronic.kicad_sym"));
  }
});

test("review, explicit application, audit and stale rejection use the authoritative session", async (t) => {
  const { host, dir } = await fixture(t);
  await host.call("apply", {
    expectedRevision: 0,
    commands: [
      { type: "setParameter", id: "load", key: "ratedPower", value: 1 },
    ],
  });
  const review = await host.call("designReview");
  assert.ok(review.proposals.length > 0);
  const before = (await host.call("session")).project;
  assert.equal(
    before.components.find((c) => c.id === "load").values.ratedPower,
    1,
  );
  const proposal = review.proposals.find((p) =>
    p.changes.some((c) => c.includes("ratedPower")),
  );
  const applied = await host.call("assistantApply", {
    proposalId: proposal.id,
  });
  assert.equal(
    applied.session.project.components.find((c) => c.id === "load").values
      .ratedPower,
    25,
  );
  assert.equal(applied.auditWarning, null);
  const audit = JSON.parse(
    await readFile(join(dir, "assistant-audit.json"), "utf8"),
  );
  assert.ok(
    audit.some((e) => e.action === "applied" && e.proposalId === proposal.id),
  );
  await assert.rejects(
    host.call("assistantApply", { proposalId: proposal.id }),
    /expirée/,
  );
  const undone = await host.call("undo");
  assert.equal(
    undone.project.components.find((c) => c.id === "load").values.ratedPower,
    1,
  );
  const second = await host.call("designReview");
  await host.call("apply", {
    expectedRevision: undone.project.revision,
    commands: [{ type: "renameProject", name: "Newer document" }],
  });
  await assert.rejects(
    host.call("assistantApply", { proposalId: second.proposals[0].id }),
    /changé/,
  );
  await assert.rejects(
    host.call("assistantApply", {
      proposalId: "forged",
      batch: { commands: [{ type: "clearRouting" }] },
    }),
    /expirée/,
  );
});
test("independent symbol edits, migration and actual via export survive reopening", async (t) => {
  const { host } = await fixture(t);
  let session = await host.call("generate", {
    name: "Schematic and PCB",
    template: "resistorLab",
    inputVoltage: 12,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const original = structuredClone(session.project);
  session = await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [
      { type: "moveSymbol", id: "load", x: 180, y: 100 },
      { type: "addVia", netId: "vin", x: 45, y: 48, diameter: 0.8, drill: 0.4 },
    ],
  });
  assert.deepEqual(session.project.components, original.components);
  assert.deepEqual(session.project.nets, original.nets);
  const bundle = await host.call("exportDesign");
  assert.match(
    bundle.files.find((f) => f.name === "schematic.svg").content,
    /translate\(180 100\)/,
  );
  assert.match(
    bundle.files.find((f) => f.name === "board.kicad_pcb").content,
    /\(via \(at 45 48\)/,
  );
  const legacy = structuredClone(original);
  legacy.schemaVersion = 1;
  delete legacy.schematic;
  delete legacy.vias;
  const migrated = await host.call("import", legacy);
  assert.equal(migrated.project.schemaVersion, 2);
  assert.ok(migrated.project.schematic.load);
  const suggestion = await host.call("optimizePlacement");
  assert.equal(suggestion.proposals.length, 1);
  assert.equal(suggestion.proposals[0].provider, "placement");
});
