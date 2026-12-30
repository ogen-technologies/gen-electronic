import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host } from "./helpers/host.mjs";
import { makeBoard, layoutBoard } from "./helpers/pcb-scenarios.mjs";
import { junctions } from "../apps/desktop/src/features/viewport/wiring.ts";

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "gen-layout-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = (...args) => host.call(...args);
  const preview = (session, extra = {}) =>
    call("previewPcbLayout", {
      expectedRevision: session.project.revision,
      ...extra,
    });
  const apply = (preview, extra = {}) =>
    call("applyPcbLayout", {
      previewId: preview.id,
      expectedRevision: preview.revision,
      ...extra,
    });
  const edit = (session, ...commands) =>
    call("apply", { expectedRevision: session.project.revision, commands });
  return {
    dir,
    host,
    call,
    preview,
    apply,
    edit,
    initial: await call("session"),
  };
}

test("three oscillators go from a blank board to copper without moving their panel LEDs", async (t) => {
  const { host, call } = await setup(t);
  const { session } = await makeBoard(host, "timer", 3);
  const { project } = await layoutBoard(host, session);
  assert.equal(project.components.length, 26);
  assert.equal(project.nets.length, 17);
  const undone = await call("undo");
  assert.deepEqual(undone.project.components, session.project.components);
  assert.deepEqual(undone.project.traces, []);
  assert.deepEqual(undone.project.vias, []);
  const redone = await call("redo");
  assert.deepEqual(redone.project.traces, project.traces);
  assert.deepEqual(redone.project.vias, project.vias);
});

test("schematic branches match the exported SVG without counting overlapping runs twice", async (t) => {
  const origin = { x: 0, y: 0 };
  const left = { x: -1, y: 0 };
  const up = { x: 0, y: -1 };
  const right = { x: 1, y: 0 };
  const shared = [left, origin, up];
  assert.deepEqual(junctions([shared, [left, origin]]), []);
  assert.deepEqual(junctions([shared, [left, right]]), [origin]);
  assert.deepEqual(junctions([shared, [left, right], [up, { x: 0, y: 1 }]]), [
    origin,
  ]);
  const { call, initial, edit } = await setup(t);
  const check = async (session) => {
    const diagram = (await call("exportDesign")).files.find(
      (f) => f.name === "schematic.svg",
    ).content;
    const dots = Array.from(
      diagram.matchAll(/<circle class="junction" cx="([^"]+)" cy="([^"]+)"/g),
      ([, x, y]) => ({ x: Number(x), y: Number(y) }),
    );
    const groups = Object.groupBy(
      session.schematicWires.filter((w) => w.to),
      (w) => w.netId,
    );
    const display = Object.values(groups).flatMap((wires) =>
      wires.length > 1 ? junctions(wires.map((w) => w.points)) : [],
    );
    assert.deepEqual(display, dots);
    return dots;
  };
  assert.equal((await check(initial)).length, 2);
  await check(
    await edit(initial, { type: "moveSymbol", id: "load", x: 121, y: 32 }),
  );
});

test("a USB board created from scratch can run on its own and keeps returns independent", async (t) => {
  const { call, initial, edit, preview } = await setup(t);
  const blank = await call("createProject", {
    id: "usb-probe",
    expectedRevision: initial.project.revision,
    start: {
      type: "blank",
      name: "Banc USB",
      boardWidth: 120,
      boardHeight: 90,
    },
  });
  const parts = await edit(
    blank,
    ...["esp32-devkit", "resistor-smd"].map((definitionId) => ({
      type: "insertComponent",
      definitionId,
    })),
  );
  const [u, r] = parts.project.components;
  const connect = (a, pinA, b, pinB) => ({
    type: "connectPins",
    from: { componentId: a.id, pinId: pinA },
    to: { componentId: b.id, pinId: pinB },
  });
  const wired = await edit(
    parts,
    connect(u, "1", r, "1"),
    connect(r, "2", u, "20"),
    {
      type: "setSimulation",
      settings: { ...parts.project.simulationSettings, duration: 0.01 },
    },
  );
  assert.deepEqual(
    wired.project.nets.map((n) => n.name),
    ["N1", "GND"],
  );
  const sample = (await call("simulate")).samples.at(-1);
  assert.ok(Math.abs(sample.readings[r.id].current - 0.0033) < 0.00001);
  assert.ok(Math.abs(sample.readings[r.id].voltage - 3.3) < 0.001);
  for (const power of ["1", "19"]) {
    const short = await edit(
      await call("session"),
      connect(u, power, u, "26"),
      connect(u, "26", u, "20"),
    );
    assert.ok(
      short.diagnostics.some(
        (d) => d.code === "erc.source-short" && d.severity === "error",
      ),
    );
    assert.equal((await preview(short)).applicable, false);
    await call("undo");
  }
  const more = await edit(
    await call("session"),
    { type: "renameNet", id: wired.project.nets[1].id, name: "0" },
    { type: "insertComponent", definitionId: "supply-dc" },
    { type: "insertComponent", definitionId: "resistor" },
  );
  const [supply, load] = more.project.components.slice(-2);
  const separate = await edit(more, connect(supply, "2", load, "2"));
  assert.deepEqual(
    separate.project.nets.map((n) => n.name),
    ["N1", "0", "N2"],
  );
  assert.equal(separate.project.nets[1].nodes.length, 2);
  const labelled = await edit(separate, {
    type: "renameNet",
    id: separate.project.nets[2].id,
    name: "RET",
  });
  const extended = await edit(labelled, connect(u, "14", load, "2"));
  assert.deepEqual(
    extended.project.nets.map((n) => n.name),
    ["N1", "0", "RET"],
  );
});

