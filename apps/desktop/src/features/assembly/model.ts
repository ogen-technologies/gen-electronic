import * as T from "three";
import type {
  Vector3,
  Board,
  AssemblyPart,
  BoardDesign,
  BoardMount,
  Conductor,
  MachineAssembly,
  ProjectSnapshot,
  SketchFeature,
  Terminal,
} from "../../../../../packages/contracts";
import { assembly, origin } from "./document.ts";
export { assembly, origin };
export const uid = () => crypto.randomUUID();
export function mount(designId: string, name: string, x = 0): BoardMount {
  return {
    id: uid(),
    designId,
    name,
    parentId: null,
    program: null,
    position: { x, y: 0, z: 0 },
    rotation: origin(),
  };
}
export function design(
  p: ProjectSnapshot,
  a: MachineAssembly,
  id: string,
): BoardDesign {
  if (id !== a.active) return a.designs.find((d) => d.id === id)!;
  const {
    board,
    components,
    nets,
    traces,
    vias,
    thermalLinks,
    schematic,
    firmware,
    simulationSettings,
    simulationRecipe,
    world,
    definitions,
  } = p;
  return {
    id,
    name: a.activeName,
    board,
    components,
    nets,
    traces,
    vias,
    thermalLinks,
    schematic,
    firmware,
    simulationSettings,
    simulationRecipe,
    world,
    definitions,
  };
}
export function assemblyTree(
  a: MachineAssembly,
  parent: string | null = null,
): { item: BoardMount | AssemblyPart; depth: number }[] {
  const rows: { item: BoardMount | AssemblyPart; depth: number }[] = [];
  const children = new Map<string | null, (AssemblyPart | BoardMount)[]>();
  for (const item of [...a.parts, ...a.mounts]) {
    const siblings = children.get(item.parentId) ?? [];
    siblings.push(item);
    children.set(item.parentId, siblings);
  }
  function visit(id: string | null, depth: number) {
    for (const item of children.get(id) ?? []) {
      rows.push({ item, depth });
      visit(item.id, depth + 1);
    }
  }
  visit(parent, 0);
  return rows;
}
export function rectangle(
  width: number,
  height: number,
  depth: number,
): SketchFeature {
  return {
    operation: "add",
    base: 0,
    depth,
    radius: 0,
    center: { x: 0, y: 0 },
    profile: [
      { x: -width / 2, y: -height / 2 },
      { x: width / 2, y: -height / 2 },
      { x: width / 2, y: height / 2 },
      { x: -width / 2, y: height / 2 },
    ],
  };
}

function containsXY(f: SketchFeature, p: Vector3): boolean {
  if (f.radius > 0)
    return Math.hypot(p.x - f.center.x, p.y - f.center.y) <= f.radius;
  let inside = false;
  for (let i = 0; i < f.profile.length; i++) {
    const a = f.profile[i]!,
      b = f.profile[(i + 1) % f.profile.length]!;
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)
    )
      inside = !inside;
  }
  return inside;
}

// Same local mounting plane and PCB extrusion as the Rust document model.
export function mountingFace(
  part: AssemblyPart,
  p: Vector3,
): number | undefined {
  const [base, ...cuts] = part.features;
  if (part.stepSource || !base || base.operation !== "add") return;
  const top = base.base + base.depth;
  if (
    p.z < top ||
    !containsXY(base, p) ||
    cuts.some(
      (f) =>
        f.operation !== "cut" ||
        (f.base < top && f.base + f.depth >= top && containsXY(f, p)),
    )
  )
    return;
  return top;
}

export function depthBelowOrigin(board: Board, rotation: Vector3): number {
  const x = T.MathUtils.degToRad(rotation.x),
    y = T.MathUtils.degToRad(rotation.y);
  return (
    (board.width / 2) * Math.abs(Math.sin(y)) +
    (board.height / 2) * Math.abs(Math.cos(y) * Math.sin(x)) +
    board.thickness * Math.max(0, Math.cos(x) * Math.cos(y))
  );
}

