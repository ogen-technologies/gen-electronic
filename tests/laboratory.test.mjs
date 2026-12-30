import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host } from "./helpers/host.mjs";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
test("isolated laboratory freezes structure, pauses virtual time, accepts live inputs and exports raw traces", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "gen-laboratory-")),
    host = new Host(directory);
  t.after(async () => {
    await host.close();
    await rm(directory, { recursive: true, force: true });
  });
  await host.call("bootstrap");
  const session = await host.call("generate", {
    name: "Lab fixture",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const recipe = await host.call("simulationRecipe");
  recipe.probes = [
    { type: "component", componentId: "load", quantity: "current" },
    { type: "voltage", positive: "vin", negative: "ground" },
  ];
  const started = await host.call("simulationStart", {
    expectedRevision: session.project.revision,
    recipe,
  });
  const sessionId = started.sessionId;
  assert.equal(session.project.simulationSettings.ambient, 19);
  assert.equal(started.sample.ambient, 19);
  assert.equal(started.sample.readings.load.temperature, 19);
  const control = (control) =>
    host.call("simulationControl", { sessionId, control });
  const paused = await control({ type: "pause" });
  await delay(25);
  const still = await host.call("simulationRead", { sessionId });
  assert.equal(still.sample.time, paused.sample.time);
  await assert.rejects(
    host.call("apply", {
      expectedRevision: session.project.revision,
      commands: [
        { type: "setParameter", id: "load", key: "resistance", value: 200 },
      ],
    }),
    /laboratoire/i,
  );
  const original = (await host.call("session")).project;
  assert.deepEqual(original, session.project);
  const changed = await host.call("simulationControl", {
    sessionId,
    immediate: true,
    control: {
      type: "input",
      stimulus: {
        type: "parameter",
        time: 0,
        componentId: "load",
        key: "resistance",
        value: 200,
      },
    },
  });
  const { tempco } = original.components.find((c) => c.id === "load").values;
  const loadReading = changed.sample.readings.load;
  const resistance = 200 * (1 + tempco * 1e-6 * (loadReading.temperature - 25));
  assert.ok(Math.abs(loadReading.current - 10 / (resistance + 0.05)) < 1e-6);
  await control({ type: "step", seconds: 0.001 });
  let next;
  for (let i = 0; i < 100; i++) {
    next = await host.call("simulationRead", { sessionId });
    if (next.status === "paused") break;
    await delay(10);
  }
  assert.equal(next.status, "paused");
  assert.ok(Math.abs(next.sample.time - paused.sample.time - 0.001) < 1e-10);
  const trace = await host.call("simulationTrace", {
    sessionId,
    start: 0,
    end: 1,
    pixels: 120,
  });
  assert.equal(trace.series.length, 2);
  assert.ok(
    trace.series.every((s) => Number.isFinite(s.rms) && s.points.length <= 244),
  );
  for (const format of ["csv", "vcd"]) {
    const data = await host.call("simulationExport", {
      sessionId,
      start: 0,
      end: 1,
      format,
    });
    if (format === "csv") {
      const last = data.content
        .trim()
        .split("\n")
        .filter((row) => row.startsWith("CH1,"))
        .at(-1)
        .split(",");
      assert.equal(Number(last[1]), next.sample.time);
      // Trace endpoints and the published reading may differ by a floating-point ULP.
      const expected = next.sample.readings.load.current;
      assert.ok(
        Math.abs(Number(last[2]) - expected) <=
          4 * Number.EPSILON * Math.max(1, Math.abs(expected)),
        "L’export doit conserver la mesure à la précision numérique près",
      );
    }
    assert.match(
      data.content,
      format === "csv" ? /channel,time_s,value,unit/ : /\$timescale 1ns/,
    );
  }
  assert.deepEqual((await host.call("session")).project, session.project);
  await control({ type: "reset" });
  const reset = await host.call("simulationRead", { sessionId });
  assert.equal(reset.status, "paused");
  assert.equal(reset.sample.time, 0);
  assert.ok(reset.sample.readings.load.current > 0.09);
  await control({ type: "stop" });
  await host.call("simulationClose", { sessionId });
  const again = await host.call("simulationStart", {
    expectedRevision: session.project.revision,
    recipe,
  });
  await host.call("simulationClose", { sessionId: again.sessionId });
});
