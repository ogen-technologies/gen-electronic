import type { SymbolDefinition } from "../../../../../packages/contracts";
export function SymbolGraphicView({ symbol }: { symbol: SymbolDefinition }) {
  return (
    <g className="symbol-stroke" pointerEvents="none">
      {symbol.graphics.map((g, i) => {
        switch (g.type) {
          case "line":
            return (
              <line
                key={i}
                x1={g.from.x}
                y1={g.from.y}
                x2={g.to.x}
                y2={g.to.y}
              />
            );
          case "rectangle":
            return (
              <rect
                key={i}
                x={Math.min(g.from.x, g.to.x)}
                y={Math.min(g.from.y, g.to.y)}
                width={Math.abs(g.to.x - g.from.x)}
                height={Math.abs(g.to.y - g.from.y)}
              />
            );
          case "circle":
            return (
              <circle key={i} cx={g.center.x} cy={g.center.y} r={g.radius} />
            );
          case "polyline":
            return (
              <polyline
                key={i}
                points={g.points.map((p) => `${p.x},${p.y}`).join(" ")}
              />
            );
        }
      })}
    </g>
  );
}
