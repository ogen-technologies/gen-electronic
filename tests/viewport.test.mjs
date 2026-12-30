import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { DemandLoop } from "../apps/desktop/src/features/viewport/render-loop.ts";
import { ThermalField } from "../apps/desktop/src/features/viewport/thermal-field.ts";
import {
  printableStl,
  solidLabels,
} from "../apps/desktop/src/features/world/solids.ts";
import { PartGraph } from "../apps/desktop/src/features/viewport/part-graph.ts";
import {
  partModel,
  disposeTree,
} from "../apps/desktop/src/features/viewport/models.ts";
import { Host } from "./helpers/host.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("camera change events during drawing never create a second pending frame and stop at rest", () => {
  const queue = new Map();
  let next = 0,
    draws = 0,
    peak = 0;
  const loop = new DemandLoop(
    () => {
      draws++;
      if (draws < 5) for (let i = 0; i < 20; i++) loop.invalidate();
    },
    (callback) => {
      const id = next++;
      queue.set(id, callback);
      peak = Math.max(peak, queue.size);
      return id;
    },
    (id) => queue.delete(id),
  );
  for (let i = 0; i < 100; i++) loop.invalidate();
  assert.equal(queue.size, 1);
  while (queue.size) {
    assert.ok(draws < 10, "the camera must settle");
    const [id, callback] = queue.entries().next().value;
    queue.delete(id);
    callback(draws * 16);
  }
  assert.equal(draws, 5);
  assert.equal(peak, 1);
  loop.invalidate();
  loop.dispose();
  assert.equal(queue.size, 0);
  loop.invalidate();
  assert.equal(queue.size, 0);
});

test("actual Three models batch repeated MCU solids and reconcile moves without rebuilding", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "gen-electronic-geometry-"));
  const host = new Host(directory);
  t.after(async () => {
    await host.close();
    await rm(directory, { recursive: true, force: true });
  });
  const boot = await host.call("bootstrap");
  const p = boot.session.project;
  const create = (d, c) =>
    partModel(
      d,
      c,
      () =>
        new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial(),
        ),
    );
  const root = new THREE.Group();
  const graph = new PartGraph(root, create);
  graph.sync(p);
  const original = new Map(graph.parts);
  assert.equal(graph.builds, p.components.length);
  const mcu = p.components.find(
    (c) => p.definitions.find((d) => d.id === c.definitionId)?.kind === "mcu",
  );
  const model = graph.parts.get(mcu.id);
  assert.ok(
    model.userData.batchedMeshes < model.userData.sourceMeshes / 3,
    JSON.stringify(model.userData),
  );
  const same = structuredClone(p);
  same.revision++;
  same.name = "Renamed";
  same.firmware.source += "\n// unchanged geometry";
  assert.equal(graph.sync(same), false);
  assert.equal(graph.builds, p.components.length);
  const moved = structuredClone(same);
  moved.components[0].position.x += 10;
  assert.equal(graph.sync(moved), true);
  assert.equal(graph.builds, p.components.length);
  for (const [id, part] of graph.parts) assert.equal(part, original.get(id));
  const changed = structuredClone(moved);
  const power = changed.components.find((c) => c.id === "load");
  power.values.resistance *= 2;
  graph.sync(changed);
  assert.equal(graph.builds, p.components.length + 1);
  assert.notEqual(graph.parts.get(power.id), original.get(power.id));
  for (const [id, part] of graph.parts)
    if (id !== power.id) assert.equal(part, original.get(id));
  const reduced = {
    ...changed,
    components: changed.components.filter((c) => c.id !== power.id),
  };
  graph.sync(reduced);
  assert.equal(graph.parts.has(power.id), false);
  assert.equal(root.children.length, graph.metrics().drawMeshes);
  graph.dispose();
  assert.equal(root.children.length, 0);
});

