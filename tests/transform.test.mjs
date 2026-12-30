import { test } from "node:test";
import assert from "node:assert/strict";
import { Euler, MathUtils, Quaternion, Vector3 } from "three";
import {
  boardTarget,
  assemblyTarget,
  physicalTarget,
} from "../apps/desktop/src/features/viewport/transform-target.ts";
import {
  movedAssembly,
  movementCommands,
} from "../apps/desktop/src/core/movement.ts";
import {
  rectangle,
  transform,
  terminalPoint,
} from "../apps/desktop/src/features/assembly/model.ts";
import {
  orientation,
  topNormal,
} from "../apps/desktop/src/features/world/pose.ts";
import { printableStl } from "../apps/desktop/src/features/world/solids.ts";
import { plateClearance } from "./helpers/assembly-clearance.mjs";

const xyz = (x = 0, y = 0, z = 0) => ({ x, y, z });
const delta = (axis, degrees = 0, offset = new Vector3()) => ({
  axis,
  degrees,
  offset,
});
const near = (a, b, tolerance = 1e-6) =>
  assert.ok(a.distanceTo(b) < tolerance, `${a.toArray()} vs ${b.toArray()}`);

test("PCB group rotation uses its shared pivot, preserves the board plane and produces absolute poses", () => {
  const components = [
    { id: "a", reference: "U1", position: { x: 8, y: 10 }, rotation: 90 },
    { id: "b", reference: "J1", position: { x: 12, y: 10 }, rotation: 0 },
  ];
  const p = { board: { width: 20, height: 20 }, components };
  const target = boardTarget(p, ["b", "a"]);
  assert.deepEqual(target.translate, ["x", "y"]);
  const result = target.resolve(delta("z", 90), "rotate");
  assert.deepEqual(result.move.positions, {
    a: { x: 10, y: 8 },
    b: { x: 10, y: 12 },
  });
  assert.deepEqual(result.move.rotations, { a: 180, b: 90 });
  assert.deepEqual(
    movementCommands(p, result.move).map((c) => c.type),
    ["setComponentPose", "setComponentPose"],
  );
  assert.deepEqual(
    target.resolve(delta("x", 0, new Vector3(30, 0, 0)), "translate").move
      .positions,
    { a: { x: 16, y: 10 }, b: { x: 20, y: 10 } },
  );
});

test("moving a rotated support carries the mounted board and its terminal by the same world displacement", () => {
  const part = {
    id: "support",
    name: "Équerre",
    parentId: null,
    position: xyz(8, 4, 12),
    rotation: xyz(25, 17, 40),
    features: [rectangle(20, 10, 5)],
  };
  const m = {
    id: "mount",
    name: "Commande",
    parentId: "support",
    designId: "main",
    position: xyz(10, 2, 3),
    rotation: xyz(0, 15, 25),
  };
  const a = {
    active: "main",
    activeName: "Essai",
    parts: [part],
    mounts: [m],
    designs: [],
    wires: [],
  };
  const p = {
    assembly: a,
    board: { width: 40, height: 20 },
    components: [
      { id: "u", definitionId: "d", rotation: 0, position: { x: 20, y: 10 } },
    ],
    definitions: [{ id: "d", pins: [{ id: "1", x: 1, y: 0 }] }],
  };
  const terminal = { instanceId: "mount", componentId: "u", pinId: "1" };
  const r = assemblyTarget(p, "support").resolve(
    delta("x", 0, new Vector3(4, 6, 12)),
    "translate",
  );
  const next = movedAssembly(p, r.move);
  near(
    terminalPoint(p, next, terminal).sub(terminalPoint(p, a, terminal)),
    new Vector3(4, 6, 12),
  );
  const child = assemblyTarget(p, "mount");
  const rotated = child.resolve(delta("z", 30), "rotate");
  const after = movedAssembly(p, rotated.move).mounts[0];
  const q = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 6)
    .multiply(
      new Quaternion().setFromEuler(
        new Euler(0, MathUtils.degToRad(15), MathUtils.degToRad(25), "ZYX"),
      ),
    );
  const local = new Quaternion().setFromRotationMatrix(
    transform({ ...a, parts: [] }, after),
  );
  assert.ok(q.angleTo(local) < 1e-6);
  assert.deepEqual(after.position, m.position);
  assert.throws(
    () =>
      movementCommands(
        { ...p, assembly: { ...a, mounts: [{ ...m, parentId: null }] } },
        rotated.move,
      ),
    /support/,
  );
});

test("a PCB tilt previews the full corner clearance in the support frame before saving", () => {
  const plate = {
    id: "plate",
    parentId: null,
    position: xyz(8, 4, 12),
    rotation: xyz(25, 17, 40),
    features: [rectangle(220, 140, 5)],
  };
  const mount = {
    id: "pcb",
    designId: "main",
    parentId: plate.id,
    position: xyz(5, 0, 10),
    rotation: xyz(),
  };
  const p = {
    board: { width: 120, height: 90, thickness: 1.6 },
    assembly: {
      active: "main",
      mounts: [mount],
      parts: [plate],
      designs: [],
      wires: [],
    },
  };
  const target = assemblyTarget(p, mount.id);
  const initial = plateClearance(p, mount.id);
  for (const [axis, angle] of [
    ["x", -22.5],
    ["y", 15],
    ["z", 90],
  ]) {
    const preview = target.resolve(delta(axis, angle), "rotate");
    const next = { ...p, assembly: movedAssembly(p, preview.move) };
    assert.ok(Math.abs(plateClearance(next, mount.id) - initial) < 1e-6);
    near(preview.pivot, assemblyTarget(next, mount.id).pivot);
  }
});

test("inclined grouped print solids retain their relative orientation and extrude along their face normal", () => {
  const box = {
    id: "a",
    name: "Pavé",
    kind: "box",
    group: "g",
    size: xyz(0.04, 0.02, 0.01),
    position: xyz(0.01, 0.02, 0),
    rotation: 20,
    tiltX: 30,
    tiltZ: -15,
  };
  const other = { ...box, id: "b", position: xyz(0.04, 0.02, 0), tiltX: 0 };
  const world = { objects: [box, other], placements: {} };
  const turned = physicalTarget(world, "a", false).resolve(
    delta("z", 90),
    "rotate",
  ).move;
  near(new Vector3().copy(turned.positions.b), new Vector3(0.01, 0.05, 0));
  const q = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)
    .multiply(new Quaternion().setFromEuler(orientation(box)));
  assert.ok(
    q.angleTo(new Quaternion().setFromEuler(orientation(turned.rotations.a))) <
      1e-6,
  );
  const pushed = physicalTarget(world, "a", false, undefined, true).resolve(
    delta("y", 0, new Vector3(0, 6, 0)),
    "extrude",
  ).move;
  const face = topNormal(box);
  near(
    new Vector3()
      .copy(pushed.positions.a)
      .addScaledVector(face, -pushed.heights.a / 2),
    new Vector3().copy(box.position).addScaledVector(face, -box.size.y / 2),
  );
  const level = { ...box, position: xyz(), rotation: 0, tiltX: 0, tiltZ: 90 };
  const stl = new DataView(printableStl([level]));
  const z = [];
  for (let f = 0; f < stl.getUint32(80, true); f++)
    for (let v = 0; v < 3; v++)
      z.push(stl.getFloat32(84 + 50 * f + 12 + 12 * v + 8, true));
  assert.ok(Math.abs(Math.max(...z) - 40) < 1e-4);
  assert.ok(Math.abs(Math.min(...z)) < 1e-4);
});