test("PCB preview is transient, revision guarded, cancellable and applies in one undo", async (t) => {
  const { dir, host, call, preview, apply, edit, initial } = await setup(t);
  const files = await readdir(dir);
  const job = host.start("previewPcbLayout", {
    expectedRevision: initial.project.revision,
  });
  const stopped = assert.rejects(job.promise, /annul/i);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await call("cancel", { jobId: job.id });
  await stopped;
  const first = await preview(initial);
  assert.equal(first.applicable, true);
  assert.equal(first.copper, "preserve");
  assert.ok(first.poses.some((p) => p.rotation !== 0));
  assert.ok(first.poses.every((p) => !initial.placementLocks.includes(p.id)));
  assert.equal(first.after.errors, 0);
  assert.equal(first.after.missingConnections, 0);
  assert.ok(first.before.airwireLengthMm > 0);
  assert.equal(first.after.airwireLengthMm, 0);
  assert.deepEqual(await call("session"), initial);
  assert.deepEqual(await readdir(dir), files);
  const moved = await edit(initial, {
    type: "moveSymbol",
    id: "load",
    x: 95,
    y: 36,
  });
  await assert.rejects(apply(first), /changé/);
  const next = await preview(moved);
  assert.notEqual(first.id, next.id);
  assert.deepEqual(first.traces, next.traces);
  await assert.rejects(apply(next, { traces: [] }), /unknown field/);
  const result = await apply(next);
  assert.deepEqual(result.silkscreens.main, next.silkscreen);
  assert.ok(Object.keys(next.silkscreen).length > 0);
  assert.deepEqual(result.project.schematic, moved.project.schematic);
  assert.deepEqual(result.project.nets, moved.project.nets);
  assert.deepEqual(result.project.traces, next.traces);
  assert.deepEqual(result.project.vias, next.vias);
  assert.equal(result.project.revision, moved.project.revision + 1);
  assert.equal(result.airwires.length, 0);
  assert.equal(result.copperAnchors.length, result.project.components.length);
  const again = await preview(result);
  assert.equal(again.applicable, false);
  await assert.rejects(apply(again), /appliquée/);
  await assert.rejects(apply(next), /changé/);
  const undo = await call("undo");
  assert.deepEqual(undo.project, {
    ...moved.project,
    revision: undo.project.revision,
  });
  assert.deepEqual(
    (await call("redo")).project.components,
    result.project.components,
  );
});

test("placement can be reviewed and applied independently of copper and symbolic wiring", async (t) => {
  const { initial, call, preview, apply } = await setup(t);
  await assert.rejects(
    preview(initial, { mode: "placement", copper: "reroute" }),
    /nécessite le routage/,
  );
  const placement = await preview(initial, { mode: "placement" });
  assert.ok(placement.applicable);
  assert.ok(placement.after.airwireLengthMm < placement.before.airwireLengthMm);
  assert.equal(placement.after.lengthMm, 0);
  assert.equal(
    placement.after.missingConnections,
    placement.before.missingConnections,
  );
  const result = await apply(placement);
  assert.deepEqual(result.project.traces, initial.project.traces);
  assert.deepEqual(result.project.vias, initial.project.vias);
  assert.deepEqual(result.project.nets, initial.project.nets);
  assert.deepEqual(result.schematicWires, initial.schematicWires);
  assert.deepEqual(result.airwires, placement.airwires);
  assert.deepEqual(
    (await call("undo")).project.components,
    initial.project.components,
  );
});

