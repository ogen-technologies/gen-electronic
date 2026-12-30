import type {
  Airwire,
  PinRef,
  Point,
  SchematicWire,
} from "../../../../../packages/contracts";

export type DrawingEdge = Airwire | SchematicWire;

function points(path: Point[]) {
  return path.map(({ x, y }) => x + "," + y).join(" ");
}

// Keep the departures on the outside of the two symbols. A temporary elbow
// through the centre of a symbol makes another pin appear connected.
function movingPath(a: Point, b: Point, path: Point[]) {
  const horizontal = (p: Point, q: Point) => Math.abs(p.y - q.y) < 1e-6;
  const h1 = horizontal(path[0]!, path[1]!);
  const h2 = horizontal(path.at(-1)!, path.at(-2)!);
  if (h1 !== h2) return [a, h1 ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b];
  const orient = (p: Point) => (h1 ? p : { x: p.y, y: p.x });
  const start = orient(a),
    end = orient(b);
  const d1 = Math.sign(orient(path[1]!).x - orient(path[0]!).x);
  const d2 = Math.sign(orient(path.at(-2)!).x - orient(path.at(-1)!).x);
  const x1 = start.x + d1 * 2.15,
    x2 = end.x + d2 * 2.15;
  if (d1 !== d2 && (x2 - x1) * d1 < 0) {
    const y = Math.min(start.y, end.y) - 10.16;
    return [
      start,
      { x: x1, y: start.y },
      { x: x1, y },
      { x: x2, y },
      { x: x2, y: end.y },
      end,
    ].map(orient);
  }
  const x =
    d1 === d2 ? (d1 > 0 ? Math.max(x1, x2) : Math.min(x1, x2)) : (x1 + x2) / 2;
  return [start, { x, y: start.y }, { x, y: end.y }, end].map(orient);
}

// Keep both endpoints attached to the live gesture and the pending model.
// The host recomputes obstacle avoidance once the move has been committed.
function projectEdge(edge: DrawingEdge, pin: (ref: PinRef) => Point | null) {
  const a = pin(edge.from),
    b = edge.to && pin(edge.to);
  if (!a || (edge.to && !b)) return null;
  if (!("points" in edge)) return b && { path: [a, b], label: null };
  const first = edge.points[0],
    last = edge.points.at(-1);
  if (!first || !last) return null;
  const dx = a.x - first.x,
    dy = a.y - first.y;
  if (
    b &&
    (Math.abs(b.x - last.x - dx) > 1e-6 || Math.abs(b.y - last.y - dy) > 1e-6)
  ) {
    const path = movingPath(a, b, edge.points);
    const mid = path.length >>> 1,
      u = path[mid - 1]!,
      v = path[mid]!;
    return {
      path,
      label: edge.label
        ? { x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 - 1.72 }
        : null,
    };
  }
  const shift = ({ x, y }: Point) => ({ x: x + dx, y: y + dy });
  return {
    path: edge.points.map(shift),
    label: edge.label && shift(edge.label),
  };
}

// Count distinct directions, not overlapping polylines. Each call receives
// just one net. The SVG exporter applies the same rule to the saved paths.
const epsilon = 1e-7;
export function junctions(paths: Point[][]): Point[] {
  const horizontal: Array<{ y: number; left: number; right: number }> = [];
  const vertical: Array<{ x: number; top: number; bottom: number }> = [];
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!,
        b = path[i]!;
      if (Math.abs(a.x - b.x) > epsilon) {
        horizontal.push({
          y: a.y,
          left: Math.min(a.x, b.x),
          right: Math.max(a.x, b.x),
        });
      } else if (Math.abs(a.y - b.y) > epsilon) {
        vertical.push({
          x: a.x,
          top: Math.min(a.y, b.y),
          bottom: Math.max(a.y, b.y),
        });
      }
    }
  }
  const dots: Array<{ point: Point; arms: number }> = [];
  for (const { y, left, right } of horizontal) {
    for (const { x, top, bottom } of vertical) {
      if (
        x < left - epsilon ||
        x > right + epsilon ||
        y < top - epsilon ||
        y > bottom + epsilon
      )
        continue;
      const arms =
        (x > left + epsilon ? 1 : 0) |
        (x < right - epsilon ? 2 : 0) |
        (y > top + epsilon ? 4 : 0) |
        (y < bottom - epsilon ? 8 : 0);
      const entry = dots.find(
        ({ point: p }) =>
          Math.abs(p.x - x) < epsilon && Math.abs(p.y - y) < epsilon,
      );
      if (entry) entry.arms |= arms;
      else dots.push({ point: { x, y }, arms });
    }
  }
  return dots
    .filter(({ arms }) => {
      const horizontal = arms & 3,
        vertical = arms & 12;
      return horizontal && vertical && (horizontal === 3 || vertical === 12);
    })
    .map(({ point }) => point);
}

export function projectNet(
  edges: DrawingEdge[],
  pin: (ref: PinRef) => Point | null,
) {
  const paths = edges.map((edge) => projectEdge(edge, pin));
  const dots =
    edges.length > 1 && edges[0]?.to && "points" in edges[0]
      ? junctions(paths.flatMap((p) => (p ? [p.path] : [])))
          .map(({ x, y }) => `M${x},${y}h0`)
          .join(" ")
      : null;
  return {
    dots,
    drawings: paths.map((p) => p && { points: points(p.path), label: p.label }),
  };
}
