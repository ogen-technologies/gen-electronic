import { useEffect, useRef } from "react";
import type {
  PeripheralReading,
  ProjectSnapshot,
  SimulationSample,
} from "../../../../../packages/contracts";
import { drawScreen } from "./screen";
const screenKinds = new Set([
  "lcd_parallel",
  "lcd_i2c",
  "oled_i2c",
  "led_matrix",
  "seven_segment",
]);
function Screen({
  reading,
  kind,
  name,
}: {
  reading: PeripheralReading | undefined;
  kind: string;
  name: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) drawScreen(canvas.current, reading, kind);
  }, [reading, kind]);
  return (
    <figure className="world-screen">
      <figcaption>{name}</figcaption>
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          reading?.text.join(" ").trim() ||
          `${name} : ${reading?.pixels.length ?? 0} pixels ou segments actifs`
        }
      />
      {reading?.text.length ? (
        <pre className="world-lcd-text">{reading.text.join("\n")}</pre>
      ) : (
        <small>
          {reading
            ? `${reading.pixels.length} pixels / segments actifs`
            : "En attente de données"}
        </small>
      )}
    </figure>
  );
}

export function displaysFor(p: ProjectSnapshot) {
  const definitions = new Map(p.definitions.map((d) => [d.id, d]));
  return p.components.flatMap((c) => {
    const d = definitions.get(c.definitionId);
    return d && screenKinds.has(d.kind) ? [{ c, d }] : [];
  });
}
export function WorldDisplays({
  project,
  sample,
}: {
  project: ProjectSnapshot;
  sample?: SimulationSample;
}) {
  return (
    <div className="world-screens" aria-label="Écrans du circuit">
      {displaysFor(project).map(({ c, d }) => (
        <Screen
          key={c.id}
          kind={d.kind}
          name={c.reference + " · " + d.name}
          reading={sample?.world?.devices[c.id]}
        />
      ))}
    </div>
  );
}
