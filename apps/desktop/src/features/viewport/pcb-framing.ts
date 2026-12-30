import * as T from "three";
import type { ProjectSnapshot } from "../../../../../packages/contracts";
import { bodyBounds, padGeometry } from "./footprint.ts";

// Fit before the last batch reaches the GPU. Use the same envelope as the
// footprint checks so even a misplaced or tall component can be found.
export function pcbBounds(p: ProjectSnapshot) {
  const { width, height, thickness } = p.board;
  const bounds = new T.Box3(
    new T.Vector3(-width / 2, -thickness - 0.1, -height / 2),
    new T.Vector3(width / 2, 0.12, height / 2),
  );
  const definitions = new Map(p.definitions.map((d) => [d.id, d]));
  const v = new T.Vector3();
  for (const c of p.components) {
    const d = definitions.get(c.definitionId);
    if (!d) continue;
    const theta = T.MathUtils.degToRad(c.rotation);
    const co = Math.cos(theta),
      si = Math.sin(theta);
    const x = c.position.x - width / 2,
      z = c.position.y - height / 2;
    const corner = (dx: number, dz: number, y: number) => {
      bounds.expandByPoint(
        v.set(x + co * dx - si * dz, y, z + si * dx + co * dz),
      );
    };
    const body = bodyBounds(d);
    const top = d.height + (d.package?.standoffMm ?? 0.5) + 0.1;
    for (const dx of [body.x, body.x + body.width])
      for (const dz of [body.y, body.y + body.height]) corner(dx, dz, top);
    for (const pin of d.pins) {
      const pad = padGeometry(d, pin);
      for (const dx of [-pad.width / 2, pad.width / 2])
        for (const dz of [-pad.height / 2, pad.height / 2])
          corner(pin.x + dx, pin.y + dz, 0.06);
    }
  }
  return bounds;
}

// For each corner, solve both perspective inequalities for camera distance.
// Depth is signed: the nearest edge needs more distance than the back edge.
export function fitPcbDistance(
  size: T.Vector3,
  direction: T.Vector3,
  fov: number,
  aspect: number,
) {
  const eye = direction.clone().normalize();
  const axis = new T.Vector3(0, 1, 0).cross(eye);
  if (axis.lengthSq() < 1e-12) axis.set(1, 0, 0);
  const right = axis.normalize(),
    up = eye.clone().cross(right);
  const halfHeight = Math.tan(fov / 2),
    halfWidth = halfHeight * Math.max(aspect, 0.01);
  let distance = 3;
  const point = new T.Vector3();
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5])
      for (const z of [-0.5, 0.5]) {
        point.set(x * size.x, y * size.y, z * size.z);
        const needed = Math.max(
          Math.abs(point.dot(right)) / halfWidth,
          Math.abs(point.dot(up)) / halfHeight,
        );
        distance = Math.max(
          distance,
          point.dot(eye) + Math.max(3, 1.14 * needed),
        );
      }
  return distance;
}
