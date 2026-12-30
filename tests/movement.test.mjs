import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "vite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Host } from "./helpers/host.mjs";

test("movement previews survive latency, ordered replies, failures and document replacement against Rust", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "gen-movement-state-"));
  const host = new Host(dir);
  t.after(async () => {
    delete globalThis.window;
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  await build({
    configFile: false,
    logLevel: "silent",
    build: {
      ssr: "tests/helpers/movement.ts",
      outDir: ".tooling/movement-tests",
      emptyOutDir: true,
    },
  });
  const {
    useWorkbench: workbench,
    presentProject,
    useLaboratory: lab,
  } = await import(
    pathToFileURL(resolve(".tooling/movement-tests/movement.js")).href
  );
  let hold = true,
    fail = false,
    holdInputs = false,
    holdOneRead = false,
    rejectRead;
  const replies = [];
  globalThis.window = {
    __TAURI__: {
      core: {
        invoke: async (_name, { method, params }) => {
          if (method === "simulationRead" && holdOneRead) {
            holdOneRead = false;
            return new Promise((_, reject) => {
              rejectRead = reject;
            });
          }
          if (method === "apply" && fail) {
            fail = false;
            throw new Error("transport failure");
          }
          const result = await host.call(method, params);
          if (
            (method === "apply" && hold) ||
            (method === "simulationControl" &&
              params.control.type === "input" &&
              holdInputs)
          )
            await new Promise((release) => replies.push(release));
          return result;
        },
      },
    },
  };
  await workbench.getState().boot();
  const projected = () => {
    const state = workbench.getState();
    return presentProject(
      state.session.project,
      state.pendingMoves,
      state.documentEpoch,
    );
  };
  const point = () =>
    projected().components.find((c) => c.id === "load").position;
  const original = structuredClone(point());
  const revision = workbench.getState().session.project.revision;
  const first = workbench
    .getState()
    .move({ space: "pcb", positions: { load: { x: 90, y: 30 } } });
  assert.deepEqual(point(), { x: 90, y: 30 });
  assert.equal(
    workbench.getState().session.project.revision,
    revision,
    "a preview never invents a persisted revision",
  );
  await waitFor(() => replies.length === 1);
  const second = workbench
    .getState()
    .move({ space: "pcb", positions: { load: { x: 92.5, y: 34 } } });
  replies.shift()();
  assert.equal(await first, true);
  assert.deepEqual(
    point(),
    { x: 92.5, y: 34 },
    "an older reply cannot overwrite the newer gesture",
  );
  await waitFor(() => replies.length === 1);
  hold = false;
  replies.shift()();
  assert.equal(await second, true);
  assert.deepEqual(point(), { x: 92.5, y: 34 });
  assert.equal(workbench.getState().pendingMoves.length, 0);
  await workbench.getState().operation("undo");
  assert.deepEqual(point(), { x: 90, y: 30 });
  await workbench.getState().operation("undo");
  assert.deepEqual(point(), original);
  fail = true;
  assert.equal(
    await workbench
      .getState()
      .move({ space: "pcb", positions: { load: { x: 95, y: 30 } } }),
    false,
  );
  assert.deepEqual(
    point(),
    original,
    "failed transactions restore the acknowledged pose",
  );
  assert.match(workbench.getState().error, /transport failure/);
  fail = true;
  const rejected = workbench
    .getState()
    .move({ space: "pcb", positions: { load: { x: 95, y: 30 } } });
  const recovered = workbench
    .getState()
    .move({ space: "pcb", positions: { load: { x: 96, y: 35 } } });
  assert.deepEqual(await Promise.all([rejected, recovered]), [false, true]);
  assert.deepEqual(
    point(),
    { x: 96, y: 35 },
    "the next absolute target does not depend on a failed delta",
  );
  // Native validation stays authoritative and the preview must not hide an error.
  assert.equal(
    await workbench
      .getState()
      .move({ space: "pcb", positions: { load: { x: -100, y: 35 } } }),
    false,
  );
  assert.deepEqual(point(), { x: 96, y: 35 });
  // A delayed reply from a previous document is discarded, as is its queued edit.
  hold = true;
  const stale = workbench
    .getState()
    .move({ space: "pcb", positions: { load: { x: 98, y: 35 } } });
  await waitFor(() => replies.length === 1);
  const staleQueued = workbench
    .getState()
    .move({ space: "pcb", positions: { load: { x: 99, y: 35 } } });
  await workbench.getState().boot();
  const nextSession = workbench.getState().session;
  hold = false;
  replies.shift()();
  assert.deepEqual(await Promise.all([stale, staleQueued]), [false, false]);
  assert.equal(workbench.getState().session, nextSession);
  assert.equal(workbench.getState().pending, false);

  hold = true;
  const queued = Array.from({ length: 32 }, (_, i) =>
    workbench.getState().move({
      space: "pcb",
      positions: { load: { x: 80 + i * 0.5, y: 35 } },
    }),
  );
  assert.equal(workbench.getState().pendingMoves.length, 32);
  assert.equal(
    await workbench
      .getState()
      .move({ space: "pcb", positions: { load: { x: 110, y: 40 } } }),
    false,
  );
  assert.deepEqual(
    point(),
    { x: 95.5, y: 35 },
    "a rejected 33rd move never replaces the accepted preview",
  );
  await waitFor(() => replies.length === 1);
  hold = false;
  replies.shift()();
  assert.ok((await Promise.all(queued)).every(Boolean));
  assert.deepEqual(point(), { x: 95.5, y: 35 });
  assert.equal(workbench.getState().pendingMoves.length, 0);

  await host.call("generate", {
    name: "Movement lab",
    template: "opticalLab",
    inputVoltage: 5,
    loadCurrent: 0.1,
    boardWidth: 200,
    boardHeight: 140,
  });
  await workbench.getState().boot();
  const world = projected().world;
  assert.ok(world.objects.length >= 2);
  const [a, b] = world.objects;
  hold = true;
  const moveA = workbench.getState().move({
    space: "world",
    positions: { [a.id]: { ...a.position, x: a.position.x + 0.2 } },
  });
  await waitFor(() => replies.length === 1);
  const moveB = workbench.getState().move({
    space: "world",
    positions: { [b.id]: { ...b.position, z: b.position.z + 0.2 } },
  });
  hold = false;
  replies.shift()();
  assert.deepEqual(await Promise.all([moveA, moveB]), [true, true]);
  const saved = (await host.call("session")).project.world;
  assert.equal(
    saved.objects.find((o) => o.id === a.id).position.x,
    a.position.x + 0.2,
  );
  assert.equal(
    saved.objects.find((o) => o.id === b.id).position.z,
    b.position.z + 0.2,
    "world moves merge at dispatch and preserve the first object",
  );
  await lab.getState().load();
  await lab.getState().start();
  await lab.getState().control({ type: "pause" });
  assert.equal(lab.getState().frame.status, "paused");
  const sessionId = lab.getState().frame.sessionId;
  holdInputs = true;
  const liveA = lab.getState().moveObject(a.id, { ...a.position, x: 0.4 });
  await waitFor(() => replies.length === 1);
  const liveB = lab.getState().moveObject(a.id, { ...a.position, x: 0.6 });
  await lab.getState().refresh();
  const sequence = lab.getState().frame.sequence;
  assert.equal(
    lab.getState().objectMoves[a.id].position.x,
    0.6,
    "polling cannot clear the newer live preview",
  );
  replies.shift()();
  assert.equal(await liveA, true);
  assert.ok(
    lab.getState().frame.sequence >= sequence,
    "late input replies never rewind simulation frames",
  );
  assert.equal(lab.getState().objectMoves[a.id].position.x, 0.6);
  await waitFor(() => replies.length === 1);
  holdInputs = false;
  replies.shift()();
  assert.equal(await liveB, true);
  assert.deepEqual(lab.getState().objectMoves, {});
  const frame = await host.call("simulationRead", { sessionId });
  assert.equal(
    frame.sample.world.objects.find((o) => o.id === a.id).position.x,
    0.6,
  );
  assert.equal(
    (await host.call("session")).project.revision,
    workbench.getState().session.project.revision,
    "live movement never edits the board revision",
  );
  holdOneRead = true;
  const lateRead = lab.getState().refresh();
  await waitFor(() => !!rejectRead);
  await lab.getState().close();
  await lab.getState().load();
  await lab.getState().start();
  const restarted = lab.getState().frame;
  assert.notEqual(restarted.sessionId, sessionId);
  rejectRead(new Error("closed session read (controlled transport failure)"));
  await lateRead;
  assert.equal(lab.getState().frame.sessionId, restarted.sessionId);
  assert.equal(
    lab.getState().error,
    null,
    "a late failure from a closed experiment cannot stop its replacement",
  );
  await waitFor(() => lab.getState().frame.sequence > restarted.sequence);
  await lab.getState().close();
});

async function waitFor(condition) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, "timed out waiting for a native reply");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
