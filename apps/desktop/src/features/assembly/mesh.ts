import { call } from "../../core/api";
import type { SketchFeature } from "../../../../../packages/contracts";
const cache = new Map<string, Promise<Float32Array>>();
let queue: Promise<unknown> = Promise.resolve();
export function meshPart(features: SketchFeature[], stepSource: string | null = null) {
  const key = JSON.stringify([features, stepSource]);
  let result = cache.get(key);
  if (!result) {
    result = queue
      .then(() => call<number[]>("meshPart", { features, stepSource }))
      .then((v) => new Float32Array(v));
    queue = result.catch(() => {
      cache.delete(key);
    });
    cache.set(key, result);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }
  return result;
}
export function binaryStl(positions: Float32Array) {
  const count = positions.length / 9,
    buffer = new ArrayBuffer(84 + count * 50),
    view = new DataView(buffer);
  view.setUint32(80, count, true);
  let bottom = Infinity;
  for (let i = 2; i < positions.length; i += 3)
    bottom = Math.min(bottom, positions[i]!);
  for (let i = 0; i < count; i++) {
    const start = i * 9,
      off = 84 + i * 50;
    const ax = positions[start + 3]! - positions[start]!,
      ay = positions[start + 4]! - positions[start + 1]!,
      az = positions[start + 5]! - positions[start + 2]!;
    const bx = positions[start + 6]! - positions[start]!,
      by = positions[start + 7]! - positions[start + 1]!,
      bz = positions[start + 8]! - positions[start + 2]!;
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx],
      len = Math.hypot(...n) || 1;
    n.forEach((v, j) => view.setFloat32(off + j * 4, v / len, true));
    for (let j = 0; j < 9; j++)
      view.setFloat32(
        off + 12 + j * 4,
        positions[start + j]! - (j % 3 === 2 ? bottom : 0),
        true,
      );
  }
  return buffer;
}
