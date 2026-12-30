import assert from "node:assert/strict";
import { mkdtemp, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { Host } from "../helpers/host.mjs";
const parent = resolve(".tooling/assistant-validation");
await mkdir(parent, { recursive: true });
const h = new Host(await mkdtemp(join(parent, "montage-")), {
  timeoutMs: 300000,
  executable: process.env.GEN_TEST_HOST,
});
try {
  const { project } = await h.call("generate", {
    template: "pneumaticStation",
    name: "Banc assistant",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const report = await h.call("machineRun", {
    expectedRevision: project.revision,
    mechanicalOnly: true,
    duration: 0.4,
  });
  const request = {
    mode: "design",
    target: "assembly",
    selected: "rod",
    history: [],
    view: "3d",
  };
  const ask = async (prompt, m = {}) =>
    h.call("assistantAsk", { ...request, prompt, ...m });
  const diagnosis = await ask(
    "Explique les pressions du vérin à cet instant et cite leurs unités.",
    { recordedSample: { recording: report.recording, time: 0.31 } },
  );
  assert.equal(diagnosis.proposals.length, 0);
  assert.match(diagnosis.summary, /bar/i);
  const edit = await ask(
    "À 0,4 seconde, règle la consigne de rod à 50 % de sa course. Ne change pas les autres consignes.",
  );
  assert.equal(edit.proposals.length, 1);
  assert.deepEqual(edit.proposals[0].batch.commands, [
    { type: "setMachineDemand", partId: "rod", time: 0.4, demand: 0.5 },
  ]);
  const unchanged = (await h.call("session")).project;
  assert.deepEqual(unchanged, project);
  const id = edit.proposals[0].id;
  const next = await h.call("assistantApply", {
    proposalId: id,
    expectedRevision: project.revision,
  });
  assert.ok(
    next.session.project.assembly.plant.steps.some(
      (s) => s.partId === "rod" && s.time === 0.4 && s.demand === 0.5,
    ),
  );
  assert.deepEqual(
    next.session.project.assembly.mounts,
    project.assembly.mounts,
  );
  await assert.rejects(
    ask("Lis la trace de cet essai.", {
      recordedSample: { recording: report.recording, time: 0.31 },
    }),
    /révision/,
  );
  console.log(
    "Lecture du signal en bar, proposition minimale, application explicite et rejet de la trace périmée validés.",
  );
} finally {
  await h.close();
}
