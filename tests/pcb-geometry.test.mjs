import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as T from "three";
import { Host } from "./helpers/host.mjs";
import {
  partModel,
  disposeTree,
} from "../apps/desktop/src/features/viewport/models.ts";
import { PartGraph } from "../apps/desktop/src/features/viewport/part-graph.ts";
import {
  pcbBounds,
  fitPcbDistance,
} from "../apps/desktop/src/features/viewport/pcb-framing.ts";
import {
  pcbDrills,
  boardMesh,
  copperMesh,
  landGeometry,
} from "../apps/desktop/src/features/viewport/pcb-mesh.ts";
import {
  antennaBounds,
  bodyBounds,
  padGeometry,
} from "../apps/desktop/src/features/viewport/footprint.ts";

const label = () =>
  new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial());
const board = { width: 40, height: 32, thickness: 1.6 };
const def = {
  id: "mixed",
  kind: "connector",
  packageName: "Hybrid",
  height: 4,
  width: 7,
  depth: 5,
  color: "#fff",
  pins: [
    {
      id: "T",
      name: "T",
      x: 2,
      y: 0,
      pad: { width: 4, height: 1.5, shape: "oval", drill: 0.8 },
    },
    {
      id: "S",
      name: "S",
      x: -2,
      y: 0,
      pad: { width: 2, height: 1, shape: "rect", drill: null },
    },
  ],
};
const c = {
  id: "test",
  reference: "P1",
  position: { x: 12, y: 14 },
  rotation: 90,
  definitionId: def.id,
  values: {},
};
const design = {
  board,
  components: [c],
  definitions: [def],
  vias: [{ position: { x: 23, y: 16 }, diameter: 1.2, drill: 0.6 }],
  traces: [
    {
      layer: "F.Cu",
      width: 0.4,
      points: [
        { x: 12, y: 16 },
        { x: 12, y: 16 },
        { x: 23, y: 16 },
      ],
    },
    {
      layer: "B.Cu",
      width: 0.4,
      points: [
        { x: 23, y: 16 },
        { x: 23, y: 26 },
      ],
    },
  ],
};
function ray(p, x, y, side = 1, b = board) {
  p.updateMatrixWorld(true);
  return new T.Raycaster(
    new T.Vector3(x - b.width / 2, b.height / 2 - y, side * 10),
    new T.Vector3(0, 0, -side),
  ).intersectObject(p, true);
}

test("board and assembly have open drills, round joints, two copper faces and rotated annuli", () => {
  const holes = pcbDrills(design);
  assert.equal(holes.length, 6);
  assert.deepEqual([holes[4].x, holes[4].y], [12, 16]);
  const substrate = boardMesh(design, holes);
  const copper = copperMesh(design, holes);
  assert.equal(copper.children.length, 3);
  for (const side of [1, -1]) {
    for (const { x, y } of holes) {
      assert.equal(ray(substrate, x, y, side).length, 0, "board drill open");
      assert.equal(
        ray(copper, x, y, side).length,
        0,
        "track does not plug drill",
      );
    }
    assert.ok(ray(substrate, 12, 12, side).length > 0, "no hole below SMD");
    assert.ok(
      ray(copper, 23.45, 16, side).length > 0,
      "annular ring on each side",
    );
  }
  assert.ok(ray(copper, 17, 16, 1).length > 0);
  assert.equal(ray(copper, 17, 16, -1).length, 0);
  assert.ok(ray(copper, 23, 22, -1).length > 0);
  assert.equal(ray(copper, 23, 22, 1).length, 0);
  assert.ok(ray(copper, 12, 17.7, -1).length > 0, "rotated long axis");
  assert.equal(ray(copper, 13.7, 16, -1).length, 0, "rotated short axis");
  assert.equal(ray(copper, 12, 12, -1).length, 0, "front-only SMD");
  assert.ok(
    Math.abs(ray(substrate, 20, 20, -1)[0].point.z + board.thickness) < 1e-5,
  );
  disposeTree(substrate);
  disposeTree(copper);
});

