import { useElementSize } from "../../ui/useElementSize";
import { useMemo, useState } from "react";
import { useWorkbench, message } from "../../core/store";
import { call } from "../../core/api";
import { download } from "../../core/download";
import { Icon } from "../../ui/Icon";
import { engineering } from "../../ui/format";
import { labFrozen, useLaboratory } from "./state";
import type { Probe } from "../../../../../packages/contracts";
const colors = Array.from({ length: 8 }, (_, i) => `var(--trace-${i + 1})`);
const quantities: Record<string, string> = {
  current: "Courant",
  voltage: "Tension",
  temperature: "Température",
  power: "Puissance",
  angularVelocity: "Vitesse",
  stateOfCharge: "Charge batterie · %",
};

export function TraceScope() {
  const p = useWorkbench((s) => s.session!.project),
    selected = useWorkbench((s) => s.selected);
  const trace = useLaboratory((s) => s.trace),
    frame = useLaboratory((s) => s.frame),
    recipe = useLaboratory((s) => s.recipe),
    window = useLaboratory((s) => s.window),
    history = useLaboratory((s) => s.history),
    inspect = useLaboratory((s) => s.inspect);
  const [quantity, setQuantity] = useState("current"),
    [positive, setPositive] = useState(p.nets[0]?.id ?? ""),
    [negative, setNegative] = useState(
      p.nets.find((n) => n.name === "GND")?.id ?? "",
    ),
    [differential, setDifferential] = useState(false);
  const [a, setA] = useState<number | null>(null),
    [b, setB] = useState<number | null>(null),
    [exporting, setExporting] = useState(false);
  const frozen = labFrozen(frame),
    c = p.components.find((c) => c.id === selected),
    d = p.definitions.find((d) => d.id === c?.definitionId);
  const addProbe = () => {
    if (!recipe || recipe.probes.length >= 8) return;
    const probe: Probe = differential
      ? { type: "voltage", positive, negative }
      : { type: "component", componentId: selected!, quantity };
    if (!recipe.probes.some((p) => JSON.stringify(p) === JSON.stringify(probe)))
      useLaboratory
        .getState()
        .configure({ ...recipe, probes: [...recipe.probes, probe] });
  };
  const chart = useElementSize();
  const width = Math.max(280, chart.width),
    height = Math.max(150, chart.height);
  const left = 88,
    plotWidth = width - left - 20;
  const channels = useMemo(
    () =>
      (trace?.series ?? []).map((series, i) => {
        let lo = series.minimum,
          hi = series.maximum;
        const pad = Math.max((hi - lo) * 0.12, Math.abs(hi) * 0.025, 1e-6);
        lo -= pad;
        hi += pad;
        const rowHeight = (height - 26) / trace!.series.length;
        const top = i * rowHeight + 12,
          bottom = (i + 1) * rowHeight - 18;
        const x = (time: number) =>
          left +
          ((time - trace!.start) / Math.max(trace!.end - trace!.start, 1e-12)) *
            plotWidth;
        const y = (value: number) =>
          bottom - ((value - lo) / (hi - lo)) * (bottom - top);
        return {
          ...series,
          lo,
          hi,
          top,
          bottom,
          x,
          y,
          path: series.points
            .map(
              (p, j) =>
                `${j ? "L" : "M"}${x(p.time).toFixed(2)},${y(p.value).toFixed(2)}`,
            )
            .join(" "),
        };
      }),
    [trace, height, plotWidth],
  );
  const probeName = (probe: Probe) =>
    probe.type === "component"
      ? `${p.components.find((c) => c.id === probe.componentId)?.reference ?? probe.componentId} · ${quantities[probe.quantity]}`
      : `${p.nets.find((n) => n.id === probe.positive)?.name} − ${p.nets.find((n) => n.id === probe.negative)?.name}`;
  const exportTrace = async (format: "csv" | "vcd") => {
    if (!frame || !trace) return;
    setExporting(true);
    try {
      const result = await call<{ content: string }>("simulationExport", {
        sessionId: frame.sessionId,
        start: trace.start,
        end: trace.end,
        format,
      });
      download(
        `circuit-${frame.revision}.${format}`,
        result.content,
        format === "csv"
          ? "text/csv;charset=utf-8"
          : "text/plain;charset=utf-8",
      );
    } catch (e) {
      useLaboratory.setState({ error: message(e) });
    } finally {
      setExporting(false);
    }
  };
  return (
    <div className="trace-scope">
      <div className="scope-toolbar">
        <label>
          <span className="sr-only">Type de sonde</span>
          <select
            aria-label="Type de sonde"
            value={differential ? "voltage" : "component"}
            onChange={(e) => setDifferential(e.target.value === "voltage")}
          >
            <option value="component">Composant sélectionné</option>
            <option value="voltage">Tension différentielle</option>
          </select>
        </label>
        {differential ? (
          <>
            {[
              [positive, setPositive, "+"],
              [negative, setNegative, "−"],
            ].map(([value, setter, label]) => (
              <select
                key={label as string}
                aria-label={`Réseau ${label}`}
                value={value as string}
                onChange={(e) =>
                  (setter as (s: string) => void)(e.target.value)
                }
              >
                {p.nets.map((n) => (
                  <option key={n.id} value={n.id}>
                    {label as string} {n.name}
                  </option>
                ))}
              </select>
            ))}
          </>
        ) : (
          <select
            aria-label="Grandeur de la sonde"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          >
            {Object.entries(quantities)
              .filter(([q]) => q !== "temperature" || d?.thermal)
              .filter(([q]) => q !== "angularVelocity" || d?.kind === "motor")
              .filter(([q]) => q !== "stateOfCharge" || d?.kind === "battery")
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        )}
        <button
          className="small-button"
          onClick={addProbe}
          disabled={
            !recipe ||
            recipe.probes.length >= 8 ||
            (differential
              ? positive === negative
              : !c || ["mcu", "connector"].includes(d?.kind ?? ""))
          }
        >
          <Icon name="plus" size={14} />
          Sonde
        </button>
        <label className="scope-window">
          Fenêtre{" "}
          <select
            aria-label="Fenêtre temporelle"
            value={window}
            onChange={(e) =>
              useLaboratory.getState().setWindow(+e.target.value)
            }
          >
            {[0.001, 0.01, 0.1, 1, 2, 10, 120].map((v) => (
              <option key={v} value={v}>
                {engineering(v, "s")}
              </option>
            ))}
          </select>
        </label>
        <button
          className="icon-button"
          title="Exporter les points bruts de la fenêtre en CSV"
          aria-label="Exporter CSV"
          disabled={!trace || exporting}
          onClick={() => void exportTrace("csv")}
        >
          <Icon name="download" size={15} />
        </button>
        <button
          className="small-button"
          title="Exporter les signaux réels en VCD"
          disabled={!trace || exporting}
          onClick={() => void exportTrace("vcd")}
        >
          VCD
        </button>
      </div>
      {!!recipe?.probes.length && (
        <div className="probe-list">
          {recipe.probes.map((probe, i) => (
            <span key={JSON.stringify(probe)} style={{ color: colors[i] }}>
              <i style={{ background: colors[i] }} />
              CH{i + 1} · {probeName(probe)}
              {
                <button
                  aria-label={`Retirer la sonde ${i + 1}`}
                  onClick={() =>
                    useLaboratory.getState().configure({
                      ...recipe,
                      probes: recipe.probes.filter((_, j) => j !== i),
                    })
                  }
                >
                  <Icon name="close" size={12} />
                </button>
              }
            </span>
          ))}
        </div>
      )}
      {channels.length ? (
        <>
          <div
            className="trace-chart"
            ref={chart.ref}
            style={{ minHeight: Math.max(150, channels.length * 90 + 26) }}
          >
            <svg
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label="Traces des sondes, cliquer pour le curseur A, Maj pour B"
              onPointerDown={(e) => {
                const r = e.currentTarget.getBoundingClientRect(),
                  t =
                    trace!.start +
                    Math.max(
                      0,
                      Math.min(
                        1,
                        (((e.clientX - r.left) / r.width) * width - left) /
                          plotWidth,
                      ),
                    ) *
                      (trace!.end - trace!.start);
                if (e.shiftKey) setB(t);
                else setA(t);
              }}
            >
              {channels.map((channel, i) => (
                <g key={i}>
                  {[0, 0.5, 1].map((f) => (
                    <g key={f}>
                      <line
                        x1={left}
                        x2={width - 20}
                        y1={channel.top + f * (channel.bottom - channel.top)}
                        y2={channel.top + f * (channel.bottom - channel.top)}
                      />
                      <text
                        x={left - 8}
                        y={channel.top + 4 + f * (channel.bottom - channel.top)}
                        textAnchor="end"
                      >
                        {engineering(
                          channel.hi - f * (channel.hi - channel.lo),
                          channel.unit,
                        )}
                      </text>
                    </g>
                  ))}
                  <path
                    d={channel.path}
                    stroke={colors[i]}
                    fill="none"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                  {[a, b].map(
                    (time, j) =>
                      time !== null &&
                      time >= trace!.start &&
                      time <= trace!.end && (
                        <g key={j}>
                          <line
                            className="trace-cursor"
                            x1={channel.x(time)}
                            x2={channel.x(time)}
                            y1={channel.top - 4}
                            y2={channel.bottom + 4}
                          />
                          <text x={channel.x(time) + 4} y={channel.top + 2}>
                            {j ? "B" : "A"}
                          </text>
                        </g>
                      ),
                  )}
                </g>
              ))}
              {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                <text
                  key={f}
                  x={left + f * plotWidth}
                  y={height - 6}
                  textAnchor="middle"
                >
                  {engineering(
                    trace!.start + f * (trace!.end - trace!.start),
                    "s",
                  )}
                </text>
              ))}
            </svg>
          </div>
          <div className="trace-statistics">
            {channels.map((channel, i) => (
              <span key={i}>
                <strong style={{ color: colors[i] }}>CH{i + 1}</strong> Min{" "}
                {engineering(channel.minimum, channel.unit)} · Max{" "}
                {engineering(channel.maximum, channel.unit)} · Moy{" "}
                {engineering(channel.mean, channel.unit)} · RMS{" "}
                {engineering(channel.rms, channel.unit)}
              </span>
            ))}
            <span>
              Statistiques sur la fenêtre visible
              {a !== null && ` · A ${engineering(a, "s")}`}
              {b !== null && ` · B ${engineering(b, "s")}`}
              {a !== null &&
                b !== null &&
                ` · Δt ${engineering(Math.abs(b - a), "s")} · 1/Δt ${engineering(1 / Math.max(1e-12, Math.abs(b - a)), "Hz")}`}
            </span>
          </div>
          <div className="lab-history">
            <button
              className="small-button"
              disabled={inspect === null}
              onClick={() => useLaboratory.setState({ inspect: null })}
            >
              Revenir au direct
            </button>
            <input
              aria-label="Revoir les dernières mesures sur la carte"
              type="range"
              min="0"
              max={Math.max(0, history.length - 1)}
              value={inspect ?? Math.max(0, history.length - 1)}
              onChange={(e) =>
                useLaboratory.setState({ inspect: +e.target.value })
              }
            />
            <span>
              {inspect === null
                ? "Direct"
                : `Carte à ${engineering(history[inspect]?.time ?? 0, "s")}`}
            </span>
            <button
              className="small-button"
              disabled={!frame}
              onClick={() =>
                useLaboratory
                  .getState()
                  .setWindow(
                    window,
                    Math.max(window, (trace?.end ?? 0) - window / 2),
                  )
              }
            >
              Précédent
            </button>
            <button
              className="small-button"
              disabled={!frame}
              onClick={() => useLaboratory.getState().setWindow(window)}
            >
              Suivre
            </button>
          </div>
        </>
      ) : (
        <div className="lab-empty">
          <Icon name="wave" size={26} />
          <strong>
            {frame
              ? "En attente des premières mesures"
              : "Observez votre circuit en fonctionnement"}
          </strong>
          <span>
            Ajoutez jusqu’à huit sondes puis lancez le laboratoire. Les extrema
            sont conservés lors du zoom.
          </span>
        </div>
      )}
    </div>
  );
}
