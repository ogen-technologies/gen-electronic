import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Host } from "./helpers/host.mjs";
import { plateClearance } from "./helpers/assembly-clearance.mjs";

test("mounted rotations preserve plate clearance and repair intersecting legacy poses on open", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-mount-clearance-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  let { project } = await host.call("generate", {
    template: "machineCarriage",
    name: "Chariot Modbus",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const initial = structuredClone(project);
  const clearance = plateClearance(initial, "drive");
  assert.ok(clearance > 0);
  const apply = async (command) => {
    ({ project } = await host.call("apply", {
      expectedRevision: project.revision,
      commands: [command],
    }));
  };
  const drive = () => project.assembly.mounts.find((m) => m.id === "drive");
  for (const rotation of [
    { x: 0, y: -15, z: 0 },
    { x: 37, y: 23, z: 81 },
    { x: 0, y: 0, z: 90 },
  ]) {
    await apply({
      type: "setAssemblyPose",
      id: "drive",
      position: drive().position,
      rotation,
    });
    assert.deepEqual(drive().rotation, rotation);
    assert.ok(Math.abs(plateClearance(project, "drive") - clearance) < 1e-8);
    assert.deepEqual(project.assembly.mounts[0], initial.assembly.mounts[0]);
  }
  assert.ok(
    Math.abs(drive().position.z - initial.assembly.mounts[1].position.z) < 1e-8,
  );
  const legacy = structuredClone(initial);
  legacy.assembly.mounts[0].rotation.y = 15;
  assert.ok(plateClearance(legacy, "control") < 0);
  ({ project } = await host.call("import", legacy));
  assert.deepEqual(
    project.assembly.mounts[0].rotation,
    legacy.assembly.mounts[0].rotation,
  );
  assert.ok(Math.abs(plateClearance(project, "control")) < 1e-8);
  const repaired = project.assembly;
  assert.deepEqual(
    (await host.call("import", project)).project.assembly,
    repaired,
  );
  for (const placement of [
    { parentId: null },
    { position: { x: 0, y: 0, z: -20 } },
    { position: { x: 1000, y: 0, z: 10 } },
  ]) {
    Object.assign(
      legacy.assembly.mounts[0],
      initial.assembly.mounts[0],
      { rotation: { x: 10, y: 15, z: 0 } },
      placement,
    );
    assert.deepEqual(
      (await host.call("import", legacy)).project.assembly.mounts[0],
      legacy.assembly.mounts[0],
    );
  }
});

test("industrial templates share the wired electronics and build their own mechanical supports", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-machine-boards-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  for (const template of [
    "machineCarriage",
    "robotArm",
    "pneumaticStation",
    "conveyorCell",
  ]) {
    const { project } = await host.call("generate", {
      template,
      name: template,
      inputVoltage: 12,
      loadCurrent: 1,
      boardWidth: 120,
      boardHeight: 90,
    });
    const { parts, mounts, wires } = project.assembly;
    assert.deepEqual(
      mounts.map((m) => m.designId),
      ["control", "drive"],
    );
    assert.equal(wires.length, 3);
    const plate = parts.find((part) => part.id === "plate");
    assert.equal(Boolean(plate), template === "machineCarriage", template);
    for (const mount of mounts) {
      assert.equal(mount.parentId ?? null, plate?.id ?? null);
      assert.equal(mount.position.z + (plate?.position.z ?? 0), 0);
    }
  }
});