test("oblong pads have straight sides and model pins follow an uncommitted transform", () => {
  for (const [width, height] of [
    [4, 2],
    [2, 4],
  ]) {
    const geometry = landGeometry({
      width,
      height,
      shape: "oval",
      drill: null,
    });
    const m = new T.Mesh(geometry, new T.MeshBasicMaterial());
    const inside = (x, y) => ray(m, 20 + x, 16 - y).length > 0;
    assert.ok(inside(width === 4 ? 1 : 0.96, width === 4 ? 0.96 : 1));
    assert.equal(inside(width / 2 - 0.1, height / 2 - 0.1), false);
    disposeTree(m);
  }
  const scene = new T.Group();
  const graph = new PartGraph(scene, (def, c) => partModel(def, c, label));
  graph.sync(design);
  assert.ok(
    scene.children.some(
      (o) => o.isInstancedMesh && o.castShadow && o.receiveShadow,
    ),
  );
  const pin = { pinId: "T", componentId: "test" };
  assert.ok(
    graph.pinPosition(pin, design).distanceTo(new T.Vector3(-8, 0.35, 0)) <
      1e-8,
  );
  const item = graph.parts.get("test");
  item.position.set(1, 0, 2);
  item.rotation.y = -Math.PI;
  assert.ok(
    graph
      .pinPosition(pin, design, true)
      .distanceTo(new T.Vector3(-1, 0.35, 2)) < 1e-8,
  );
  assert.ok(
    graph.pinPosition(pin, design).distanceTo(new T.Vector3(-8, 0.35, 0)) <
      1e-8,
  );
  graph.dispose();
});

test("PCB framing includes tall and overhanging parts in portrait and landscape views", () => {
  const envelope = pcbBounds({
    ...design,
    definitions: [{ ...def, height: 63 }],
    components: [{ ...c, position: { x: -2, y: 14 } }],
  });
  assert.ok(envelope.max.y >= 63);
  assert.ok(envelope.min.x < -board.width / 2 - 2);
  const center = envelope.getCenter(new T.Vector3()),
    size = envelope.getSize(new T.Vector3());
  for (const aspect of [0.35, 1, 1.4, 2.4]) {
    for (const direction of [
      [1, 1.3, 1.4],
      [-0.2, 0.5, -1],
      [0.001, -1, 0.001],
      [1, 0, 0],
    ]) {
      const axis = new T.Vector3(...direction).normalize();
      const camera = new T.PerspectiveCamera(42, aspect, 0.1, 10000);
      camera.position
        .copy(center)
        .addScaledVector(
          axis,
          fitPcbDistance(size, axis, T.MathUtils.degToRad(camera.fov), aspect),
        );
      camera.lookAt(center);
      camera.updateMatrixWorld();
      let scale = 0;
      for (const x of [envelope.min.x, envelope.max.x])
        for (const y of [envelope.min.y, envelope.max.y])
          for (const z of [envelope.min.z, envelope.max.z]) {
            const pt = new T.Vector3(x, y, z).project(camera);
            assert.ok(Math.abs(pt.z) < 1);
            scale = Math.max(scale, Math.abs(pt.x), Math.abs(pt.y));
          }
      assert.ok(scale <= 0.88 && scale >= 0.85);
    }
  }
});

test("local triangulation preserves both faces and bounds triangle coverage around long pin rows", () => {
  const positions = [];
  for (const x of [19.25, 44.65])
    for (let i = 0; i < 19; i++) positions.push({ x, y: 17.31 + i * 2.54 });
  // Neither axis separates these holes. Their circular outlines still fit.
  positions.push({ x: 90, y: 37 }, { x: 90.8, y: 37.8 });
  const d = {
    board: { width: 120, height: 90, thickness: 1.6 },
    vias: positions.map((position) => ({ position, diameter: 1.08, drill: 1 })),
    components: [],
    definitions: [],
    traces: [],
  };
  const holes = pcbDrills(d);
  const base = boardMesh(d, holes);
  const vertices = base.geometry.getAttribute("position");
  const area = d.board.width * d.board.height;
  const expected =
    area -
    holes.reduce(
      (sum, { radius }) => sum + 8 * Math.sin(Math.PI / 8) * radius ** 2,
      0,
    );
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3();
  for (const side of [1, -1]) {
    let coverage = 0,
      surface = 0;
    for (let i = 0; i < vertices.count; i += 3) {
      a.fromBufferAttribute(vertices, i);
      b.fromBufferAttribute(vertices, i + 1);
      c.fromBufferAttribute(vertices, i + 2);
      if (a.z !== b.z || a.z !== c.z || (a.z === 0) !== (side === 1)) continue;
      const signed =
        ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
      assert.ok(signed * side >= 0);
      surface += signed * side;
      coverage +=
        (Math.max(a.x, b.x, c.x) - Math.min(a.x, b.x, c.x)) *
        (Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y));
    }
    assert.ok(Math.abs(surface - expected) < 0.001, "continuous board surface");
    assert.ok(coverage < 4 * area, "no fan of long triangles across the board");
    for (const { x, y } of holes)
      assert.equal(ray(base, x, y, side, d.board).length, 0);
  }
  disposeTree(base);
});

