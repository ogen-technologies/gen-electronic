import type { RecordedPoses } from "./model";
import * as T from "three";
import type {
  ProjectSnapshot,
  BoardDesign,
  SessionView,
  Terminal,
} from "../../../../../packages/contracts";
import { meshPart } from "./mesh";
import { assembly, design, pathPoints, pinPoint, transform } from "./model";
import { partModel, disposeTree } from "../viewport/models";
import { boardMesh, copperMesh, pcbDrills } from "../viewport/pcb-mesh";
import { useWorkbench } from "../../core/store";
const material = (color: string) =>
  new T.MeshStandardMaterial({ color, roughness: 0.7 });
function pcb(d: BoardDesign, marks?: SessionView["silkscreens"][string]) {
  const root = new T.Group(),
    { width: w, height: h } = d.board;
  const drills = pcbDrills(d);
  root.add(boardMesh(d, drills), copperMesh(d, drills));
  const defs = new Map(d.definitions.map((v) => [v.id, v]));
  for (const c of d.components) {
    const def = defs.get(c.definitionId)!;
    const part = partModel(
      def,
      c,
      undefined,
      marks ? (marks[c.id] ?? null) : undefined,
    );
    part.rotation.order = "ZXY";
    part.rotation.x = Math.PI / 2;
    part.rotation.z = -T.MathUtils.degToRad(c.rotation);
    part.position.set(c.position.x - w / 2, h / 2 - c.position.y, 0);
    part.userData = { component: c.id };
    root.add(part);
  }
  return root;
}
export class AssemblyLayer {
  root = new T.Group();
  private templates = new Map<string, { signature: string; mesh: T.Group }>();
  private owned: T.Object3D[] = [];
  private revision = 0;
  private project: ProjectSnapshot | null = null;
  private topology = "";
  private hidden: string[] = [];
  private selection: string[] = [];
  private outlines = new Map<string, T.Box3Helper>();
  private temperatures: Record<string, number> | null = null;
  private heat = new Map<number, T.MeshStandardMaterial>();
  private original = new WeakMap<T.Mesh, T.Material | T.Material[]>();
  constructor(private invalidate: () => void) {
    this.root.rotation.x = -Math.PI / 2;
  }
  clear() {
    for (const helper of this.outlines.values()) {
      helper.removeFromParent();
      helper.dispose();
    }
    this.outlines.clear();
    this.project = null;
    this.topology = "";
    this.revision++;
    if (this.temperatures) this.temperature(null);
    this.root.clear();
    for (const o of this.owned) disposeTree(o);
    this.owned = [];
  }
  dispose() {
    this.clear();
    for (const m of this.heat.values()) m.dispose();
    for (const v of this.templates.values()) disposeTree(v.mesh);
    this.templates.clear();
  }
  visibleBounds() {
    const bounds = new T.Box3();
    for (const node of this.root.children)
      if (node.visible) bounds.expandByObject(node);
    return bounds;
  }
  sync(
    p: ProjectSnapshot,
    selection: string[],
    hidden: string[],
    silkscreens?: SessionView["silkscreens"],
  ) {
    if (hidden !== this.hidden) {
      this.hidden = hidden;
      for (const node of this.root.children)
        node.visible = !hidden.includes(node.userData.entity);
      this.invalidate();
    }
    if (this.project === p) {
      this.highlight(selection);
      return;
    }
    const a = assembly(p),
      signatures = new Map<string, string>();
    for (const m of a.mounts) {
      if (signatures.has(m.designId)) continue;
      const d = design(p, a, m.designId);
      signatures.set(
        m.designId,
        JSON.stringify([
          d.board,
          d.components,
          d.definitions,
          d.traces,
          d.vias,
        ]),
      );
    }
    const topology = JSON.stringify([
      [...signatures],
      a.mounts.map((m) => [m.id, m.designId]),
      a.parts.map((part) => [part.id, part.features, part.stepSource]),
      a.wires.map((w) => [w.id, w.sectionMm2, w.via.length]),
    ]);
    if (topology === this.topology) {
      this.project = p;
      this.display(p, {});
      this.highlight(selection);
      return;
    }
    this.clear();
    this.project = p;
    this.topology = topology;
    const generation = this.revision;
    const add = (node: T.Object3D, id: string) => {
      node.userData.entity = id;
      node.visible = !this.hidden.includes(id);
      this.root.add(node);
    };
    for (const m of a.mounts) {
      const d = design(p, a, m.designId),
        signature = signatures.get(m.designId)!;
      let template = this.templates.get(d.id);
      if (!template || signature !== template.signature) {
        if (template) disposeTree(template.mesh);
        template = { signature, mesh: pcb(d, silkscreens?.[d.id]) };
        this.templates.set(d.id, template);
      }
      const node = template.mesh.clone();
      node.applyMatrix4(transform(a, m));
      add(node, m.id);
    }
    for (const [id, v] of this.templates)
      if (!signatures.has(id)) {
        disposeTree(v.mesh);
        this.templates.delete(id);
      }
    for (const part of a.parts) {
      const group = new T.Group();
      group.applyMatrix4(transform(a, part));
      add(group, part.id);
      void meshPart(part.features, part.stepSource)
        .then((values) => {
          if (generation !== this.revision) return;
          const geom = new T.BufferGeometry();
          geom.setAttribute("position", new T.BufferAttribute(values, 3));
          geom.computeVertexNormals();
          const obj = new T.Mesh(geom, material("#a5b4be"));
          group.add(obj);
          if (this.temperatures) this.temperature(this.temperatures, true);
          this.owned.push(obj);
          if (this.selection.includes(part.id))
            this.highlight(this.selection, true);
          this.invalidate();
        })
        .catch((e) => {
          if (generation === this.revision)
            useWorkbench.setState({ error: String(e) });
        });
    }
    for (const w of a.wires) {
      const points = pathPoints(p, a, w),
        node = new T.Group(),
        color = "#eeae57";
      const mat = material(color);
      for (let i = 1; i < points.length; i++) {
        const start = points[i - 1]!,
          end = points[i]!,
          delta = end.clone().sub(start),
          length = delta.length();
        const line = new T.Mesh(
          new T.CylinderGeometry(
            Math.max(0.45, Math.sqrt(w.sectionMm2 / Math.PI)),
            Math.max(0.45, Math.sqrt(w.sectionMm2 / Math.PI)),
            1,
            8,
          ),
          mat,
        );
        line.scale.y = length;
        line.position.copy(start).lerp(end, 0.5);
        line.quaternion.setFromUnitVectors(
          new T.Vector3(0, 1, 0),
          delta.normalize(),
        );
        node.add(line);
      }
      add(node, w.id);
      this.owned.push(node);
    }
    this.root.updateMatrixWorld(true);
    this.highlight(selection, true);
    this.invalidate();
  }
  private highlight(ids: string[], force = false) {
    if (!force && this.selection === ids) return;
    this.selection = ids;
    for (const [id, helper] of this.outlines) {
      if (ids.includes(id)) continue;
      helper.removeFromParent();
      helper.dispose();
      this.outlines.delete(id);
    }
    for (const id of ids) {
      if (this.outlines.has(id) && !force) continue;
      const [entity, component] = id.split("/");
      const root = this.root.children.find(
        (node) => node.userData.entity === entity,
      );
      const target = component
        ? root?.children.find((node) => node.userData.component === component)
        : root;
      if (!target) continue;
      const helper =
        this.outlines.get(id) ??
        new T.Box3Helper(new T.Box3(), new T.Color("#71c9ff"));
      this.outlines.set(id, helper);
      helper.userData.selectionOutline = true;
      helper.raycast = () => {};
      target.updateWorldMatrix(true, true);
      const inverse = target.matrixWorld.clone().invert();
      helper.box.makeEmpty();
      target.traverse((node) => {
        if (!(node instanceof T.Mesh)) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        if (node.geometry.boundingBox)
          helper.box.union(
            node.geometry.boundingBox
              .clone()
              .applyMatrix4(inverse.clone().multiply(node.matrixWorld)),
          );
      });
      if (!helper.box.isEmpty()) target.add(helper);
    }
    this.invalidate();
  }
  selectionBounds() {
    const bounds = new T.Box3();
    for (const helper of this.outlines.values()) {
      const target = helper.parent;
      if (target && target.visible) {
        target.updateWorldMatrix(true, false);
        bounds.union(helper.box.clone().applyMatrix4(target.matrixWorld));
      }
    }
    return bounds;
  }
  temperature(values: Record<string, number> | null, force = false) {
    if (values === this.temperatures && !force) return;
    this.temperatures = values;
    for (const mount of this.root.children) {
      for (const part of mount.children) {
        const temp =
          values?.[mount.userData.entity + "/" + part.userData.component];
        const bucket =
          temp === undefined
            ? -1
            : Math.round(T.MathUtils.clamp((temp - 20) / 130, 0, 1) * 64);
        let coating = this.heat.get(bucket);
        if (values && !coating) {
          const stops = ["#193ca1", "#009bd5", "#ffda38", "#ff2009"],
            u = (bucket / 64) * 3,
            lo = Math.min(2, Math.floor(Math.max(0, u)));
          const color =
            bucket < 0
              ? new T.Color("#393e4a")
              : new T.Color(stops[lo]).lerp(new T.Color(stops[lo + 1]), u - lo);
          coating = new T.MeshStandardMaterial({ color, roughness: 0.9 });
          this.heat.set(bucket, coating);
        }
        part.traverse((o) => {
          if (!(o instanceof T.Mesh)) return;
          if (o.userData.genLabel) {
            o.visible = !values;
            return;
          }
          if (!this.original.has(o)) this.original.set(o, o.material);
          o.material = values && coating ? coating : this.original.get(o)!;
        });
      }
    }
    this.invalidate();
  }
  display(
    p: ProjectSnapshot,
    positions: Record<string, number>,
    poses?: RecordedPoses,
  ) {
    const a = assembly(p);
    for (const obj of this.root.children) {
      const id = obj.userData.entity,
        entity =
          a.mounts.find((v) => v.id === id) ?? a.parts.find((v) => v.id === id);
      if (entity) {
        transform(a, entity, positions, poses).decompose(
          obj.position,
          obj.quaternion,
          obj.scale,
        );
        continue;
      }
      const wire = a.wires.find((v) => v.id === id);
      if (wire) {
        const points = pathPoints(p, a, wire, positions, poses);
        obj.children
          .filter((o) => !o.userData.selectionOutline)
          .forEach((line, i) => {
            const l = points[i]!,
              r = points[i + 1]!,
              delta = r.clone().sub(l);
            line.scale.y = delta.length();
            line.position.copy(l).lerp(r, 0.5);
            line.quaternion.setFromUnitVectors(
              new T.Vector3(0, 1, 0),
              delta.normalize(),
            );
          });
      }
    }
    this.root.updateMatrixWorld(true);
    this.invalidate();
  }
  isolate(ids: string[] | null) {
    const roots = ids && new Set(ids.map((id) => id.split("/")[0]));
    for (const node of this.root.children) {
      const entity = node.userData.entity;
      node.visible =
        !this.hidden.includes(entity) && (!roots || roots.has(entity));
      for (const item of node.children)
        if (item.userData.component)
          item.visible =
            !ids ||
            ids.includes(entity) ||
            ids.includes(entity + "/" + item.userData.component);
    }
  }
  private hit(ray: T.Raycaster) {
    return ray
      .intersectObjects(
        this.root.children.filter((n) => n.visible),
        true,
      )
      .find((h) => {
        if (!(h.object instanceof T.Mesh) || h.object.userData.genLabel)
          return false;
        let node: T.Object3D | null = h.object;
        while (node && node !== this.root) {
          if (!node.visible) return false;
          node = node.parent;
        }
        return true;
      });
  }
  hitDistance(ray: T.Raycaster) {
    return this.hit(ray)?.distance ?? Infinity;
  }
  pick(ray: T.Raycaster, includeComponents = false) {
    let node = this.hit(ray)?.object;
    let component: string | undefined;
    while (node && !node.userData.entity) {
      if (node.userData.component) component = node.userData.component;
      node = node.parent ?? undefined;
    }
    const entity: string | undefined = node?.userData.entity;
    return includeComponents && entity && component
      ? entity + "/" + component
      : entity;
  }
  terminal(p: ProjectSnapshot, ray: T.Raycaster): Terminal | null {
    const a = assembly(p),
      id = this.pick(ray),
      m = a.mounts.find((v) => v.id === id);
    if (!m) return null;
    const d = design(p, a, m.designId),
      matrix = this.root.matrixWorld.clone().multiply(transform(a, m));
    let distance = Infinity,
      chosen: Terminal | null = null;
    for (const c of d.components) {
      for (const pin of d.definitions.find((v) => v.id === c.definitionId)!
        .pins) {
        const t = { instanceId: m.id, componentId: c.id, pinId: pin.id },
          gap = ray.ray.distanceToPoint(pinPoint(d, t).applyMatrix4(matrix));
        if (gap < distance && gap < 3) {
          distance = gap;
          chosen = t;
        }
      }
    }
    return chosen;
  }
}
