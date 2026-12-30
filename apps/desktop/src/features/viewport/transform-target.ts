import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import type {
  AssemblyPart,
  ProjectSnapshot,
  Vector3 as Coordinates,
  WorldScene,
} from "../../../../../packages/contracts";
import type { EntityMove } from "../../core/movement";
import {
  assembly,
  depthBelowOrigin,
  design,
  mountingFace,
  pose,
  transform,
} from "../assembly/model.ts";
import { orientation, rotateMembers, topNormal } from "../world/pose.ts";
import { printable } from "../world/solids.ts";
import { featureSize } from "../assembly/part-geometry.ts";

export type Axis = "x" | "y" | "z";
export type TransformMode = "translate" | "rotate" | "extrude";
export type Axes = Record<Axis, Vector3>;
export interface TransformDelta {
  offset: Vector3; // millimetres along the target's axes
  axis: Axis;
  degrees: number;
}
export interface TransformResult {
  pivot: Vector3; // renderer coordinates, in millimetres
  move:
    | EntityMove
    | { space: "part-depth"; part: AssemblyPart; index: number; depth: number };
}
export interface TransformTarget {
  key: string;
  name: string;
  pivot: Vector3;
  axes: Axes;
  rotationAxes?: Axes;
  translate: Axis[];
  rotate: Axis[];
  plane: [Axis, Axis];
  step: number;
  resolve: (delta: TransformDelta, mode: TransformMode) => TransformResult;
}

const axes: Axes = {
  x: new Vector3(1, 0, 0),
  y: new Vector3(0, 1, 0),
  z: new Vector3(0, 0, 1),
};
const boardAxes: Axes = { x: axes.x, y: axes.z, z: new Vector3(0, -1, 0) };
const all: Axis[] = ["x", "y", "z"];
const point = (v: Coordinates) => new Vector3(v.x, v.y, v.z);
const clean = (n: number) => Math.round(n * 1e6) / 1e6;
const coords = (v: Vector3): Coordinates => ({
  x: clean(v.x),
  y: clean(v.y),
  z: clean(v.z),
});
const degrees = (n: number) => ((clean(n) % 360) + 360) % 360;

export function featureDepthTarget(
  p: ProjectSnapshot,
  part: AssemblyPart,
  index: number,
): TransformTarget | null {
  const feature = part.features[index];
  if (!feature) return null;
  const basis = new Matrix4()
    .makeRotationX(-Math.PI / 2)
    .multiply(transform(assembly(p), part));
  const { center } = featureSize(feature);
  function pivot(depth: number) {
    return new Vector3(center.x, center.y, feature!.base + depth).applyMatrix4(
      basis,
    );
  }
  return {
    key: `part-depth/${part.id}/${index}/${p.revision}`,
    name: part.name,
    pivot: pivot(feature.depth),
    axes: {
      x: axes.x.clone().transformDirection(basis),
      y: axes.z.clone().transformDirection(basis),
      z: axes.y.clone().negate().transformDirection(basis),
    },
    translate: ["y"],
    rotate: [],
    plane: ["x", "z"],
    step: 0.5,
    resolve({ offset }) {
      const depth = MathUtils.clamp(
        clean(feature.depth + offset.y),
        0.01,
        10000,
      );
      return {
        pivot: pivot(depth),
        move: { space: "part-depth", part, index, depth },
      };
    },
  };
}