test("a dense board keeps its drills through triangulation and both layers in a bounded number of draws", () => {
  const vias = Array.from({ length: 1000 }, (_, i) => ({
    position: { x: 10 + (i % 40) * 2, y: 10 + Math.floor(i / 40) * 2 },
    diameter: 1.1,
    drill: 0.5,
  }));
  const d = {
    ...design,
    board: { width: 100, height: 75, thickness: 1.2 },
    vias,
    components: [],
    traces: [],
  };
  const base = boardMesh(d),
    cu = copperMesh(d);
  assert.equal(base.children.length, 1);
  assert.equal(cu.children.length, 1);
  for (const index of [0, 397, 580, 999]) {
    const { x, y } = vias[index].position;
    assert.equal(ray(base, x, y, 1, d.board).length, 0);
    assert.ok(ray(base, x + 0.9, y, 1, d.board).length > 0);
    assert.ok(ray(cu, x + 0.4, y, -1, d.board).length > 0);
  }
  disposeTree(base);
  disposeTree(cu);
});

test("every catalogue model fits its physical PCB envelope including asymmetric bodies and actual lands", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "gen-models-"));
  const host = new Host(dir);
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { catalog } = await host.call("bootstrap");
  assert.ok(catalog.length >= 900);
  const antenna = antennaBounds(catalog.find((d) => d.id === "esp32-devkit"));
  assert.ok(Math.abs(antenna.y + 30.17) < 1e-6);
  assert.equal(antenna.width, 18);
  assert.equal(antenna.height, 10);
  assert.equal(antennaBounds(def), null);
  for (const d of catalog) {
    const model = partModel(
      d,
      {
        ...c,
        definitionId: d.id,
        values: Object.fromEntries(d.parameters.map((p) => [p.key, p.initial])),
      },
      label,
    );
    const body = bodyBounds(d);
    const expected = new T.Box2(
      new T.Vector2(body.x, body.y),
      new T.Vector2(body.x + body.width, body.y + body.height),
    );
    for (const pin of d.pins) {
      const pad = padGeometry(d, pin);
      expected.expandByPoint(
        new T.Vector2(pin.x - pad.width / 2, pin.y - pad.height / 2),
      );
      expected.expandByPoint(
        new T.Vector2(pin.x + pad.width / 2, pin.y + pad.height / 2),
      );
    }
    model.updateMatrixWorld(true);
    const actual = new T.Box3();
    model.traverse((o) => {
      if (!o.isMesh || o.userData.genLabel) return;
      o.geometry.computeBoundingBox();
      actual.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
    });
    const epsilon = 0.002;
    assert.ok(
      !actual.isEmpty() &&
        actual.min.x >= expected.min.x - epsilon &&
        actual.min.z >= expected.min.y - epsilon &&
        actual.max.x <= expected.max.x + epsilon &&
        actual.max.z <= expected.max.y + epsilon,
      d.id + " exceeds the PCB envelope",
    );
    // Printed polarity and pin-one marks sit just above the nominal shell.
    assert.ok(
      actual.max.y <= d.height + (d.package?.standoffMm ?? 0.5) + 0.1 + epsilon,
      d.id + " exceeds nominal height",
    );
    disposeTree(model);
  }
});
