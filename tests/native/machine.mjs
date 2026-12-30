import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Host } from "../helpers/host.mjs";
const dir = resolve(
  process.env.GEN_NATIVE_TEST_DATA ?? ".tooling/native/machine-validation",
);
await mkdir(dir, { recursive: true });
const h = new Host(dir, {
  timeoutMs: 900000,
  executable: process.env.GEN_TEST_HOST,
});
try {
  const { project } = await h.call("generate", {
    template: "machineCarriage",
    name: "Chariot de qualification",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const plate = project.assembly.parts[0];
  const mesh = await h.call("meshPart", { features: plate.features });
  const uncut = await h.call("meshPart", {
    features: plate.features.slice(0, 1),
  });
  // Signed triangle volumes verify that all eight through holes actually remove material.
  function volume(v) {
    let sum = 0;
    for (let i = 0; i < v.length; i += 9) {
      const [a, b, c, d, e, f, g, k, l] = v.slice(i, i + 9);
      sum += a * (e * l - f * k) + b * (f * g - d * l) + c * (d * k - e * g);
    }
    return Math.abs(sum / 6);
  }
  const removed = volume(uncut) - volume(mesh),
    expected = 8 * Math.PI * 1.6 ** 2 * 5;
  assert.ok(Math.abs(removed - expected) < expected * 0.01);
  for (const [name, options] of [
    ["normal", {}],
    ["blocage", { blocked: true }],
    ["coupure", { unplug: "W0" }],
  ]) {
    const r = await h.call("machineRun", {
      duration: 0.55,
      expectedRevision: project.revision,
      ...options,
    });
    const end = r.samples.at(-1);
    assert.ok(
      r.frames.some(
        (f) => f.instance === "control" && f.bytes[1] === 6 && f.crc,
      ),
    );
    if (name === "coupure") {
      assert.ok(r.dropped >= 8);
      assert.ok(
        r.frames.every((f) => f.instance === "control" && f.delivered === 0),
      );
      assert.ok(end.positions.carriage < 0.001);
    } else {
      assert.ok(
        r.frames.some(
          (f) =>
            f.instance === "drive" &&
            f.bytes[1] === 6 &&
            f.crc &&
            f.delivered === 8,
        ),
      );
      assert.ok(
        r.frames.some(
          (f) =>
            f.instance === "drive" &&
            f.bytes[1] === 3 &&
            f.bytes[4] === (name === "normal" ? 1 : 0) &&
            f.crc,
        ),
      );
      assert.equal(end.positions.carriage, name === "normal" ? 20 : 0);
    }
    console.log(
      name,
      r.frames.length + " trames",
      end.positions.carriage.toFixed(3) + " mm",
      r.dropped + " octets sans destinataire",
    );
  }
  const station = (
    await h.call("generate", {
      template: "pneumaticStation",
      name: "Vérin avec autorisation RUN",
      inputVoltage: 12,
      loadCurrent: 1,
      boardWidth: 120,
      boardHeight: 90,
    })
  ).project;
  const rodTravel = async (unplug) => {
    const report = await h.call("machineRun", {
      duration: 0.65,
      expectedRevision: station.revision,
      unplug,
    });
    return Math.max(...report.samples.map((s) => s.positions.rod));
  };
  const enabled = await rodTravel(null),
    disconnected = await rodTravel("W0");
  assert.ok(enabled > 1, "Le firmware doit ouvrir le distributeur");
  assert.ok(
    disconnected < 0.5,
    "Une commande absente doit laisser le vérin au repos",
  );
  console.log(
    "Vérin et ESP32 :",
    enabled.toFixed(2),
    "mm avec RUN,",
    disconnected.toFixed(2),
    "mm sans liaison",
  );
} finally {
  await h.close();
}