test("an in-flight assembly publishes measured poses and discards its preview when cancelled", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-live-machine-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { project } = await host.call("generate", {
    template: "robotArm",
    name: "Robot",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const job = host.start("machineRun", {
    expectedRevision: project.revision,
    duration: 600,
    mechanicalOnly: true,
  });
  const completion = job.promise.catch((error) => error);
  let sample;
  const deadline = Date.now() + 15000;
  while (!sample && Date.now() < deadline) {
    sample = await host.call("machinePreview", { jobId: job.id });
    if (!sample) await new Promise((done) => setTimeout(done, 75));
  }
  await host.call("cancel", { jobId: job.id });
  assert.match(String(await completion), /annul/i);
  assert.ok(Object.keys(sample.positions).length >= 6);
  assert.deepEqual(sample.electrical, {});
  assert.equal(await host.call("machinePreview", { jobId: job.id }), null);
});

test("mounted PCBs retain independent nets, shared design edits, instance wiring and portable files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-assembly-")),
    host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  let { project: p } = await host.call("generate", {
    template: "machineCarriage",
    name: "Table XY",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const apply = async (commands) => {
    p = (await host.call("apply", { expectedRevision: p.revision, commands }))
      .project;
  };
  const original = p.assembly,
    shared = {
      ...original.mounts[1],
      id: "drive2",
      name: "Second axe",
      program: { ...p.firmware, source: "void setup(){} void loop(){}" },
    };
  await apply([
    {
      type: "setAssembly",
      assembly: { ...original, mounts: [...original.mounts, shared] },
    },
  ]);
  await apply([{ type: "editBoardDesign", id: "drive" }]);
  assert.equal(p.assembly.active, "drive");
  assert.ok(p.components.some((c) => c.id === "motor"));
  const invalid = structuredClone(p.assembly);
  invalid.wires[0].from.pinId = "unknown";
  await assert.rejects(
    apply([{ type: "setAssembly", assembly: invalid }]),
    /Bornes du fil/,
  );
  assert.equal((await host.call("session")).project.revision, p.revision);
  const cycle = structuredClone(p.assembly);
  cycle.parts[0].parentId = "carriage";
  await assert.rejects(
    apply([{ type: "setAssembly", assembly: cycle }]),
    /Cycle/,
  );
  const files = (await host.call("exportDesign")).files;
  for (const id of ["control", "drive"])
    assert.ok(
      files.some((f) => f.name === "cartes/" + id + "/board.kicad_pcb"),
    );
  assert.match(
    files.find((f) => f.name === "faisceau.csv").content,
    /"control","plug","1","drive","plug","1"/,
  );
  assert.match(
    files.find((f) => f.name === "nomenclature-montage.csv").content,
    /"drive","Entraînement",2,"M1","motor",2/,
  );
  assert.equal(
    files.find((f) => f.name === "firmware/drive2/main.cpp").content,
    shared.program.source,
  );
  const snapshot = JSON.parse(
    files.find((f) => f.name === "project.genelec.json").content,
  );
  assert.deepEqual(snapshot, p);
  assert.deepEqual(
    (await host.call("import", snapshot)).project.assembly,
    p.assembly,
  );
});

