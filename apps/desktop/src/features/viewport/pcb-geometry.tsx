import type {
  ComponentDefinition,
  OpenCopper,
  PadGeometry,
} from "../../../../../packages/contracts";
import { antennaBounds } from "./footprint";
export { padGeometry, bodyBounds } from "./footprint";

export function CopperMarker({
  end,
  net,
  onSelect,
}: {
  end: OpenCopper;
  net: string;
  onSelect?: () => void;
}) {
  const reason = end.via
    ? end.layer
      ? "Face libre du via"
      : "Via isolé"
    : "Extrémité de piste libre";
  return (
    <g
      className="pcb-copper-marker"
      transform={`translate(${end.position.x} ${end.position.y})`}
      pointerEvents={onSelect ? "all" : "none"}
      onClick={onSelect}
    >
      <title>{[net, reason, end.layer].filter(Boolean).join(" · ")}</title>
      <circle r={1.25} strokeWidth={0.65} stroke="#171e2b" />
      <circle r={1.25} strokeWidth={0.36} stroke="#ff9d58" />
    </g>
  );
}

export function AntennaArea({
  definition,
}: {
  definition: ComponentDefinition;
}) {
  const bounds = antennaBounds(definition);
  if (!bounds) return null;
  return (
    <g className="pcb-antenna" transform={`translate(${bounds.x} ${bounds.y})`}>
      <title>Antenne · Zone sans cuivre sur les deux faces</title>
      <rect width={bounds.width} height={bounds.height} />
      <path d="M0 4 4 0M0 8 8 0M2 10 12 0M6 10 16 0M10 10 18 2M14 10 18 6" />
    </g>
  );
}

export function PcbLand({ pad }: { pad: PadGeometry }) {
  return (
    <>
      {pad.shape === "circle" ? (
        <circle r={pad.width / 2} />
      ) : (
        <rect
          x={-pad.width / 2}
          y={-pad.height / 2}
          width={pad.width}
          height={pad.height}
          rx={pad.shape === "oval" ? Math.min(pad.width, pad.height) / 2 : 0}
        />
      )}
      {pad.drill != null && <circle r={pad.drill / 2} className="pad-hole" />}
    </>
  );
}