export function pose(
  item: AssemblyPart | BoardMount,
  positions?: Record<string, number>,
) {
  const { position: p, rotation: r } = item,
    rad = T.MathUtils.degToRad;
  const result = new T.Matrix4().compose(
    new T.Vector3(p.x, p.y, p.z),
    new T.Quaternion().setFromEuler(
      new T.Euler(rad(r.x), rad(r.y), rad(r.z), "ZYX"),
    ),
    new T.Vector3(1, 1, 1),
  );
  const joint = "joint" in item ? item.joint : null,
    value = positions?.[item.id] ?? 0;
  if (joint && value) {
    const v = new T.Vector3(joint.axis.x, joint.axis.y, joint.axis.z);
    result.multiply(
      joint.kind === "pivot"
        ? new T.Matrix4().makeRotationAxis(v, rad(value))
        : new T.Matrix4().makeTranslation(v.multiplyScalar(value)),
    );
  }
  return result;
}
export type RecordedPoses = Record<string, { position: Vector3; rotation: Vector3 }>;
export function transform(a:MachineAssembly,item:AssemblyPart|BoardMount,positions?:Record<string,number>, poses?:RecordedPoses): T.Matrix4 {
  const measured=poses?.[item.id];
  if(measured)return new T.Matrix4().compose(
    new T.Vector3(measured.position.x,measured.position.y,measured.position.z),
    new T.Quaternion().setFromEuler(new T.Euler(...[measured.rotation.x,measured.rotation.y,measured.rotation.z].map(T.MathUtils.degToRad) as [number,number,number],"ZYX")), new T.Vector3(1,1,1));
  const local=pose(item,positions);
  const parent=item.parentId&&a.parts.find(p=>p.id===item.parentId);
  return parent?local.premultiply(transform(a,parent,positions,poses)):local;
}
export function itemBounds(
  p: ProjectSnapshot,
  a: MachineAssembly,
  item: AssemblyPart | BoardMount,
) {
  if ("designId" in item) {
    const d = design(p, a, item.designId);
    return new T.Box3(
      new T.Vector3(
        -d.board.width / 2,
        -d.board.height / 2,
        -d.board.thickness,
      ),
      new T.Vector3(
        d.board.width / 2,
        d.board.height / 2,
        Math.max(0, ...d.definitions.map((v) => v.height)),
      ),
    );
  }
  const box = new T.Box3();
  for (const f of item.features) {
    if (f.operation !== "add") continue;
    const points = f.radius
      ? [
          { x: f.center.x - f.radius, y: f.center.y - f.radius },
          { x: f.center.x + f.radius, y: f.center.y + f.radius },
        ]
      : f.profile;
    for (const pt of points) {
      box.expandByPoint(new T.Vector3(pt.x, pt.y, f.base));
      box.expandByPoint(new T.Vector3(pt.x, pt.y, f.base + f.depth));
    }
  }
  return box;
}
/** Leave 12 mm of clearance in the candidate support's coordinates. */
export function freePlacementX(
  p: ProjectSnapshot,
  a: MachineAssembly,
  candidate: AssemblyPart | BoardMount, candidateLeft?:number,
) {
  const parent = a.parts.find((v) => v.id === candidate.parentId);
  const basis = parent ? transform(a, parent).invert() : new T.Matrix4();
  let right = -Infinity;
  for (const item of [...a.mounts, ...a.parts]) {
    const box = itemBounds(p, a, item).applyMatrix4(
      basis.clone().multiply(transform(a, item)),
    );
    right = Math.max(right, box.max.x);
  }
  const local = itemBounds(p, a, candidate).applyMatrix4(
    pose({ ...candidate, position: origin() }),
  );
  const left=candidateLeft ?? (local.isEmpty()?0:local.min.x);
  return Number.isFinite(right) ? Math.ceil(right+12-left) : 0;
}
/** Store one editable design and its first physical instance in the same transaction. */
export function placeNewDesign(project: ProjectSnapshot, a: MachineAssembly, board: BoardDesign) {
  a.designs.push(board);
  const item = mount(board.id, board.name);
  item.position.x = freePlacementX(project, a, item);
  a.mounts.push(item);
  return item;
}
export function pinPoint(d: BoardDesign, t: Terminal) {
  const c = d.components.find((c) => c.id === t.componentId)!,
    def = d.definitions.find((d) => d.id === c.definitionId)!,
    pin = def.pins.find((p) => p.id === t.pinId)!;
  const r = (c.rotation * Math.PI) / 180,
    x = pin.x * Math.cos(r) - pin.y * Math.sin(r),
    y = pin.x * Math.sin(r) + pin.y * Math.cos(r);
  return new T.Vector3(
    c.position.x + x - d.board.width / 2,
    d.board.height / 2 - c.position.y - y,
    0.8,
  );
}
export function terminalPoint(
  p: ProjectSnapshot,
  a: MachineAssembly,
  t: Terminal,
  positions?: Record<string, number>, poses?:RecordedPoses,
) {
  const m = a.mounts.find((m) => m.id === t.instanceId)!;
  return pinPoint(design(p, a, m.designId), t).applyMatrix4(
    transform(a, m, positions, poses),
  );
}
export function pathPoints(
  p: ProjectSnapshot,
  a: MachineAssembly,
  w: Conductor,
  positions?: Record<string, number>, poses?:RecordedPoses,
) {
  return [
    terminalPoint(p, a, w.from, positions, poses),
    ...w.via.map((v) => new T.Vector3(v.x, v.y, v.z)),
    terminalPoint(p, a, w.to, positions, poses),
  ];
}
export function pathLength(points: T.Vector3[]) {
  return points.slice(1).reduce((v, p, i) => v + p.distanceTo(points[i]!), 0);
}
