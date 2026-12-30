import { Euler, MathUtils, Quaternion, Vector3 } from "three";
import type { WorldObject } from "../../../../../packages/contracts";
import type { WorldMove, SolidAngles } from "../../core/movement";
const clean = (n: number) => Math.round(n * 1e6) / 1e6;
export function orientation(o: SolidAngles, bearing = o.rotation) {
  const rad = MathUtils.degToRad;
  return new Euler(rad(o.tiltX ?? 0), rad(-bearing), rad(o.tiltZ ?? 0), "YXZ");
}
export function topNormal(o: SolidAngles) {
  return new Vector3(0, 1, 0).applyEuler(orientation(o));
}
function angles(q: Quaternion): SolidAngles {
  const e = new Euler().setFromQuaternion(q, "YXZ");
  return {
    rotation: clean(-MathUtils.radToDeg(e.y)),
    tiltX: clean(MathUtils.radToDeg(e.x)),
    tiltZ: clean(MathUtils.radToDeg(e.z)),
  };
}
export function rotateMembers(
  members: WorldObject[],
  pivot: Vector3,
  rotation: Quaternion,
): WorldMove {
  const move: WorldMove = { space: "world", positions: {}, rotations: {} };
  for (const o of members) {
    const v = new Vector3()
      .copy(o.position)
      .sub(pivot)
      .applyQuaternion(rotation)
      .add(pivot);
    move.positions[o.id] = { x: clean(v.x), y: clean(v.y), z: clean(v.z) };
    move.rotations![o.id] = angles(
      rotation.clone().multiply(new Quaternion().setFromEuler(orientation(o))),
    );
  }
  return move;
}
export function setObjectAngles(
  objects: WorldObject[],
  selected: WorldObject,
  patch: Partial<SolidAngles>,
) {
  const desired = {
    rotation: selected.rotation,
    tiltX: selected.tiltX,
    tiltZ: selected.tiltZ,
    ...patch,
  };
  const rotation = new Quaternion()
    .setFromEuler(orientation(desired))
    .multiply(new Quaternion().setFromEuler(orientation(selected)).invert());
  const members = selected.group
    ? objects.filter((o) => o.group === selected.group)
    : [selected];
  const move = rotateMembers(
    members,
    new Vector3().copy(selected.position),
    rotation,
  );
  move.rotations![selected.id] = desired;
  return move;
}
