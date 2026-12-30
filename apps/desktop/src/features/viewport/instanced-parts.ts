import * as THREE from "three";

type Slot = {
  batch: Batch;
  index: number;
  source: THREE.Mesh;
  part: THREE.Group;
  color: THREE.Color;
  surface: boolean;
  led: boolean;
  filament: boolean;
};
type Batch = {
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  emission: THREE.InstancedBufferAttribute;
  temperature: THREE.InstancedBufferAttribute;
  slots: Slot[];
  capacity: number;
};
const white = new THREE.Color("white"),
  black = new THREE.Color("black"),
  burnt = new THREE.Color("#302921"),
  zero = new THREE.Matrix4().makeScale(0, 0, 0);

/** Picking uses lightweight proxies; only shared instance batches reach the GPU. */
export class InstancedParts {
  private batches = new Map<string, Batch>();
  private slots = new Map<string, Slot[]>();
  private matrix = new THREE.Matrix4();
  private root: THREE.Group;
  constructor(root: THREE.Group) {
    this.root = root;
  }
  add(part: THREE.Group) {
    const slots: Slot[] = [];
    const surfaces = new Set(part.userData.surfaces as THREE.Material[]);
    for (const child of part.children) {
      if (
        !(child instanceof THREE.Mesh) ||
        !(child.material instanceof THREE.MeshStandardMaterial) ||
        child.userData.genLabel
      )
        continue;
      const material = child.material;
      const key = [child.geometry.uuid, material.uuid].join(":");
      let batch = this.batches.get(key);
      if (!batch) {
        const shared = material.clone();
        shared.color.copy(white);
        shared.emissive.copy(black);
        shared.userData = {};
        shared.onBeforeCompile = (shader) => {
          shader.vertexShader =
            "attribute vec3 genEmission; varying vec3 vGenEmission;\n" +
            shader.vertexShader;
          shader.vertexShader = shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvGenEmission = genEmission;",
          );
          shader.fragmentShader =
            "varying vec3 vGenEmission;\n" + shader.fragmentShader;
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <emissivemap_fragment>",
            "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGenEmission;",
          );
        };
        shared.customProgramCacheKey = () => "gen-instance-emission-v1";
        const geometry = child.geometry.clone();
        const capacity = 32;
        const emission = new THREE.InstancedBufferAttribute(
          new Float32Array(capacity * 3),
          3,
        );
        geometry.setAttribute("genEmission", emission);
        const temperature = new THREE.InstancedBufferAttribute(
          new Float32Array(capacity),
          1,
        );
        geometry.setAttribute("genTemperature", temperature);
        const mesh = new THREE.InstancedMesh(geometry, shared, capacity);
        mesh.count = 0;
        mesh.castShadow = child.castShadow;
        mesh.receiveShadow = child.receiveShadow;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        batch = {
          mesh,
          geometry,
          material: shared,
          emission,
          temperature,
          slots: [],
          capacity,
        };
        this.root.add(mesh);
        this.batches.set(key, batch);
      }
      if (batch.slots.length === batch.capacity) this.grow(batch);
      const slot: Slot = {
        batch,
        index: batch.slots.length,
        source: child,
        part,
        color: material.color.clone(),
        surface: surfaces.has(material),
        led: Boolean(material.userData.led),
        filament: Boolean(child.userData.filament),
      };
      batch.slots.push(slot);
      batch.mesh.count = batch.slots.length;
      batch.mesh.setColorAt(slot.index, slot.color);
      slots.push(slot);
    }
    this.slots.set(part.userData.componentId, slots);
    this.update(part.userData.componentId);
  }
  private grow(batch: Batch) {
    const old = batch.mesh;
    batch.capacity *= 2;
    const emission = new THREE.InstancedBufferAttribute(
      new Float32Array(batch.capacity * 3),
      3,
    );
    const temperature = new THREE.InstancedBufferAttribute(
      new Float32Array(batch.capacity),
      1,
    );
    temperature.array.set(batch.temperature.array);
    batch.temperature = temperature;
    batch.geometry.setAttribute("genTemperature", temperature);
    emission.array.set(batch.emission.array);
    batch.emission = emission;
    batch.geometry.setAttribute("genEmission", emission);
    const mesh = new THREE.InstancedMesh(
      batch.geometry,
      batch.material,
      batch.capacity,
    );
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = old.count;
    mesh.castShadow = old.castShadow;
    mesh.receiveShadow = old.receiveShadow;
    const matrix = new THREE.Matrix4(),
      color = new THREE.Color();
    for (let i = 0; i < old.count; i++) {
      old.getMatrixAt(i, matrix);
      mesh.setMatrixAt(i, matrix);
      old.getColorAt(i, color);
      mesh.setColorAt(i, color);
    }
    this.root.remove(old);
    old.dispose();
    this.root.add(mesh);
    batch.mesh = mesh;
  }
  remove(id: string) {
    for (const slot of this.slots.get(id) ?? []) {
      const batch = slot.batch;
      const last = batch.slots.pop()!;
      if (last !== slot) {
        last.index = slot.index;
        batch.slots[slot.index] = last;
        batch.mesh.getMatrixAt(batch.mesh.count - 1, this.matrix);
        batch.mesh.setMatrixAt(slot.index, this.matrix);
        const color = new THREE.Color();
        batch.mesh.getColorAt(batch.mesh.count - 1, color);
        batch.mesh.setColorAt(slot.index, color);
        batch.temperature.setX(
          slot.index,
          batch.temperature.getX(batch.mesh.count - 1),
        );
        batch.temperature.needsUpdate = true;
        batch.emission.needsUpdate = true;
        for (let j = 0; j < 3; j++)
          batch.emission.setComponent(
            slot.index,
            j,
            batch.emission.getComponent(batch.mesh.count - 1, j),
          );
      }
      batch.mesh.count = batch.slots.length;
      batch.mesh.instanceMatrix.needsUpdate = true;
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
      batch.mesh.boundingSphere = null;
      batch.mesh.boundingBox = null;
      if (!batch.slots.length) {
        this.root.remove(batch.mesh);
        batch.mesh.dispose();
        batch.geometry.dispose();
        batch.material.dispose();
        for (const [key, b] of this.batches)
          if (b === batch) this.batches.delete(key);
      }
    }
    this.slots.delete(id);
  }
  update(id: string) {
    this.slots.get(id)?.[0]?.part.updateMatrixWorld(true);
    for (const slot of this.slots.get(id) ?? []) {
      slot.batch.mesh.setMatrixAt(
        slot.index,
        slot.part.visible && slot.source.visible ? slot.source.matrixWorld : zero,
      );
      slot.batch.mesh.instanceMatrix.needsUpdate = true;
      slot.batch.mesh.boundingSphere = null;
      slot.batch.mesh.boundingBox = null;
    }
  }
  appearance(
    id: string,
    emission: number,
    broken: boolean,
    damaged: boolean,
    temperature: number | undefined,
  ) {
    for (const slot of this.slots.get(id) ?? []) {
      const mesh = slot.batch.mesh;
      mesh.setColorAt(slot.index, slot.surface && damaged ? burnt : slot.color);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      slot.batch.temperature.setX(
        slot.index,
        temperature === undefined
          ? 0
          : 1 + THREE.MathUtils.clamp((temperature - 20) / 130, 0, 1),
      );
      slot.batch.temperature.needsUpdate = true;
      const glow = slot.led ? emission : 0;
      slot.batch.emission.setXYZ(
        slot.index,
        slot.color.r * glow,
        slot.color.g * glow,
        slot.color.b * glow,
      );
      slot.batch.emission.needsUpdate = true;
      if (slot.filament && slot.source.visible === broken) {
        slot.source.visible = !broken;
        this.update(id);
      }
    }
  }
  metrics() {
    return {
      drawMeshes: this.batches.size,
      instances: [...this.slots.values()].reduce((n, s) => n + s.length, 0),
    };
  }
  dispose() {
    for (const id of [...this.slots.keys()]) this.remove(id);
  }
}
