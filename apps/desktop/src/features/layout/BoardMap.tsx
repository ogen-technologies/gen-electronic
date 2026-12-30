import { memo, useMemo } from "react";
import type {
  Airwire,
  OpenCopper,
  Point,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
import { pinPosition } from "../viewport/Board2D";
import {
  AntennaArea,
  CopperMarker,
  bodyBounds,
  padGeometry,
  PcbLand,
} from "../viewport/pcb-geometry";

import { initialMapView, type MapView } from "../viewport/navigation2d";
type Props = {
  project: ProjectSnapshot;
  airwires: Airwire[];
  openCopper?: OpenCopper[];
  silkscreen?: Record<string, Point>;
  label: string;
  mini?: boolean;
  view?: MapView;
  layer?: "all" | "F.Cu" | "B.Cu";
  selected?: string;
  showWires?: boolean;
  onSelect?: (id: string) => void;
};

export const BoardMap = memo(function BoardMap({
  project: p,
  airwires,
  openCopper = [],
  silkscreen,
  label,
  mini = false,
  view = initialMapView,
  layer = "all",
  selected,
  showWires = true,
  onSelect,
}: Props) {
  const defs = useMemo(
    () => new Map(p.definitions.map((d) => [d.id, d])),
    [p.definitions],
  );
  const { width: w, height: h } = p.board;
  const gutter = Math.max(w, h) * (mini ? 0.02 : 0.055);
  const vw = (w + gutter * 2) / view.zoom,
    vh = (h + gutter * 2) / view.zoom;
  return (
    <svg
      className="pcb-map"
      data-layer={layer}
      role="img"
      aria-label={label}
      viewBox={[(w - vw) / 2 + view.x, (h - vh) / 2 + view.y, vw, vh].join(" ")}
    >
      <rect className="map-board" width={w} height={h} rx={1} />
      {[4, w - 4].flatMap((x) =>
        [4, h - 4].map((y) => (
          <circle
            key={x + "-" + y}
            className="map-hole"
            cx={x}
            cy={y}
            r={1.6}
          />
        )),
      )}
      {(["B.Cu", "F.Cu"] as const).map((side) =>
        layer !== "all" && layer !== side ? null : (
          <g
            key={side}
            className={side === "B.Cu" ? "map-back" : "map-front"}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {p.traces
              .filter((t) => t.layer === side)
              .map((t) => (
                <polyline
                  key={t.id}
                  points={t.points.map((v) => v.x + "," + v.y).join(" ")}
                  strokeWidth={mini ? Math.max(t.width, w / 220) : t.width}
                >
                  <title>
                    {p.nets.find((n) => n.id === t.netId)?.name} · {side} ·{" "}
                    {t.width} mm
                  </title>
                </polyline>
              ))}
          </g>
        ),
      )}
      {p.vias.map((v) => (
        <g
          key={v.id}
          className="map-pad"
          transform={`translate(${v.position.x} ${v.position.y})`}
        >
          <circle r={v.diameter / 2} />
          <circle className="pad-hole" r={v.drill / 2} />
        </g>
      ))}
      {p.components.map((c) => {
        const d = defs.get(c.definitionId)!;
        const body = bodyBounds(d);
        const mark = silkscreen?.[c.id];
        const a = (c.rotation * Math.PI) / 180;
        return (
          <g
            key={c.id}
            transform={`translate(${c.position.x} ${c.position.y})`}
            className={selected === c.id ? "map-part highlighted" : "map-part"}
            onClick={() => onSelect?.(c.id)}
          >
            <title>
              {c.reference} · {d.name} · {c.rotation}°
            </title>
            <g transform={`rotate(${c.rotation})`}>
              <rect {...body} className="map-body" rx={0.45} />
              {!mini && <AntennaArea definition={d} />}
              {d.pins.map((pin) => {
                const pad = padGeometry(d, pin);
                return layer === "B.Cu" && pad.drill == null ? null : (
                  <g
                    key={pin.id}
                    className="map-pad"
                    transform={`translate(${pin.x} ${pin.y})`}
                  >
                    <PcbLand pad={pad} />
                  </g>
                );
              })}
            </g>
            {!mini && (
              <text
                x={mark ? mark.x * Math.cos(a) - mark.y * Math.sin(a) : 0}
                y={mark ? mark.y * Math.cos(a) + mark.x * Math.sin(a) : 0}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={mark ? 1.75 : 2}
              >
                {c.reference}
              </text>
            )}
          </g>
        );
      })}
      {showWires && (
        <g className="map-links">
          {airwires.map((edge, i) => {
            const a = pinPosition(p, edge.from),
              b = pinPosition(p, edge.to);
            return (
              a &&
              b && (
                <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}>
                  <title>{p.nets.find((n) => n.id === edge.netId)?.name}</title>
                </line>
              )
            );
          })}
        </g>
      )}
      {showWires &&
        !mini &&
        openCopper.map((end, i) =>
          layer === "all" || !end.layer || layer === end.layer ? (
            <CopperMarker
              key={i}
              end={end}
              net={p.nets.find((n) => n.id === end.netId)?.name ?? end.netId}
            />
          ) : null,
        )}
    </svg>
  );
});
