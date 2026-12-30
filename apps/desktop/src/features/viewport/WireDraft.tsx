import { useImperativeHandle, useState, type Ref } from "react";
import type { Point } from "../../../../../packages/contracts";

export type CopperFace = "F.Cu" | "B.Cu";
export type Waypoint = { point: Point; via: boolean };
export type DraftCursor = (point: Point | null, onPin?: boolean) => void;

export const manualVia = { diameter: 0.8, drill: 0.4 };
export const oppositeFace = (face: CopperFace): CopperFace =>
  face === "F.Cu" ? "B.Cu" : "F.Cu";

// Both the transient drawing and the command batch use these exact coordinates.
// Explicit corners stay where the user placed them. A pad-to-pad shortcut
// automatically takes a 45° corner, including on off-grid footprints.
export function routeSpans(
  start: Point,
  waypoints: Waypoint[],
  end: Point,
  layer: CopperFace,
  onPin = true,
) {
  const spans: { layer: CopperFace; points: Point[] }[] = [];
  let points = [start];
  for (const { point, via } of waypoints) {
    points.push(point);
    if (via) {
      spans.push({ layer, points });
      layer = oppositeFace(layer);
      points = [point];
    }
  }
  if (!waypoints.length && onPin) {
    const dx = end.x - start.x,
      dy = end.y - start.y;
    const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
    if (diagonal > 1e-7 && Math.abs(Math.abs(dx) - Math.abs(dy)) > 1e-7)
      points.push({
        x: start.x + Math.sign(dx) * diagonal,
        y: start.y + Math.sign(dy) * diagonal,
      });
  }
  points.push(end);
  spans.push({ layer, points });
  return spans;
}

// Pointer motion during wiring must not re-render all components and nets.
export function WireDraft({
  ref,
  start,
  waypoints,
  layer,
  width,
}: {
  ref: Ref<DraftCursor>;
  start: Point;
  waypoints: Waypoint[];
  layer?: CopperFace;
  width: number;
}) {
  const [cursor, setCursor] = useState<{ point: Point; onPin: boolean } | null>(
    null,
  );
  useImperativeHandle(
    ref,
    () =>
      (point, onPin = false) => {
        setCursor(point ? { point, onPin } : null);
      },
    [],
  );
  const end = cursor?.point ?? waypoints.at(-1)?.point;
  if (!end) return null;
  const spans = layer
    ? routeSpans(start, waypoints, end, layer, cursor?.onPin ?? false)
    : [{ layer: undefined, points: [start, end] }];
  return (
    <g pointerEvents="none">
      {spans.map((span, i) => (
        <polyline
          key={i}
          className="wire-preview"
          data-layer={span.layer}
          style={layer ? { strokeWidth: width } : undefined}
          points={span.points.map((v) => `${v.x},${v.y}`).join(" ")}
        />
      ))}
      {waypoints.map(
        ({ point, via }, i) =>
          via && (
            <circle
              key={i}
              cx={point.x}
              cy={point.y}
              r={(manualVia.diameter + manualVia.drill) / 4}
              style={{
                strokeWidth: (manualVia.diameter - manualVia.drill) / 2,
              }}
              className="pending-via"
            />
          ),
      )}
    </g>
  );
}
