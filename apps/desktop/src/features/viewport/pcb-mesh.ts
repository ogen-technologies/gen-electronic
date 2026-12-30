import * as T from "three";
import type {
  BoardDesign,
  PadGeometry,
  Point,
} from "../../../../../packages/contracts";
import { padGeometry } from "./footprint.ts";

type Design = Pick<
  BoardDesign,
  "board" | "definitions" | "components" | "traces" | "vias"
>;
type Drill = Point & {
  radius: number;
  land?: PadGeometry;
  rotation: number;
  via?: boolean;
};
const TAU = Math.PI * 2;
const steps = 16;
const copper = 0.035;
const finish = 0.06;

// Store each drill once. A local query includes the largest bore radius, then
// the caller tests exact distances. Use the full list for a long diagonal.
class Drills {
  holes: Drill[] = [];
  cells = new Map<string, Drill[]>();
  maxRadius = 0;
  add(hole: Drill) {
    this.holes.push(hole);
    this.maxRadius = Math.max(this.maxRadius, hole.radius);
    const key = Math.floor(hole.x / 5) + "," + Math.floor(hole.y / 5);
    const bucket = this.cells.get(key);
    if (bucket) bucket.push(hole);
    else this.cells.set(key, [hole]);
  }
  near(a: Point, b: Point, r: number) {
    if (this.holes.length < 48) return this.holes;
    const margin = r + this.maxRadius;
    const x0 = Math.floor((Math.min(a.x, b.x) - margin) / 5),
      x1 = Math.floor((Math.max(a.x, b.x) + margin) / 5);
    const y0 = Math.floor((Math.min(a.y, b.y) - margin) / 5),
      y1 = Math.floor((Math.max(a.y, b.y) + margin) / 5);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) >= this.cells.size) return this.holes;
    const matches: Drill[] = [];
    for (let i = x0; i <= x1; i++)
      for (let j = y0; j <= y1; j++) {
        const local = this.cells.get(i + "," + j);
        if (local) matches.push(...local);
      }
    return matches;
  }
}

// XY is the board plane in the assembly frame. The board viewport rotates
// this plane once, without mirroring the footprint or changing the drill axis.
export function pcbDrills(d: Design): Drill[] {
  const { width: w, height: h } = d.board;
  const holes: Drill[] = [];
  for (const x of [4, w - 4])
    for (const y of [4, h - 4]) holes.push({ x, y, radius: 1.6, rotation: 0 });
  const defs = new Map(d.definitions.map((v) => [v.id, v]));
  for (const c of d.components) {
    const def = defs.get(c.definitionId)!;
    const angle = T.MathUtils.degToRad(c.rotation),
      cos = Math.cos(angle),
      sin = Math.sin(angle);
    for (const pin of def.pins) {
      const land = padGeometry(def, pin);
      if (land.drill == null) continue;
      holes.push({
        x: c.position.x + cos * pin.x - sin * pin.y,
        y: c.position.y + sin * pin.x + cos * pin.y,
        radius: land.drill / 2,
        land,
        rotation: angle,
      });
    }
  }
  for (const v of d.vias)
    holes.push({
      ...v.position,
      radius: v.drill / 2,
      via: true,
      rotation: 0,
      land: {
        shape: "circle",
        width: v.diameter,
        height: v.diameter,
        drill: v.drill,
      },
    });
  return holes;
}

export function landGeometry({
  width,
  height,
  shape,
  drill,
}: PadGeometry): T.BufferGeometry {
  if (shape === "circle" || (shape === "oval" && width === height)) {
    return drill != null
      ? new T.RingGeometry(drill / 2, width / 2, steps)
      : new T.CircleGeometry(width / 2, steps);
  }
  const pad = new T.Shape();
  if (shape === "oval") {
    // Straight flanks joined by two semicircles, as on the KiCad footprint.
    const r = Math.min(width, height) / 2,
      dx = width / 2 - r,
      dy = height / 2 - r;
    const start = width > height ? -Math.PI / 2 : 0;
    pad.absarc(dx, dy, r, start, start + Math.PI, false);
    pad.absarc(-dx, -dy, r, start + Math.PI, start + TAU, false);
  } else {
    pad.moveTo(-width / 2, -height / 2);
    pad.lineTo(width / 2, -height / 2);
    pad.lineTo(width / 2, height / 2);
    pad.lineTo(-width / 2, height / 2);
  }
  pad.closePath();
  if (drill != null) {
    const bore = new T.Path();
    bore.absarc(0, 0, drill / 2, 0, TAU, true);
    pad.holes.push(bore);
  }
  return new T.ShapeGeometry(pad, steps / 2);
}