export function boardTarget(
  project: ProjectSnapshot,
  ids: string[],
): TransformTarget | null {
  const selected = new Set(ids);
  const parts = project.components.filter((c) => selected.has(c.id));
  if (!parts.length) return null;
  const { width, height } = project.board;
  const center = parts
    .reduce(
      (sum, c) => sum.add(new Vector3(c.position.x, 0, c.position.y)),
      new Vector3(),
    )
    .divideScalar(parts.length);
  const pivot = new Vector3(center.x - width / 2, 0, center.z - height / 2);
  return {
    key: "pcb/" + JSON.stringify(parts.map((c) => c.id)),
    name:
      parts.length === 1 ? parts[0]!.reference : parts.length + " composants",
    pivot,
    axes: boardAxes,
    translate: ["x", "y"],
    rotate: ["z"],
    plane: ["x", "y"],
    step: 0.5,
    resolve({ offset, degrees: angle }) {
      const rad = MathUtils.degToRad(angle),
        sin = Math.sin(rad),
        cos = Math.cos(rad);
      let xMin = Infinity,
        yMin = Infinity,
        xMax = -Infinity,
        yMax = -Infinity;
      const positions: Record<string, { x: number; y: number }> = {};
      const rotations: Record<string, number> = {};
      for (const c of parts) {
        const x = c.position.x - center.x,
          y = c.position.y - center.z;
        const next = {
          x: center.x + x * cos - y * sin,
          y: center.z + x * sin + y * cos,
        };
        positions[c.id] = next;
        rotations[c.id] = degrees(c.rotation + angle);
        xMin = Math.min(xMin, next.x);
        xMax = Math.max(xMax, next.x);
        yMin = Math.min(yMin, next.y);
        yMax = Math.max(yMax, next.y);
      }
      if (xMax - xMin > width + 1e-8 || yMax - yMin > height + 1e-8)
        return {
          pivot,
          move: {
            space: "pcb",
            positions: Object.fromEntries(parts.map((c) => [c.id, c.position])),
          },
        };
      const dx = MathUtils.clamp(offset.x, -xMin, width - xMax),
        dy = MathUtils.clamp(offset.y, -yMin, height - yMax);
      for (const pos of Object.values(positions)) {
        pos.x = clean(pos.x + dx);
        pos.y = clean(pos.y + dy);
      }
      return {
        pivot: pivot.clone().add(new Vector3(dx, 0, dy)),
        move: { space: "pcb", positions, ...(angle ? { rotations } : {}) },
      };
    },
  };
}

export function assemblyTarget(
  p: ProjectSnapshot,
  id: string,
): TransformTarget | null {
  const a = assembly(p),
    item =
      a.parts.find((v) => v.id === id) ?? a.mounts.find((v) => v.id === id);
  if (!item) return null;
  const parent = a.parts.find((v) => v.id === item.parentId);
  const board =
    parent && "designId" in item
      ? design(p, a, item.designId).board
      : undefined;
  const basis = new Matrix4().makeRotationX(-Math.PI / 2);
  if (parent) basis.multiply(transform(a, parent));
  const origin = point(item.position);
  const originalRotation = new Quaternion().setFromRotationMatrix(pose(item));
  return {
    key: "assembly/" + id,
    name: item.name,
    pivot: origin.clone().applyMatrix4(basis),
    axes: {
      x: axes.x.clone().transformDirection(basis),
      y: axes.y.clone().transformDirection(basis),
      z: axes.z.clone().transformDirection(basis),
    },
    translate: all,
    rotate: all,
    plane: ["x", "y"],
    step: 0.5,
    resolve({ offset, axis, degrees: angle }) {
      const pos = origin.clone().add(offset);
      const turn = new Quaternion()
        .setFromAxisAngle(axes[axis], MathUtils.degToRad(angle))
        .multiply(originalRotation);
      const eu = new Euler().setFromQuaternion(turn, "ZYX");
      const rotation = {
        x: clean(MathUtils.radToDeg(eu.x)),
        y: clean(MathUtils.radToDeg(eu.y)),
        z: clean(MathUtils.radToDeg(eu.z)),
      };
      if (board && parent) {
        const face = mountingFace(parent, pos);
        if (face !== undefined) {
          const depth = depthBelowOrigin(
            board,
            angle ? rotation : item.rotation,
          );
          if (angle) pos.z += depth - depthBelowOrigin(board, item.rotation);
          pos.z = Math.max(pos.z, face + depth);
        }
      }
      return {
        pivot: pos.clone().applyMatrix4(basis),
        move: {
          space: "assembly",
          positions: { [id]: coords(pos) },
          parents: { [id]: item.parentId },
          ...(angle ? { rotations: { [id]: rotation } } : {}),
        },
      };
    },
  };
}