test("two copper leads contribute their own voltage drops and Joule losses across board boundaries", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-harness-")),
    host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { project: p } = await host.call("generate", {
    template: "resistorLab",
    name: "Alimentation",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const { schemaVersion, revision, assembly, id, name, ...board } = p;
  const load = structuredClone(p.components.find((c) => c.id === "load"));
  load.values.resistance = 10;
  load.values.tempco = 0;
  const remote = {
    ...board,
    id: "remote",
    name: "Charge distante",
    components: [load],
    nets: [],
    traces: [],
    vias: [],
    schematic: { load: p.schematic.load },
    definitions: p.definitions.filter((d) => d.id === load.definitionId),
  };
  const zero = { x: 0, y: 0, z: 0 };
  const mounts = ["source", "remote"].map((id, i) => ({
    id,
    name: id,
    designId: id,
    parentId: null,
    program: null,
    position: { ...zero, x: 150 * i },
    rotation: zero,
  }));
  const wires = ["1", "2"].map((pin) => ({
    id: "W" + pin,
    name: "W" + pin,
    from: { instanceId: "source", componentId: "source", pinId: pin },
    to: { instanceId: "remote", componentId: "load", pinId: pin },
    lengthMm: 1000,
    sectionMm2: 0.0175,
    via: [],
  }));
  const session = await host.call("apply", {
    expectedRevision: revision,
    commands: [
      {
        type: "setAssembly",
        assembly: {
          active: "source",
          activeName: "Alimentation",
          designs: [remote],
          mounts,
          wires,
          parts: [],
        },
      },
    ],
  });
  const r = await host.call("machineRun", {
    duration: 0.05,
    expectedRevision: session.project.revision,
  });
  const instant = r.samples.at(-1);
  const { W1, W2 } = instant.wires;
  assert.ok(Math.abs(W1.current) > 0.9 && Math.abs(W1.current) < 1.1);
  assert.ok(Math.abs(W1.current + W2.current) < 1e-6);
  for (const v of [W1, W2]) {
    assert.ok(Math.abs(v.drop / v.current - 1) < 0.001);
    assert.ok(Math.abs(v.loss - v.current * v.current) < 0.001);
  }
  const distant = instant.electrical["remote/load"];
  assert.ok(instant.electrical["source/load"]);
  assert.ok(Math.abs(distant.voltage / distant.current - 10) < 0.001);
  assert.ok(Math.abs(Math.abs(distant.current) - Math.abs(W1.current)) < 0.001);
  const reopened = await host.call("machineReopen", {
    recording: r.recording,
  });
  assert.deepEqual(reopened.samples.at(-1).electrical, instant.electrical);
  for (const [kind, value] of [
    ["v", distant.voltage],
    ["i", distant.current],
  ]) {
    const csv = await host.call("machineChannel", {
      recording: r.recording,
      channel: kind + "/remote/load",
    });
    assert.equal(Number(csv.trim().split("\n").at(-1).split(",")[1]), value);
  }
});

test("measured machine metadata follows its physical configuration across portable board switches", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-model-")),
    host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  let { project: p } = await host.call("generate", {
    template: "machineCarriage",
    name: "Banc de test",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const qualification = async () =>
    JSON.parse(
      (await host.call("exportDesign")).files.find(
        (f) => f.name === "qualification-montage.json",
      ).content,
    );
  const rev = (await qualification()).modelRevision;
  const apply = async (commands) => {
    p = (await host.call("apply", { expectedRevision: p.revision, commands }))
      .project;
  };
  const entry = {
    level: "measured",
    reference: "Acquisition synthétique de test",
    modelRevision: rev,
    unit: "mm",
    conditions: "Charge de test",
    range: { minimum: 0, maximum: 10 },
    parameters: {},
    maximumError: 0.2,
  };
  await apply([
    {
      type: "setAssembly",
      assembly: { ...p.assembly, qualification: { "j/carriage@test": entry } },
    },
  ]);
  await apply([{ type: "editBoardDesign", id: "drive" }]);
  await apply([{ type: "renameProject", name: "Autre titre" }]);
  assert.equal((await qualification()).modelRevision, rev);
  let a = structuredClone(p.assembly);
  a.mounts[0].position.x += 1;
  await apply([{ type: "setAssembly", assembly: a }]);
  const q = await qualification();
  assert.notEqual(q.modelRevision, rev);
  assert.equal(q.channels["j/carriage@test"].modelRevision, rev);
  const archive = await host.call("exportPortable", {
    expectedRevision: p.revision,
  });
  assert.deepEqual(
    (await host.call("readPortable", { archive })).assembly.qualification,
    a.qualification,
  );
});

test("board navigation is read-only and edits, proposals and undo target the projected design", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-board-scope-")),
    host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  await host.call("generate", {
    template: "robotArm",
    name: "Portée",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 200,
    boardHeight: 140,
  });
  const saved = await host.call("save");
  const drive = await host.call("session", { boardId: "drive" });
  assert.equal(drive.dirty, false);
  assert.equal(drive.project.revision, saved.project.revision);
  assert.equal(drive.canUndo, saved.canUndo);
  assert.equal(drive.project.assembly.active, "drive");
  assert.deepEqual(await host.call("session"), saved);
  await assert.rejects(host.call("session", { boardId: "missing" }));
  assert.deepEqual(await host.call("session"), saved);
  const source = "// carte moteur\nvoid setup(){}\nvoid loop(){}";
  const change = await host.call("apply", {
    boardId: "drive",
    expectedRevision: drive.project.revision,
    commands: [{ type: "setFirmware", source }],
  });
  assert.equal(change.project.firmware.source, source);
  assert.equal(
    (await host.call("session", { boardId: "control" })).project.firmware
      .source,
    saved.project.firmware.source,
  );
  const review = await host.call("optimizePlacement", { boardId: "drive" });
  assert.ok(review.proposals.length);
  await assert.rejects(
    host.call("assistantApply", {
      boardId: "control",
      proposalId: review.proposals[0].id,
    }),
    /carte/,
  );
  assert.equal(
    (await host.call("session")).project.revision,
    change.project.revision,
  );
  await host.call("undo");
  assert.equal(
    (await host.call("session", { boardId: "drive" })).project.firmware.source,
    drive.project.firmware.source,
  );
  assert.equal((await host.call("session")).dirty, false);
});
