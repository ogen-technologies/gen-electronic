import * as THREE from "three";
import type {
  ComponentDefinition,
  ComponentInstance,
  ProjectSnapshot,
  PinRef,
  Point,
  ComponentReading,
} from "../../../../../packages/contracts";
import { partModel, disposeTree, label } from "./models.ts";
import { InstancedParts } from "./instanced-parts.ts";
import { LabelAtlas, type PartLabel } from "./label-atlas.ts";
export function modelSignature(d: ComponentDefinition, c: ComponentInstance) {
  return JSON.stringify([
    d.id,
    d.kind,
    d.packageName,
    d.package,
    d.package?.family==="axial-resistor" ? [c.values.resistance,c.values.tolerance] : null,
    d.width,
    d.height,
    d.depth,
    d.color,
    d.pins,
    c.reference,
    d.id === "resistor-power" || d.id.startsWith("power-")
      ? [c.values.resistance, c.values.ratedPower]
      : null,
    d.kind.startsWith("switch") ? c.values : null,
  ]);
}
function geometryKey(d: ComponentDefinition, c: ComponentInstance) {
  return JSON.stringify([
    d.kind,
    d.packageName,
    d.package,
    d.package?.family==="axial-resistor" ? [c.values.resistance,c.values.tolerance] : null,
    d.width,
    d.height,
    d.depth,
    d.color,
    d.pins,
    d.id.startsWith("power-") || d.id === "resistor-power",
    d.id.startsWith("electrolytic"),
    d.id.endsWith("smd") || d.id === "shunt",
    d.id.startsWith("esp32-devkit"),
    d.kind === "connector" ? d.id : null,
    d.kind.startsWith("switch") ? c.values : null,
  ]);
}
type Template = { model: THREE.Group; users: number; bounds: THREE.Box3 };
const placeholder: typeof label = () =>
  new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
const createDefault: typeof partModel = (d, c) => partModel(d, c, placeholder);