// The physical engine stores metres with Y vertical and clockwise yaw.
// Group members orbit the selected object's origin, matching the inspector.
export function physicalTarget(
  world: WorldScene,
  id: string,
  device: boolean,
  livePosition?: Coordinates,
  extrude = false,
  name?: string,
): TransformTarget | null {
  const obj = device ? undefined : world.objects.find((o) => o.id === id);
  const placement = device ? world.placements[id] : undefined;
  if (!obj && !placement) return null;
  const origin = point(livePosition ?? (obj ?? placement)!.position);
  const pivot = origin.clone().multiplyScalar(1000);
  const normal = obj ? topNormal(obj) : axes.y;
  if (extrude && obj) pivot.addScaledVector(normal, obj.size.y * 500);
  const solidRotation = obj && (obj.kind === "block" || printable(obj.kind));
  const frame =
    extrude && obj
      ? {
          x: axes.x.clone().applyEuler(orientation(obj)),
          y: normal,
          z: axes.z.clone().applyEuler(orientation(obj)),
        }
      : axes;
  const pitchAxis = placement
    ? axes.z.clone().applyAxisAngle(axes.y, -MathUtils.degToRad(placement.yaw))
    : axes.z;
  const members =
    obj && !livePosition && obj.group
      ? world.objects.filter((o) => o.group === obj.group)
      : obj
        ? [obj]
        : [];
  return {
    key: (device ? "device/" : "world/") + id + (livePosition ? "/live" : ""),
    name: obj?.name ?? name ?? id,
    pivot,
    axes: frame,
    rotationAxes: placement
      ? { x: axes.y.clone().cross(pitchAxis), y: axes.y, z: pitchAxis }
      : frame,
    translate: all,
    rotate: livePosition
      ? []
      : solidRotation
        ? all
        : placement
          ? ["y", "z"]
          : ["y"],
    plane: ["x", "z"],
    step: obj && printable(obj.kind) ? 1 : 10,
    resolve({ offset, axis, degrees: angle }, mode) {
      const next = origin.clone().addScaledVector(offset, 0.001);
      if (placement)
        return {
          pivot: next.clone().multiplyScalar(1000),
          move: {
            space: "device",
            positions: { [id]: coords(next) },
            ...(angle
              ? axis === "y"
                ? { yaw: { [id]: clean((placement.yaw - angle) % 360) } }
                : {
                    pitch: {
                      [id]: MathUtils.clamp(
                        clean(placement.pitch + angle),
                        -90,
                        90,
                      ),
                    },
                  }
              : {}),
          },
        };
      if (mode === "extrude" && obj) {
        const height = MathUtils.clamp(
          clean(obj.size.y + offset.y / 1000),
          0.001,
          100,
        );
        const pos = origin
          .clone()
          .addScaledVector(normal, (height - obj.size.y) / 2);
        return {
          pivot: pivot
            .clone()
            .addScaledVector(normal, (height - obj.size.y) * 1000),
          move: {
            space: "world",
            positions: { [id]: coords(pos) },
            heights: { [id]: height },
          },
        };
      }
      if (angle)
        return {
          pivot,
          move: rotateMembers(
            members,
            origin,
            new Quaternion().setFromAxisAngle(
              axes[axis],
              MathUtils.degToRad(angle),
            ),
          ),
        };
      const positions: Record<string, Coordinates> = {};
      for (const member of members)
        positions[member.id] = coords(
          member.id === id
            ? next
            : point(member.position).addScaledVector(offset, 0.001),
        );
      return {
        pivot: next.clone().multiplyScalar(1000),
        move: { space: "world", positions },
      };
    },
  };
}