// Keep triangles local to each bore. Earcut on a whole PCB creates long,
// narrow triangles whose screen bounds overlap much of the board, especially
// in an oblique view. Only the exterior perimeter gets insulating walls.
function faces(
  triangles: number[],
  holes: Drill[],
  left: number,
  top: number,
  right: number,
  bottom: number,
  t: number,
) {
  if (holes.length > 1)
    for (const axis of right - left >= bottom - top
      ? (["x", "y"] as const)
      : (["y", "x"] as const)) {
      const sorted = holes
        .slice()
        .sort((a, b) => a[axis] - a.radius - (b[axis] - b.radius));
      let end = -Infinity,
        cut = 0,
        split = 0;
      for (let i = 0; i < sorted.length; i++) {
        const drill = sorted[i]!;
        const start = drill[axis] - drill.radius;
        if (
          start - end > 1e-5 &&
          Math.abs(i - holes.length / 2) < Math.abs(split - holes.length / 2)
        ) {
          cut = (start + end) / 2;
          split = i;
        }
        end = Math.max(end, drill[axis] + drill.radius);
      }
      if (split > holes.length / 8 && split < (holes.length * 7) / 8) {
        if (axis === "x") {
          faces(triangles, sorted.slice(0, split), left, top, cut, bottom, t);
          faces(triangles, sorted.slice(split), cut, top, right, bottom, t);
        } else {
          faces(triangles, sorted.slice(0, split), left, top, right, cut, t);
          faces(triangles, sorted.slice(split), left, cut, right, bottom, t);
        }
        return;
      }
    }
  // Empty margins need only two triangles per face. Keep a little substrate
  // around the holes so no circle meets a new edge, including in groups
  // that cannot be split along either axis.
  if (holes.length) {
    let x0 = right,
      x1 = left,
      y0 = bottom,
      y1 = top;
    for (const { x, y, radius } of holes) {
      x0 = Math.min(x0, x - radius);
      x1 = Math.max(x1, x + radius);
      y0 = Math.min(y0, y - radius);
      y1 = Math.max(y1, y + radius);
    }
    const rim = 0.25;
    if (x0 - left > 4 * rim) {
      faces(triangles, [], left, top, x0 - rim, bottom, t);
      left = x0 - rim;
    }
    if (right - x1 > 4 * rim) {
      faces(triangles, [], x1 + rim, top, right, bottom, t);
      right = x1 + rim;
    }
    if (y0 - top > 4 * rim) {
      faces(triangles, [], left, top, right, y0 - rim, t);
      top = y0 - rim;
    }
    if (bottom - y1 > 4 * rim) {
      faces(triangles, [], left, y1 + rim, right, bottom, t);
      bottom = y1 + rim;
    }
  }
  const outline = [
    new T.Vector2(left, -top),
    new T.Vector2(left, -bottom),
    new T.Vector2(right, -bottom),
    new T.Vector2(right, -top),
  ];
  const bores = holes.map(({ x, y, radius }) =>
    Array.from(
      { length: steps },
      (_, i) =>
        new T.Vector2(
          x + Math.cos((i * TAU) / steps) * radius,
          -y - Math.sin((i * TAU) / steps) * radius,
        ),
    ),
  );
  const indices = T.ShapeUtils.triangulateShape(outline, bores);
  const pts = outline.concat(...bores);
  for (const [i, j, k] of indices) {
    const a = pts[i!]!,
      b = pts[j!]!,
      c = pts[k!]!;
    triangles.push(
      a.x,
      a.y,
      0,
      b.x,
      b.y,
      0,
      c.x,
      c.y,
      0,
      a.x,
      a.y,
      -t,
      c.x,
      c.y,
      -t,
      b.x,
      b.y,
      -t,
    );
  }
}

