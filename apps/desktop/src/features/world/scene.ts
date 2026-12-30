import * as T from "three";
import { orientation } from "./pose";
import { primitiveGeometry } from "./solids";
import { physicalTarget } from "../viewport/transform-target";
import type { EntityMove } from "../../core/movement";
import type {
  ProjectSnapshot,
  WorldScene,
  WorldFrame,
} from "../../../../../packages/contracts";
import { drawScreen } from "./screen";

type Callbacks = {
  inspect: (id: string, device: boolean) => void;
  clear: (openBoard: boolean) => void;
};
export class PhysicalLayer {
  readonly root = new T.Group();
  readonly basis = new T.Matrix4();
  private neutral = new T.MeshStandardMaterial({
    color: "#56616e",
    roughness: 1,
  });
  private originals = new WeakMap<T.Mesh, T.Mesh["material"]>();
  private thermal = false;
  setThermal(enabled: boolean, force = false) {
    if (this.thermal === enabled && !force) return;
    this.thermal = enabled;
    this.neutral.allowOverride = false;
    this.root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      if (!this.originals.has(o)) this.originals.set(o, o.material);
      o.material = enabled ? this.neutral : this.originals.get(o)!;
    });
  }
  place(matrix: T.Matrix4) {
    this.basis.copy(matrix);
    matrix.decompose(this.root.position, this.root.quaternion, this.root.scale);
    this.root.scale.multiplyScalar(1000);
    this.root.updateMatrixWorld(true);
  }
  bounds(id?: string) {
    const bounds = new T.Box3();
    const object = id && (this.objects.get(id) ?? this.devices.get(id));
    if (object) return bounds.setFromObject(object);
    for (const group of this.objects.values()) bounds.expandByObject(group);
    for (const group of this.devices.values()) bounds.expandByObject(group);
    return bounds;
  }
  callbacks: Callbacks | null = null;
  constructor(private invalidate: () => void) {
    this.root.scale.setScalar(1000);
  }
  private objects = new Map<string, T.Group>();
  private devices = new Map<string, T.Group>();
  private screens = new Map<
    string,
    { canvas: HTMLCanvasElement; texture: T.CanvasTexture; kind: string }
  >();
  private beams: T.Line[] = [];
  private world: WorldScene | null = null;
  private frame: WorldFrame | null = null;

  private modelKey = "";
  target(
    id: string,
    device: boolean,
    live: boolean,
    extrude: boolean,
    name?: string,
  ) {
    if (!this.world) return null;
    const position = live
      ? (this.frame?.objects.find((o) => o.id === id)?.position ??
        this.world.objects.find((o) => o.id === id)?.position)
      : undefined;
    const local = physicalTarget(
      this.world,
      id,
      device,
      position,
      extrude,
      name,
    );
    if (!local) return null;
    const basis = this.basis.clone();
    const rotate = (axes: typeof local.axes) => ({
      x: axes.x.clone().transformDirection(basis),
      y: axes.y.clone().transformDirection(basis),
      z: axes.z.clone().transformDirection(basis),
    });
    return {
      ...local,
      pivot: local.pivot.clone().applyMatrix4(basis),
      axes: rotate(local.axes),
      rotationAxes: local.rotationAxes && rotate(local.rotationAxes),
      resolve(
        delta: Parameters<typeof local.resolve>[0],
        mode: Parameters<typeof local.resolve>[1],
      ) {
        const result = local.resolve(delta, mode);
        return { ...result, pivot: result.pivot.clone().applyMatrix4(basis) };
      },
    };
  }
  isolate(id: string | null) {
    for (const node of this.root.children)
      node.visible =
        id === null ||
        node.userData.objectId === id ||
        node.userData.deviceId === id;
    this.invalidate();
  }
  hitDistance(ray: T.Raycaster) {
    if (!this.root.visible || !this.root.children.length) return Infinity;
    return (
      ray
        .intersectObjects(
          [...this.objects.values(), ...this.devices.values()].filter(
            (node) => node.visible,
          ),
          true,
        )
        .find((h) => h.object instanceof T.Mesh)?.distance ?? Infinity
    );
  }
  inspect(ray: T.Raycaster, covered: (distance: number) => boolean) {
    if (!this.root.visible) return false;
    const hit = ray
      .intersectObjects(
        [...this.objects.values(), ...this.devices.values()].filter(
          (n) => n.visible,
        ),
        true,
      )
      .find((h) => h.object instanceof T.Mesh);
    if (!hit || covered(hit.distance)) return false;
    let target: T.Object3D | null = hit.object;
    while (target && !target.userData.objectId && !target.userData.deviceId)
      target = target.parent;
    if (!target || !this.callbacks) return false;
    this.callbacks.inspect(
      target.userData.objectId ?? target.userData.deviceId,
      !!target.userData.deviceId,
    );
    return true;
  }
  preview(move: Extract<EntityMove, { space: "world" | "device" }>) {
    for (const [id, position] of Object.entries(move.positions)) {
      const node = (move.space === "world" ? this.objects : this.devices).get(
        id,
      );
      if (!node) continue;
      node.position.copy(position);
      if (move.space === "world" && move.rotations?.[id])
        node.rotation.copy(orientation(move.rotations[id]!));
      if (move.space === "device") {
        if (move.yaw?.[id] !== undefined)
          node.rotation.y = -T.MathUtils.degToRad(move.yaw[id]!);
        if (move.pitch?.[id] !== undefined)
          node.rotation.z = T.MathUtils.degToRad(move.pitch[id]!);
      }
      if (move.space === "world" && move.heights?.[id] !== undefined) {
        const model = this.world?.objects.find((o) => o.id === id);
        if (model) node.scale.y = move.heights[id]! / model.size.y;
      }
    }
    this.updateBeams();
  }
  restore() {
    this.update(this.frame);
  }
  private release(root: T.Object3D) {
    root.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Line) {
        o.geometry.dispose();
        for (const material of Array.isArray(o.material)
          ? o.material
          : [o.material]) {
          if ("map" in material && material.map instanceof T.Texture)
            material.map.dispose();
          material.dispose();
        }
      }
    });
  }
  highlight(id: string) {
    for (const [key, group] of this.objects) {
      const edge = group.getObjectByName("outline") as
        | T.LineSegments<T.EdgesGeometry, T.LineBasicMaterial>
        | undefined;
      if (edge)
        edge.material.color.set(key === id ? "#64caff" : edge.userData.color);
    }
    this.invalidate();
  }
  setProject(
    project: Pick<ProjectSnapshot, "id" | "components" | "definitions">,
    world: WorldScene,
  ) {
    const key = JSON.stringify([
      project.id,
      world.objects.map((o) => [o.id, o.kind, o.size]),
      Object.keys(world.placements).map((id) => {
        const component = project.components.find((c) => c.id === id);
        const definition = project.definitions.find(
          (d) => d.id === component?.definitionId,
        );
        return [id, definition?.kind, definition?.color];
      }),
    ]);
    if (this.modelKey === key) {
      this.world = world;
      this.update(this.frame);
      return;
    }
    const thermal = this.thermal;
    this.modelKey = key;
    this.setThermal(false, true);
    this.release(this.root);
    this.root.clear();
    this.objects.clear();
    this.devices.clear();
    this.screens.clear();
    this.beams = [];
    this.world = world;
    for (const o of world.objects) {
      const group = new T.Group();
      group.userData.objectId = o.id;
      const color =
        o.kind === "soil"
          ? "#77543b"
          : o.kind === "tank"
            ? "#80aabd"
            : o.kind === "person"
              ? "#ecbb7e"
              : o.kind === "roof"
                ? "#7d9899"
                : "#d2a463";
      const material = new T.MeshStandardMaterial({
        color,
        roughness: 0.65,
        transparent: o.kind === "tank",
        opacity: o.kind === "tank" ? 0.28 : 1,
        depthWrite: o.kind !== "tank",
      });
      let geometry: T.BufferGeometry;
      if (o.kind === "person")
        geometry = new T.CapsuleGeometry(
          o.size.x / 2,
          Math.max(0.001, o.size.y - o.size.x),
          4,
          12,
        );
      else if (o.kind === "tank")
        geometry = new T.CylinderGeometry(
          o.size.x / 2,
          o.size.x / 2,
          o.size.y,
          24,
        );
      else geometry = primitiveGeometry(o.kind, o.size);
      const body = new T.Mesh(geometry, material);
      group.add(body);
      const edges = new T.LineSegments(
        new T.EdgesGeometry(geometry),
        new T.LineBasicMaterial({
          color: o.kind === "block" ? "#ffe1a3" : color,
        }),
      );
      edges.name = "outline";
      edges.userData.color = edges.material.color.getHex();
      group.add(edges);
      if (o.kind === "tank" || o.kind === "soil") {
        const fill = new T.Mesh(
          o.kind === "tank"
            ? new T.CylinderGeometry(o.size.x * 0.47, o.size.x * 0.47, 1, 24)
            : new T.BoxGeometry(o.size.x * 0.98, 1, o.size.z * 0.98),
          new T.MeshStandardMaterial({
            color: o.kind === "tank" ? "#3baad1" : "#31664a",
            transparent: true,
            opacity: 0.75,
          }),
        );
        fill.name = "fill";
        group.add(fill);
      }
      group.position.set(o.position.x, o.position.y, o.position.z);
      group.rotation.copy(orientation(o));
      this.root.add(group);
      this.objects.set(o.id, group);
    }
    for (const [id, a] of Object.entries(world.placements)) {
      const c = project.components.find((c) => c.id === id),
        d = project.definitions.find((d) => d.id === c?.definitionId);
      if (!d) continue;
      const group = new T.Group();
      const color =
        d.kind === "laser"
          ? "#c94351"
          : d.kind === "solar_panel"
            ? "#284f91"
            : d.color;
      const mat = new T.MeshStandardMaterial({ color, roughness: 0.45 });
      const box = new T.Mesh(
        new T.BoxGeometry(
          d.kind === "solar_panel" ? 0.55 : 0.22,
          d.kind === "solar_panel" ? 0.04 : 0.14,
          d.kind === "solar_panel" ? 0.75 : 0.18,
        ),
        mat,
      );
      group.add(box);
      if (d.kind === "linear_actuator") {
        box.scale.set(1.8, 0.6, 0.6);
        const piston = new T.Mesh(
          new T.CylinderGeometry(0.018, 0.018, 0.3, 12),
          new T.MeshStandardMaterial({
            color: "#cbd9df",
            metalness: 0.7,
            roughness: 0.2,
          }),
        );
        piston.rotation.z = Math.PI / 2;
        piston.position.x = 0.2;
        piston.name = "piston";
        group.add(piston);
      }
      if (
        d.kind.startsWith("lcd_") ||
        ["oled_i2c", "led_matrix", "seven_segment"].includes(d.kind)
      ) {
        const canvas = document.createElement("canvas");
        drawScreen(canvas, undefined, d.kind);
        const texture = new T.CanvasTexture(canvas);
        texture.colorSpace = T.SRGBColorSpace;
        texture.magFilter = T.NearestFilter;
        const face = new T.Mesh(
          new T.PlaneGeometry(0.38, d.kind.startsWith("lcd_") ? 0.15 : 0.22),
          new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide }),
        );
        face.position.z = 0.1;
        group.add(face);
        box.scale.set(2, 1.8, 1);
        this.screens.set(id, { canvas, texture, kind: d.kind });
      }
      group.position.set(a.position.x, a.position.y, a.position.z);
      group.rotation.y = (-a.yaw * Math.PI) / 180;
      group.rotation.z = (a.pitch * Math.PI) / 180;
      this.root.add(group);
      group.userData.deviceId = id;
      this.devices.set(id, group);
      if (d.kind === "laser") {
        const beam = new T.Line(
          new T.BufferGeometry().setFromPoints([
            new T.Vector3(),
            new T.Vector3(5, 0, 0),
          ]),
          new T.LineBasicMaterial({ color: "#ff4056" }),
        );
        beam.userData.emitter = id;
        this.root.add(beam);
        this.beams.push(beam);
      }
    }
    this.update(this.frame);
    this.setThermal(thermal, true);
  }
  update(frame: WorldFrame | null) {
    this.frame = frame;
    if (!this.world) return;
    for (const object of this.world.objects) {
      const group = this.objects.get(object.id);
      if (!group) continue;
      const state = frame?.objects.find((o) => o.id === object.id);
      group.position.copy(state?.position ?? object.position);
      group.scale.setScalar(1);
      group.rotation.copy(orientation(object, state?.rotation));
      const fill = group.getObjectByName("fill");
      if (fill) {
        const height = Math.max(
          0.001,
          (object.size.y *
            (state?.amount ?? object.capacity * object.initial)) /
            object.capacity,
        );
        fill.scale.y = height;
        fill.position.y = -object.size.y / 2 + height / 2;
      }
    }
    for (const [id, screen] of this.screens) {
      drawScreen(screen.canvas, frame?.devices[id], screen.kind);
      screen.texture.needsUpdate = true;
    }
    for (const [id, g] of this.devices) {
      const placement = this.world.placements[id];
      if (placement) {
        g.position.set(
          placement.position.x,
          placement.position.y,
          placement.position.z,
        );
        g.rotation.set(
          0,
          (-placement.yaw * Math.PI) / 180,
          (placement.pitch * Math.PI) / 180,
        );
      }
      const r = frame?.devices[id];
      const piston = g.getObjectByName("piston");
      if (piston) piston.position.x = 0.2 + (r?.metrics.position ?? 0);
    }
    this.updateBeams();
    this.invalidate();
  }
  private updateBeams() {
    if (!this.beams.length) return;
    this.root.updateWorldMatrix(true, true);
    for (const beam of this.beams) {
      const id = beam.userData.emitter as string,
        node = this.devices.get(id);
      if (!node) continue;
      const origin = node.position.clone(),
        dir = new T.Vector3(1, 0, 0).applyQuaternion(node.quaternion);
      const ray = new T.Raycaster(
        origin.clone().multiplyScalar(1000),
        dir,
        0,
        5000,
      );
      const hit = ray.intersectObjects([...this.objects.values()], true)[0];
      const end = origin
        .clone()
        .addScaledVector(dir, Math.min(5, (hit?.distance ?? 5000) / 1000));
      beam.geometry.setFromPoints([origin, end]);
      beam.visible =
        !this.frame || (this.frame.devices[id]?.metrics.powered ?? 0) > 0;
    }
  }
  dispose() {
    this.setThermal(false, true);
    this.neutral.dispose();
    this.root.removeFromParent();
    this.release(this.root);
  }
}