/** Geometry/material ownership belongs to templates, GPU slots to instance batches. */
export class PartGraph {
  readonly parts = new Map<string, THREE.Group>();
  readonly definitions = new Map<string, ComponentDefinition>();
  readonly instances = new Map<string, ComponentInstance>();
  builds = 0;
  pending = 0;
  private signatures = new Map<string, string>();
  private keys = new Map<string, string>();
  private templates = new Map<string, Template>();
  private gpu: InstancedParts;
  private atlas: LabelAtlas | null;
  private labelsVisible = true;
  private labelsDirty = false;
  private silkscreen?: Record<string, Point>;
  private labels = new Map<string, PartLabel[]>();
  private project: ProjectSnapshot | null = null;
  private queue: ComponentInstance[] = [];
  private alive = true;
  private lastMatrices = new Map<string, THREE.Matrix4>();
  private create: typeof partModel;
  constructor(root: THREE.Group, create: typeof partModel = createDefault) {
    this.create = create;
    this.gpu = new InstancedParts(root);
    this.atlas = typeof document !== "undefined" ? new LabelAtlas(root) : null;
    if (typeof document !== "undefined")
      void document.fonts?.ready.then(() => {
        if (this.alive) {
          this.atlas?.dispose();
          this.atlas = new LabelAtlas(root);
          this.atlas.update(this.labelsVisible);
          this.refreshLabels();
        }
      });
  }
  sync(
    project: ProjectSnapshot,
    budgetMs = Infinity,
    silkscreen?: Record<string, Point>,
  ) {
    this.project = project;
    if (this.silkscreen !== silkscreen) {
      this.silkscreen = silkscreen;
      this.labelsDirty = true;
    }
    this.definitions.clear();
    this.instances.clear();
    project.definitions.forEach((d) => this.definitions.set(d.id, d));
    project.components.forEach((c) => this.instances.set(c.id, c));
    let changed = false;
    for (const id of this.parts.keys())
      if (!this.instances.has(id)) {
        this.remove(id);
        changed = true;
      }
    this.queue = [...project.components];
    this.pending = this.queue.length;
    return this.continueBuild(budgetMs) || changed;
  }
  continueBuild(budgetMs = 4) {
    if (!this.project) return false;
    let changed = false;
    const start = performance.now();
    while (this.queue.length && performance.now() - start < budgetMs) {
      const c = this.queue.shift()!;
      const d = this.definitions.get(c.definitionId);
      if (!d) continue;
      const signature = modelSignature(d, c);
      let part = this.parts.get(c.id);
      if (!part || this.signatures.get(c.id) !== signature) {
        const key = geometryKey(d, c);
        const held = this.templates.get(key);
        if (held) held.users++;
        this.remove(c.id);
        let template = this.templates.get(key);
        if (!template) {
          const model = this.create(d, { ...c, reference: "__REFERENCE__" });
          template = {
            model,
            users: 0,
            bounds: new THREE.Box3().setFromObject(model),
          };
          this.templates.set(key, template);
        }
        if (!held) template.users++;
        part = new THREE.Group();
        const surfaces = new Set(
          template.model.userData.surfaces as THREE.Material[],
        );
        part.userData = {
          localBounds: template.bounds,
          pickBounds: template.bounds.clone(),
          componentId: c.id,
          surfaces: [...surfaces],
          filaments: [],
          sourceMeshes: template.model.userData.sourceMeshes,
          batchedMeshes: template.model.userData.batchedMeshes,
        };
        const labels: PartLabel[] = [];
        for (const child of template.model.children) {
          child.updateMatrix();
          if (child.userData.genLabel) {
            const spec = child.userData.genLabel;
            labels.push({
              priority: spec.text === "__REFERENCE__" ? 0 : 1,
              text:
                spec.text === "__REFERENCE__"
                  ? c.reference
                  : /Ω/.test(spec.text)
                    ? `${Math.round(c.values.resistance ?? 12)} Ω / ${c.values.ratedPower ?? 25} W`
                    : spec.text,
              width: spec.width,
              color: spec.color,
              matrix: child.matrix.clone(),
              owner: part,
            });
            continue;
          }
          if (child instanceof THREE.Mesh) {
            const proxy = new THREE.Mesh(child.geometry, child.material);
            proxy.castShadow = child.castShadow;
            proxy.receiveShadow = child.receiveShadow;
            proxy.position.copy(child.position);
            proxy.quaternion.copy(child.quaternion);
            proxy.scale.copy(child.scale);
            proxy.userData = { ...child.userData };
            part.add(proxy);
            if (proxy.userData.filament) part.userData.filaments.push(proxy);
          } else part.add(child.clone());
        }
        part.visible = !this.isolated || this.isolated.has(c.id);
        this.parts.set(c.id, part);
        this.labels.set(c.id, labels);
        this.labelsDirty = true;
        this.keys.set(c.id, key);
        this.signatures.set(c.id, signature);
        this.gpu.add(part);
        this.builds++;
        changed = true;
      }
      const x = c.position.x - this.project.board.width / 2,
        z = c.position.y - this.project.board.height / 2,
        rotation = (-c.rotation * Math.PI) / 180;
      if (
        part.position.x !== x ||
        part.position.z !== z ||
        part.rotation.y !== rotation
      ) {
        part.position.set(x, 0, z);
        if (part.rotation.y !== rotation && this.silkscreen)
          this.labelsDirty = true;
        part.rotation.y = rotation;
        changed = true;
      }
    }
    this.pending = this.queue.length;
    if (changed) this.flushTransforms();
    if (this.labelsDirty) this.refreshLabels();
    return changed;
  }
  private remove(id: string) {
    if (!this.parts.has(id)) return;
    this.gpu.remove(id);
    this.parts.delete(id);
    this.labels.delete(id);
    this.labelsDirty = true;
    this.signatures.delete(id);
    this.lastMatrices.delete(id);
    const key = this.keys.get(id),
      template = key ? this.templates.get(key) : undefined;
    this.keys.delete(id);
    if (template && --template.users === 0) {
      disposeTree(template.model);
      this.templates.delete(key!);
    }
  }
  private isolated: Set<string> | null = null;
  isolate(ids: string[] | null) {
    if ((!ids && !this.isolated) || (ids && this.isolated?.size === ids.length && ids.every(id=>this.isolated!.has(id)))) return;
    this.isolated = ids && new Set(ids);
    for (const [id, part] of this.parts) {
      part.visible = !this.isolated || this.isolated.has(id);
      this.gpu.update(id);
    }
    this.refreshLabels();
  }
  private refreshLabels() {
    this.labelsDirty = false;
    if (!this.atlas) return;
    const labels: PartLabel[] = [];
    for (const [id, items] of this.labels) {
      if (this.isolated && !this.isolated.has(id)) continue;
      for (const item of items) {
        if (item.priority !== 0 || !this.silkscreen) {
          if (item.priority === 0 || this.parts.size <= 200) labels.push(item);
          continue;
        }
        // KiCad references are horizontal in board coordinates. The position
        // is stored locally so an ongoing gesture still carries the marking.
        const mark = this.silkscreen[id];
        if (!mark) continue;
        const matrix = new THREE.Matrix4()
          .makeRotationY(-item.owner.rotation.y)
          .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
          .setPosition(mark.x, 0.12, mark.y);
        labels.push({ ...item, width: 10.5, matrix });
      }
    }
    this.atlas.set(labels);
  }
  flushTransforms(ids: Iterable<string> = this.parts.keys()) {
    for (const id of ids) {
      const part = this.parts.get(id);
      if (!part) continue;
      part.updateMatrix();
      const old = this.lastMatrices.get(id);
      if (!old || !old.equals(part.matrix)) {
        this.gpu.update(id);
        part.userData.pickBounds
          .copy(part.userData.localBounds)
          .applyMatrix4(part.matrixWorld);
        if (old) old.copy(part.matrix);
        else this.lastMatrices.set(id, part.matrix.clone());
        if (!this.labelsDirty) this.atlas?.updateOwner(part);
      }
    }
  }
  setLabelsVisible(visible: boolean) {
    if (visible === this.labelsVisible) return;
    this.labelsVisible = visible;
    this.atlas?.update(visible);
  }
  appearance(id: string, reading: ComponentReading | undefined) {
    const damaged = reading?.state === "damaged";
    const emission = reading
      ? Math.min(2, Math.abs(reading.current) / 0.02)
      : 0.03;
    this.gpu.appearance(
      id,
      emission,
      reading?.state === "open" || damaged,
      damaged,
      reading?.thermalAvailable ? reading.temperature : undefined,
    );
  }
  metrics() {
    return {
      ...this.gpu.metrics(),
      templates: this.templates.size,
      parts: this.parts.size,
      pending: this.pending,
    };
  }
  dispose() {
    this.alive = false;
    this.atlas?.dispose();
    for (const id of [...this.parts.keys()]) this.remove(id);
    this.gpu.dispose();
  }
  pinPosition(pin: PinRef, project: ProjectSnapshot, preview = false) {
    const c = this.instances.get(pin.componentId),
      d = c && this.definitions.get(c.definitionId),
      position = d?.pins.find((p) => p.id === pin.pinId);
    if (!c || !position) return null;
    const part = preview && this.parts.get(pin.componentId);
    if (part)
      return new THREE.Vector3(position.x, 0.35, position.y)
        .applyQuaternion(part.quaternion)
        .add(part.position);
    const angle = (c.rotation * Math.PI) / 180;
    return new THREE.Vector3(
      c.position.x +
        position.x * Math.cos(angle) -
        position.y * Math.sin(angle) -
        project.board.width / 2,
      0.35,
      c.position.y +
        position.x * Math.sin(angle) +
        position.y * Math.cos(angle) -
        project.board.height / 2,
    );
  }
}