function trianglesGeometry(values: number[]) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(values, 3));
  g.computeVertexNormals();
  return g;
}

function solid(
  geometry: T.BufferGeometry,
  color: string,
  metalness = 0.18,
  roughness = 0.65,
) {
  const mesh = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ color, metalness, roughness }),
  );
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function wall(
  out: number[],
  x: number,
  y: number,
  u: number,
  v: number,
  top: number,
  bottom: number,
) {
  out.push(
    x,
    y,
    top,
    x,
    y,
    bottom,
    u,
    v,
    bottom,
    x,
    y,
    top,
    u,
    v,
    bottom,
    u,
    v,
    top,
  );
}

export function boardMesh(d: Design, drills = pcbDrills(d)) {
  const { width: w, height: h, thickness: t } = d.board;
  const surface: number[] = [],
    barrels: number[] = [];
  // A malformed imported PCB can have overlapping or out-of-bounds holes.
  // Leave their DRC errors visible, without sending intersecting rings to Earcut.
  const index = new Drills();
  for (const hole of drills) {
    const { x, y, radius: r } = hole;
    if (
      r > 0 &&
      x > r &&
      x < w - r &&
      y > r &&
      y < h - r &&
      !index
        .near(hole, hole, r)
        .some(
          (a) =>
            Math.abs(x - a.x) < r + a.radius &&
            (x - a.x) ** 2 + (y - a.y) ** 2 < (r + a.radius) ** 2,
        )
    )
      index.add(hole);
  }
  const valid = index.holes;
  faces(surface, valid, 0, 0, w, h, t);
  wall(surface, 0, 0, 0, -h, 0, -t);
  wall(surface, 0, -h, w, -h, 0, -t);
  wall(surface, w, -h, w, 0, 0, -t);
  wall(surface, w, 0, 0, 0, 0, -t);
  for (const { x, y, radius: r, land } of valid) {
    const f = land ? finish : 0;
    for (let i = 0; i < steps; i++) {
      const a = (i * TAU) / steps,
        b = ((i + 1) * TAU) / steps;
      wall(
        land ? barrels : surface,
        x + r * Math.cos(a),
        -y - r * Math.sin(a),
        x + r * Math.cos(b),
        -y - r * Math.sin(b),
        f,
        -t - f,
      );
    }
  }
  const base = solid(trianglesGeometry(surface), "#155743");
  if (barrels.length)
    base.add(solid(trianglesGeometry(barrels), "#b18346", 0.7, 0.42));
  base.position.set(-w / 2, h / 2, 0);
  return base;
}

