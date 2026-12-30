import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host } from "../helpers/host.mjs";
const dir = await mkdtemp(join(tmpdir(), "gen-fem-"));
const host = new Host(dir, { timeoutMs: 120000 });
try {
  const features = [
    {
      operation: "add",
      base: 0,
      depth: 4,
      radius: 0,
      center: { x: 0, y: 0 },
      profile: [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 8 },
        { x: 0, y: 8 },
      ],
    },
  ];
  const theory = (1 * 80 ** 3) / (3 * 69000 * ((8 * 4 ** 3) / 12));
  const errors = [];
  for (const sizeMm of [4, 2]) {
    const input = { features, sizeMm };
    const mesh = await host.call("structuralStudy", input);
    assert.equal(mesh.faces.length, 6);
    const ends = mesh.faces.toSorted((a, b) => a.center[0] - b.center[0]);
    const load = {
      fixed: [ends[0].id],
      loaded: [ends.at(-1).id],
      force: [0, 0, -1],
      youngMpa: 69000,
      poisson: 0.33,
    };
    const r = await host.call("structuralStudy", { ...input, load });
    assert.ok(Math.abs(r.reaction[2] - 1) < 0.001);
    assert.equal(r.vonMises.length, r.vertices.length);
    assert.ok(r.vonMises.every((v) => Number.isFinite(v) && v >= 0));
    const deflection = -r.loadedMean[2];
    const error = Math.abs(deflection / theory - 1);
    assert.ok(error < 0.04, "Comparaison à la poutre en porte-à-faux");
    errors.push(error);
    console.log(
      sizeMm +
        " mm · " +
        r.elements +
        " tétraèdres · flèche " +
        deflection.toFixed(5) +
        " mm · réaction " +
        r.reaction[2].toFixed(5) +
        " N",
    );
    if (sizeMm === 2) {
      const torque = await host.call("structuralStudy", {
        ...input,
        load: { ...load, force: [0, 0, 0], momentNm: [0, 0.02, 0] },
      });
      assert.ok(Math.abs(torque.reactionMomentNm[1] + 0.02) < 0.0002);
      assert.ok(Math.hypot(...torque.reaction) < 0.0002);
    }
    await assert.rejects(
      host.call("structuralStudy", {
        ...input,
        load: { ...load, loaded: load.fixed },
      }),
      /distinctes/,
    );
  }
  assert.ok(Math.abs(errors[0] - errors[1]) < 0.025);
} finally {
  await host.close();
  await rm(dir, { recursive: true, force: true });
}
