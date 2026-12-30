import type {
  AssemblyPart,
  Point,
  SketchFeature,
} from "../../../../../packages/contracts";
import { rectangle } from "./model.ts";

export function featureSize(feature: SketchFeature) {
  if (feature.radius)
    return {
      width: 2 * feature.radius,
      length: 2 * feature.radius,
      center: feature.center,
    };
  const x = feature.profile.map((point) => point.x);
  const y = feature.profile.map((point) => point.y);
  const left = Math.min(...x),
    right = Math.max(...x);
  const front = Math.min(...y),
    back = Math.max(...y);
  return {
    width: right - left,
    length: back - front,
    center: { x: (left + right) / 2, y: (front + back) / 2 },
  };
}

export function resizeFootprint(
  feature: SketchFeature,
  width: number,
  length: number,
): SketchFeature {
  if (feature.radius) return { ...feature, radius: width / 2 };
  const size = featureSize(feature);
  return {
    ...feature,
    profile: feature.profile.map(({ x, y }) => ({
      x: size.center.x + ((x - size.center.x) * width) / size.width,
      y: size.center.y + ((y - size.center.y) * length) / size.length,
    })),
  };
}

export function makeFootprint(
  width: number,
  length: number,
  depth: number,
  center: Point,
  base: number,
  circular: boolean,
  cut = false,
): SketchFeature {
  const feature = rectangle(width, length, depth);
  return {
    ...feature,
    operation: cut ? "cut" : "add",
    base,
    center,
    radius: circular ? width / 2 : 0,
    profile: circular
      ? []
      : feature.profile.map((point) => ({
          x: point.x + center.x,
          y: point.y + center.y,
        })),
  };
}

export function activeFeature(part?: AssemblyPart, index?: number | null) {
  if (!part) return -1;
  if (index != null && part.features[index]) return index;
  for (let i = part.features.length - 1; i >= 0; i--)
    if (part.features[i]?.operation === "add") return i;
  return part.features.length ? 0 : -1;
}

export function meshHeight(mesh: Float32Array) {
  let bottom = Infinity,
    top = -Infinity;
  for (let i = 2; i < mesh.length; i += 3) {
    bottom = Math.min(bottom, mesh[i]!);
    top = Math.max(top, mesh[i]!);
  }
  return { bottom, top };
}

export function volume(mesh: Float32Array) {
  let sum = 0;
  for (let i = 0; i < mesh.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = mesh.subarray(i, i + 9);
    sum +=
      ax! * (by! * cz! - bz! * cy!) +
      ay! * (bz! * cx! - bx! * cz!) +
      az! * (bx! * cy! - by! * cx!);
  }
  return Math.abs(sum) / 6;
}