// Clip the centre line where it runs into a drilled hole. This prevents a
// trace ending at a via centre from sealing the opening on either side.
function trackFace(d: Design, drills: Drills, front: boolean) {
  const positions: number[] = [];
  const z = front ? copper : -d.board.thickness - copper;
  const triangle = (
    a: number,
    b: number,
    c: number,
    e: number,
    f: number,
    g: number,
  ) => {
    if (front) positions.push(a, -b, z, c, -e, z, f, -g, z);
    else positions.push(a, -b, z, f, -g, z, c, -e, z);
  };
  for (const trace of d.traces) {
    if ((trace.layer === "F.Cu") !== front) continue;
    const radius = trace.width / 2;
    const capped = new Set<number>();
    const round = (index: number) => {
      if (capped.has(index)) return;
      capped.add(index);
      const { x, y } = trace.points[index]!;
      if (
        drills
          .near({ x, y }, { x, y }, radius)
          .some(
            (d) =>
              Math.abs(d.x - x) < d.radius + radius &&
              Math.hypot(d.x - x, d.y - y) < d.radius + radius,
          )
      )
        return;
      for (let j = 0; j < steps; j++) {
        const a = (j * TAU) / steps,
          b = ((j + 1) * TAU) / steps;
        triangle(
          x,
          y,
          x + radius * Math.cos(b),
          y + radius * Math.sin(b),
          x + radius * Math.cos(a),
          y + radius * Math.sin(a),
        );
      }
    };
    for (let i = 1; i < trace.points.length; i++) {
      const a = trace.points[i - 1]!,
        b = trace.points[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 1e-7) continue;
      const ux = (b.x - a.x) / length,
        uy = (b.y - a.y) / length,
        dx = -uy * radius,
        dy = ux * radius;
      const draw = (s: number, e: number) => {
        if (e <= s) return;
        const x = a.x + ux * s,
          y = a.y + uy * s,
          u = a.x + ux * e,
          v = a.y + uy * e;
        triangle(x - dx, y - dy, x + dx, y + dy, u + dx, v + dy);
        triangle(x - dx, y - dy, u + dx, v + dy, u - dx, v - dy);
      };
      const gaps: [number, number][] = [];
      for (const { x, y, radius: r } of drills.near(a, b, radius)) {
        const along = ux * (x - a.x) + uy * (y - a.y);
        if (along < -r || along > length + r) continue;
        const across = Math.max(
          0,
          Math.abs(uy * (x - a.x) - ux * (y - a.y)) - radius,
        );
        if (across >= r) continue;
        const dist = Math.sqrt(r * r - across * across);
        gaps.push([along - dist, along + dist]);
      }
      let start = 0;
      for (const [from, to] of gaps.sort((a, b) => a[0] - b[0])) {
        draw(start, Math.min(length, from));
        start = Math.max(start, to);
      }
      draw(start, length);
      round(i - 1);
      round(i);
    }
  }
  return positions.length
    ? solid(
        trianglesGeometry(positions),
        front ? "#d39b4a" : "#598dbf",
        0.5,
        0.5,
      )
    : null;
}

export function copperMesh(d: Design, drills = pcbDrills(d)) {
  const root = new T.Group();
  root.position.set(-d.board.width / 2, d.board.height / 2, 0);
  const index = new Drills();
  for (const hole of drills) index.add(hole);
  for (const front of [true, false]) {
    const traces = trackFace(d, index, front);
    if (traces) root.add(traces);
  }
  // Component models own their front pads, so they follow the drag preview.
  // All drilled lands have a back annulus. Vias have both faces here.
  // Reuse triangulation across the board. Write the two faces directly into
  // one indexed mesh, including the opposite winding on the underside.
  const templates = new Map<string, T.BufferGeometry>();
  const xyz: number[] = [],
    normals: number[] = [],
    indices: number[] = [];
  function put(
    g: T.BufferGeometry,
    x: number,
    y: number,
    rotation: number,
    front: boolean,
  ) {
    const p = g.getAttribute("position"),
      index = g.index;
    const start = xyz.length / 3,
      cos = Math.cos(rotation),
      sin = Math.sin(rotation);
    const side = front ? 1 : -1,
      z = front ? finish : -d.board.thickness - finish;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i),
        v = side * p.getY(i);
      xyz.push(x + cos * u + sin * v, -y - sin * u + cos * v, z);
      normals.push(0, 0, side);
    }
    for (let i = 0; i < (index?.count ?? p.count); i++)
      indices.push(start + (index ? index.getX(i) : i));
  }
  for (const { x, y, land, via, rotation } of drills) {
    if (!land) continue;
    const key = [land.shape, land.width, land.height, land.drill].join("/");
    let g = templates.get(key);
    if (!g) {
      g = landGeometry(land);
      templates.set(key, g);
    }
    if (via) put(g, x, y, rotation, true);
    put(g, x, y, rotation, false);
  }
  if (indices.length) {
    const g = new T.BufferGeometry();
    g.setIndex(indices);
    g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
    g.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
    root.add(solid(g, "#d4b470", 0.75, 0.34));
  }
  for (const g of templates.values()) g.dispose();
  return root;
}