test("explicit locks round trip and partial routing preserves existing copper", async (t) => {
  const { initial, call, preview, edit, apply } = await setup(t);
  const locked = await edit(
    initial,
    { type: "setPlacementLock", id: "load", locked: true },
    { type: "setPlacementLock", id: "source", locked: false },
  );
  assert.deepEqual(locked.placementLocks, ["load", "esp32"]);
  const saved = await call("save");
  const imported = await call("import", saved.project);
  assert.deepEqual(imported.placementLocks, locked.placementLocks);
  const first = await preview(imported, { mode: "routing" });
  assert.equal(first.poses.length, 0);
  const routed = await apply(first);
  const deleted = routed.project.traces.find((t) => t.netId === "vin");
  const partial = await edit(routed, { type: "deleteTrace", id: deleted.id });
  assert.ok(partial.airwires.some((w) => w.netId === "vin"));
  const suggestion = await preview(partial);
  assert.equal(suggestion.after.missingConnections, 0);
  assert.ok(
    suggestion.poses.every(
      (p) => p.id !== "load" && !partial.copperAnchors.includes(p.id),
    ),
  );
  assert.deepEqual(
    suggestion.traces.slice(0, partial.project.traces.length),
    partial.project.traces,
  );
  assert.deepEqual(
    suggestion.vias.slice(0, partial.project.vias.length),
    partial.project.vias,
  );
  const fresh = await preview(partial, { copper: "reroute" });
  assert.ok(fresh.poses.every((p) => !partial.placementLocks.includes(p.id)));
  assert.match(fresh.warnings.join(" "), /remplacera/);
  assert.deepEqual(await call("session"), partial);
  const result = await apply(suggestion);
  const stable = await call("route");
  assert.deepEqual(stable, result);
  const impact = await call("previewCopperImpact", {
    expectedRevision: result.project.revision,
    commands: [{ type: "moveComponent", id: "load", x: 75, y: 41 }],
  });
  assert.ok(impact.traces > 0);
  assert.deepEqual(await call("session"), result);
  const reset = await edit(result, {
    type: "setPlacementLock",
    id: "source",
    locked: null,
  });
  assert.ok(reset.placementLocks.includes("source"));
  assert.equal(
    reset.project.components.find((c) => c.id === "source").placementLocked,
    undefined,
  );
});

test("extending two routed rails with through-hole and surface-mount loads preserves every previous branch", async (t) => {
  const { initial, call, preview, edit, apply } = await setup(t);
  let board = await apply(await preview(initial));
  for (const definitionId of [
    "resistor",
    "resistor-smd",
    "resistor",
    "resistor-smd",
  ]) {
    const added = await edit(board, { type: "insertComponent", definitionId });
    const componentId = added.project.components.at(-1).id;
    const wired = await edit(
      added,
      {
        type: "connectPins",
        from: { componentId, pinId: "1" },
        to: { componentId: "esp32", pinId: "1" },
      },
      {
        type: "connectPins",
        from: { componentId, pinId: "2" },
        to: { componentId: "source", pinId: "2" },
      },
    );
    assert.equal(wired.airwires.length, 2);
    const update = await preview(wired);
    assert.equal(update.applicable, true);
    assert.equal(update.after.missingConnections, 0);
    assert.equal(update.after.errors, 0);
    const result = await apply(update);
    for (const key of ["components", "traces", "vias"]) {
      const original = board.project[key];
      assert.deepEqual(result.project[key].slice(0, original.length), original);
    }
    assert.deepEqual(result.schematicWires, wired.schematicWires);
    board = result;
  }
  const restored = await call("undo");
  assert.equal(restored.airwires.length, 2);
  assert.equal(
    restored.project.components.length,
    board.project.components.length,
  );
});