test("500 repeated components share geometry and GPU batches, including independent thermal colors", () => {
  const definition = {
    id: "resistor",
    kind: "resistor",
    packageName: "Axial",
    width: 8,
    height: 3,
    depth: 3,
    color: "#d5ac7b",
    pins: [
      { id: "1", name: "A", x: -5, y: 0 },
      { id: "2", name: "B", x: 5, y: 0 },
    ],
    thermal: { resistance: 80, capacity: 0.3, maxTemperature: 150 },
  };
  const components = Array.from({ length: 500 }, (_, i) => ({
    id: `r${i}`,
    reference: `R${i + 1}`,
    definitionId: "resistor",
    position: { x: (i % 25) * 12, y: Math.floor(i / 25) * 8 },
    rotation: 0,
    values: { resistance: 1000 },
  }));
  const project = {
    board: { width: 320, height: 180 },
    components,
    definitions: [definition],
  };
  const root = new THREE.Group(),
    graph = new PartGraph(root, (d, c) =>
      partModel(
        d,
        c,
        () =>
          new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial(),
          ),
      ),
    );
  const start = performance.now();
  graph.sync(project);
  const metrics = graph.metrics();
  assert.equal(metrics.templates, 1);
  assert.equal(metrics.parts, 500);
  assert.ok(metrics.drawMeshes < 12, JSON.stringify(metrics));
  const geometries = new Set();
  for (const part of graph.parts.values())
    part.traverse((o) => {
      if (o instanceof THREE.Mesh) geometries.add(o.geometry);
    });
  assert.ok(geometries.size < 12);
  for (const [id, temperature] of [
    ["r0", 20],
    ["r1", 150],
  ]) {
    graph.appearance(id, {
      temperature,
      current: 0,
      state: "normal",
      thermalAvailable: true,
    });
  }
  const gpu = root.children
    .find((o) => o.isInstancedMesh)
    .geometry.getAttribute("genTemperature");
  assert.equal(gpu.getX(0), 1);
  assert.equal(gpu.getX(1), 2);
  assert.ok(root.children.some((o) => o.isInstancedMesh));
  console.log(
    `500 resistors: ${metrics.drawMeshes} GPU batches, ${geometries.size} geometries, ${Math.round(performance.now() - start)} ms CPU build (no GPU FPS assertion)`,
  );
  graph.dispose();
  assert.equal(root.children.length, 0);
});

test("thermal texture uses the selected simulated face and masks an absent field", () => {
  const field=new ThermalField(),project={board:{width:30,height:20}}, readings={a:{temperature:150,thermalAvailable:true}};
  const grid={columns:3,rows:2,layers:[[20,150,85,20,20,20],[20,20,20,46,20,20]]};
  field.update(project,readings,20,grid,0);
  assert.deepEqual([...field.material.uniforms.field.value.image.data],[0,255,128,0,0,0]);
  field.update(project,readings,20,grid,1);
  assert.equal(field.material.uniforms.field.value.image.data[3],51);
  field.update(project,readings,20,null,0);
  assert.equal(field.material.uniforms.hasField.value,false);
  assert.equal(field.material.uniforms.hasData.value,true);
  field.dispose();
});

test("each printable primitive yields a closed binary STL at scale on the print bed", () => {
  for (const kind of Object.keys(solidLabels)) {
    const item = {
      kind,
      size: { x: 0.03, y: 0.02, z: 0.04 },
      position: { x: 0.1, y: 0.02, z: -0.2 },
      rotation: 0,
    };
    const data = new DataView(printableStl([item]));
    const count = data.getUint32(80, true);
    assert.equal(data.byteLength, 84 + 50 * count);
    const bounds = new THREE.Box3(),
      edges = new Map();
    for (let i = 0; i < count; i++) {
      const vertices = [];
      for (let j = 0; j < 3; j++) {
        const offset = 84 + 50 * i + 12 + j * 12;
        const pt = new THREE.Vector3(
          ...[0, 4, 8].map((n) => data.getFloat32(offset + n, true)),
        );
        bounds.expandByPoint(pt);
        vertices.push(
          pt
            .toArray()
            .map((x) => Math.round(x * 1000))
            .join("/"),
        );
      }
      for (let j = 0; j < 3; j++) {
        const edge = [vertices[j], vertices[(j + 1) % 3]].sort().join(":");
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
    assert.ok(
      [...edges.values()].every((n) => n === 2),
      kind + " mesh must be watertight",
    );
    assert.ok(Math.abs(bounds.min.z) < 1e-4);
    assert.ok(
      bounds
        .getSize(new THREE.Vector3())
        .distanceTo(new THREE.Vector3(30, 40, 20)) < 0.001,
      kind,
    );
  }
});