test("the rotated pad outside a power resistor's body cannot enter a battery courtyard", async (t) => {
  const { call, preview, edit, apply } = await setup(t);
  const solar = await call("generate", {
    template: "solarCharging",
    name: "Recharge",
    inputVoltage: 6,
    loadCurrent: 1,
    boardWidth: 200,
    boardHeight: 140,
  });
  const initial = await apply(await preview(solar));
  const moved = await edit(initial, {
    type: "setComponentPose",
    id: "load",
    position: { x: 156, y: 67.2 },
    rotation: 270,
  });
  assert.ok(moved.diagnostics.some((d) => d.code === "drc.courtyard"));
  assert.ok(!moved.diagnostics.some((d) => d.code === "drc.overlap"));
  assert.ok(moved.openCopper.length > 0);
  const fixed = await preview(moved, { mode: "routing" });
  assert.equal(fixed.applicable, false);
  const automatic = await preview(moved);
  assert.equal(automatic.after.errors, 0);
  assert.deepEqual(
    automatic.poses.map((c) => c.id),
    ["load"],
  );
  const repaired = await apply(automatic);
  assert.deepEqual(repaired.openCopper, []);
  assert.deepEqual(repaired.airwires, []);
  for (const key of ["traces", "vias"]) {
    const saved = moved.project[key];
    assert.deepEqual(repaired.project[key].slice(0, saved.length), saved);
  }
});

test("board choice scopes PCB previews and model upgrades independently", async (t) => {
  const { call, preview, apply } = await setup(t);
  const s = await call("generate", {
    template: "machineCarriage",
    name: "Chariot",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 200,
    boardHeight: 140,
  });
  const drive = s.project.assembly.designs.find((d) => d.id === "drive");
  const motor = drive.definitions.find((d) => d.kind === "motor");
  motor.name = "Ancien modèle";
  const loaded = await call("import", s.project);
  assert.equal(
    (await call("previewModelUpgrade", { boardId: "control" })).length,
    0,
  );
  assert.ok(
    (await call("previewModelUpgrade", { boardId: "drive" })).some(
      (d) => d.id === motor.id,
    ),
  );
  const result = await preview(loaded, { boardId: "drive" });
  assert.equal(result.boardId, "drive");
  await assert.rejects(apply(result, { boardId: "control" }), /autre carte/);
  const accepted = await apply(result, { boardId: "drive" });
  assert.deepEqual(accepted.silkscreens.drive, result.silkscreen);
  assert.deepEqual(accepted.silkscreens.control, loaded.silkscreens.control);
  assert.equal(accepted.project.assembly.active, "drive");
  assert.deepEqual(accepted.project.traces, result.traces);
  assert.deepEqual(
    (await call("session", { boardId: "control" })).project.traces,
    loaded.project.traces,
  );
});

test("empty, shorted and physically blocked documents stay editable without invented routes", async (t) => {
  const { initial, call, edit, preview } = await setup(t);
  const blank = await call("createProject", {
    expectedRevision: initial.project.revision,
    id: "empty-pcb",
    start: { type: "blank", name: "Vide", boardWidth: 20, boardHeight: 20 },
  });
  assert.equal((await preview(blank)).applicable, false);
  await assert.rejects(
    edit(blank, { type: "insertComponent", definitionId: "esp32-devkit" }),
    /emplacement libre/,
  );
  assert.deepEqual(await call("session"), blank);
  const s = await call("generate", {
    template: "resistorLab",
    name: "Essai",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const blocked = await edit(s, {
    type: "moveComponent",
    id: "source",
    x: 5,
    y: 5,
  });
  const refused = await preview(blocked);
  assert.ok(refused.diagnostics.some((d) => d.code === "drc.body-hole"));
  assert.equal(refused.applicable, false);
  await assert.rejects(call("route"), /rejeté le routage/);
  assert.deepEqual((await call("session")).project, blocked.project);
  const restored = await call("undo");
  const short = await edit(restored, {
    type: "connectPins",
    from: { componentId: "source", pinId: "1" },
    to: { componentId: "source", pinId: "2" },
  });
  assert.ok(
    short.diagnostics.some(
      (d) => d.code === "erc.source-short" && d.severity === "error",
    ),
  );
  assert.equal((await preview(short)).applicable, false);
  const fixed = await edit(short, {
    type: "disconnectPin",
    pin: { componentId: "source", pinId: "2" },
  });
  assert.ok(fixed.diagnostics.some((d) => d.code === "erc.required-pin"));
  assert.ok(!fixed.diagnostics.some((d) => d.code === "erc.source-short"));
});
