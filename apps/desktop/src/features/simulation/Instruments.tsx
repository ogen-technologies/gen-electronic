import { boardKey } from "../../core/api";
import { evidenceLabel } from "../../core/qualification";
import { useElementSize } from "../../ui/useElementSize";
import { navigateTabs } from "../../ui/tabs";
import { useEffect, useRef, useState, useMemo } from "react";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { decimal, engineering } from "../../ui/format";
import { NumberField } from "../../ui/NumberField";
import { StudyPanel } from "../studies/StudyPanel";
import { useStudy } from "../studies/state";

type Measure =
  | "current"
  | "voltage"
  | "temperature"
  | "power"
  | "angularVelocity"
  | "stateOfCharge";
export function Instruments() {
  const p = useWorkbench((s) => s.session!.project),
    run = useWorkbench((s) => s.runBoardId === boardKey(s.session?.project) ? s.run : null),
    selected = useWorkbench((s) => s.selected),
    cursor = useWorkbench((s) => s.cursor),
    playing = useWorkbench((s) => s.playing),
    bottomTab = useWorkbench((s) => s.bottomTab),
    busy = useWorkbench((s) => s.busy);
  const plotSize = useElementSize();
  const tab = bottomTab === "controls" || bottomTab === "displays" ? "scope" : bottomTab;
  const [measure, setMeasure] = useState<Measure>("current"),
    [showSettings, setShowSettings] = useState(false);
  const study = useStudy((s) => s.result);
  const selectedPart = p.components.find((c) => c.id === selected);
  const id = selected ?? "load";
  const current = run?.revision === p.revision;
  const samples = run?.samples ?? [];
  const unit = {
      current: "A",
      voltage: "V",
      temperature: "°C",
      power: "W",
      angularVelocity: "rad/s",
      stateOfCharge: "%",
    }[measure],
    color = measure === "temperature" ? "var(--amber)" : "var(--accent)";
  const {
    path,
    values,
    valid,
    low,
    high,
    W,
    H,
    left,
    right,
    top,
    bottom,
    x,
    y,
  } = useMemo(() => {
    const values = samples.map((s) =>
      measure === "temperature" &&
      s.readings[id] &&
      !s.readings[id]!.thermalAvailable
        ? null
        : measure === "stateOfCharge"
          ? s.readings[id]?.stateOfCharge != null
            ? s.readings[id]!.stateOfCharge! * 100
            : null
          : (s.readings[id]?.[measure] ?? null),
    );
    const valid = values.filter(
      (v): v is number => v !== null && Number.isFinite(v),
    );
    let low = valid.length ? Math.min(...valid) : 0,
      high = valid.length ? Math.max(...valid) : 1;
    if (high - low < 0.001) {
      high += Math.max(0.001, Math.abs(high) * 0.2);
      low -= Math.max(0.001, Math.abs(low) * 0.2);
    }
    const pad = (high - low) * 0.18;
    low -= pad;
    high += pad;
    const W = Math.max(280, plotSize.width),
      H = Math.max(150, plotSize.height),
      left = 74,
      right = 16,
      top = 10,
      bottom = 24;
    const x = (i: number) =>
        left +
        ((samples[i]?.time ?? 0) /
          Math.max(1e-12, run?.duration ?? p.simulationSettings.duration)) *
          (W - left - right),
      y = (v: number) =>
        H - bottom - ((v - low) / (high - low)) * (H - top - bottom);
    const path = values
      .map((v, i) =>
        v === null
          ? ""
          : `${i === 0 || values[i - 1] === null ? "M" : "L"}${x(i).toFixed(2)},${y(v).toFixed(2)}`,
      )
      .join(" ");
    return {
      path,
      values,
      valid,
      low,
      high,
      W,
      H,
      left,
      right,
      top,
      bottom,
      x,
      y,
    };
  }, [
    run,
    id,
    measure,
    p.simulationSettings.duration,
    plotSize.width,
    plotSize.height,
  ]);
  const playRef = useRef({ time: 0, index: 0 });
  useEffect(() => {
    if (!playing || !run) return;
    let frame = 0;
    playRef.current = { time: performance.now(), index: cursor };
    const duration = Math.min(12, Math.max(2, run.duration)) * 1000;
    const tick = (now: number) => {
      const target =
        (run.samples[playRef.current.index]?.time ?? 0) +
        ((now - playRef.current.time) / duration) * run.duration;
      let low = playRef.current.index,
        high = run.samples.length - 1;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (run.samples[mid]!.time < target) low = mid + 1;
        else high = mid;
      }
      const index = low;
      useWorkbench.setState({
        cursor: index,
        playing: index < run.samples.length - 1,
      });
      if (index < run.samples.length - 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, run]);
  const settings = p.simulationSettings;
  const update = (patch: Partial<typeof settings>) =>
    void useWorkbench
      .getState()
      .command([
        { type: "setSimulation", settings: { ...settings, ...patch } },
      ]);
  return (
    <section className="instruments" aria-label="Analyses de simulation">
      <div className="instrument-top">
        <div
          className="instrument-tabs"
          role="tablist"
          aria-label="Instruments des analyses"
          onKeyDown={navigateTabs}
        >
          <button
            tabIndex={tab === "scope" ? 0 : -1}
            role="tab"
            aria-selected={tab === "scope"}
            aria-controls="analysis-content"
            className={tab === "scope" ? "active" : ""}
            onClick={() => useWorkbench.setState({ bottomTab: "scope" })}
          >
            <Icon name="wave" size={16} />
            Oscilloscope
          </button>
          <button
            tabIndex={tab === "studies" ? 0 : -1}
            role="tab"
            aria-selected={tab === "studies"}
            aria-controls="analysis-content"
            className={tab === "studies" ? "active" : ""}
            onClick={() => useWorkbench.setState({ bottomTab: "studies" })}
          >
            <Icon name="chart" size={15} />
            Études
          </button>
          <button
            tabIndex={tab === "events" ? 0 : -1}
            role="tab"
            aria-selected={tab === "events"}
            aria-controls="analysis-content"
            className={tab === "events" ? "active" : ""}
            onClick={() => useWorkbench.setState({ bottomTab: "events" })}
          >
            <Icon name="bolt" size={15} />
            Événements
            {run?.events.length ? (
              <span className="count">{run.events.length}</span>
            ) : null}
          </button>
        </div>
        <div className="instrument-actions">
          <span
            className={`analysis-status ${(tab === "studies" ? study?.revision === p.revision : current) ? "valid" : ""}`}
            data-testid="simulation-status"
          >
            <i />
            {busy
              ? `${busy.label}…`
              : tab === "studies"
                ? study
                  ? study.revision === p.revision
                    ? "Étude disponible"
                    : "Étude à recalculer"
                  : "Prêt à comparer"
                : run
                  ? current
                    ? "Analyse disponible"
                    : "Analyse à recalculer"
                  : "Prêt à simuler"}
          </span>
          <button
            className={showSettings ? "icon-button active" : "icon-button"}
            aria-label="Paramètres de simulation"
            onClick={() => {
              if (tab === "studies") {
                useWorkbench.setState({ bottomTab: "scope" });
                setShowSettings(true);
              } else setShowSettings((v) => !v);
            }}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </div>
      <div
        className={`instrument-content ${tab === "scope" ? "scope-content" : ""}`}
        role="tabpanel"
        id="analysis-content"
        aria-label={
          tab === "scope"
            ? "Oscilloscope"
            : tab === "studies"
              ? "Études"
              : "Événements"
        }
      >
        {showSettings && tab !== "studies" && (
          <div className="simulation-settings">
            <NumberField
              label="Durée"
              value={settings.duration}
              unit="s"
              min={0.001}
              max={3600}
              onCommit={(duration) => update({ duration })}
            />
            <NumberField
              label="Ambiante"
              value={settings.ambient}
              unit="°C"
              min={-40}
              max={125}
              onCommit={(ambient) => update({ ambient })}
            />
            <NumberField
              label="PWM du banc"
              value={Math.round(settings.duty * 100)}
              unit="%"
              min={0}
              max={100}
              onCommit={(duty) => update({ duty: duty / 100 })}
            />
            <NumberField
              label="Pas maximal (0 = auto)"
              value={settings.maxTimeStep ?? 0}
              unit="s"
              min={0}
              max={0.1}
              onCommit={(value) =>
                update({ maxTimeStep: value === 0 ? null : value })
              }
            />
            <NumberField
              label="Fréquence PWM"
              value={settings.frequency}
              unit="Hz"
              min={0.1}
              max={10000}
              onCommit={(frequency) => update({ frequency })}
            />
            <label className="select-field">
              <span>Scénario</span>
              <select
                aria-label="Scénario"
                value={settings.fault}
                onChange={(e) => update({ fault: e.target.value })}
              >
                <option value="none">Fonctionnement normal</option>
                <option value="short">Court-circuit de la charge</option>
                <option value="reverse">Polarité inversée</option>
                <option value="stall">Rotor bloqué (moteur DC)</option>
              </select>
            </label>
          </div>
        )}
        {tab === "studies" ? (
          <StudyPanel />
        ) : tab === "scope" ? (
          <>
            <div className="scope-toolbar">
              <span className="probe-label">
                <i style={{ background: color }} />
                {selectedPart
                  ? `${selectedPart.reference} · ${p.definitions.find((d) => d.id === selectedPart.definitionId)?.name}`
                  : "Sélectionnez un composant"}
                {selectedPart && run && <small>Modèle {evidenceLabel(run.qualification?.[id]?.[measure === "temperature" ? "thermal" : measure === "angularVelocity" ? "mechanical" : "electrical"]).toLocaleLowerCase("fr")}</small>}
              </span>
              <select
                aria-label="Grandeur mesurée"
                value={measure}
                onChange={(e) => setMeasure(e.target.value as Measure)}
              >
                <option value="current">Courant · A</option>
                <option value="stateOfCharge">Charge batterie · %</option>
                <option value="voltage">Tension · V</option>
                <option value="power">Dissipation · W</option>
                <option value="temperature">Température · °C</option>
                <option value="angularVelocity">
                  Vitesse de rotation · rad/s
                </option>
              </select>
              <b className="probe-value" style={{ color }}>
                {values[cursor] != null
                  ? engineering(values[cursor]!, unit, 3)
                  : "—"}
              </b>
            </div>
            <div className="scope-plot" ref={plotSize.ref}>
              <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label={`Courbe de ${measure} pour ${selectedPart?.reference ?? "le composant sélectionné"}`}
              >
                <defs>
                  <linearGradient id="trace-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop stopColor={color} stopOpacity=".13" />
                    <stop offset="1" stopColor={color} stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                  <g key={t}>
                    <line
                      x1={left}
                      y1={top + t * (H - top - bottom)}
                      x2={W - right}
                      y2={top + t * (H - top - bottom)}
                    />
                    <text
                      x={left - 8}
                      y={top + t * (H - top - bottom) + 3}
                      textAnchor="end"
                    >
                      {engineering(high - t * (high - low), unit)}
                    </text>
                  </g>
                ))}
                {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => (
                  <g key={t}>
                    <line
                      x1={left + t * (W - left - right)}
                      y1={top}
                      x2={left + t * (W - left - right)}
                      y2={H - bottom}
                    />
                    <text
                      x={left + t * (W - left - right)}
                      y={H - 5}
                      textAnchor="middle"
                    >
                      {decimal(t * (run?.duration ?? settings.duration))} s
                    </text>
                  </g>
                ))}
                {valid.length > 0 && (
                  <>
                    <path
                      d={`${path} L${W - right},${H - bottom} L${left},${H - bottom} Z`}
                      fill="url(#trace-fill)"
                      stroke="none"
                    />
                    <path
                      d={path}
                      fill="none"
                      stroke={color}
                      strokeWidth="1.6"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      className="time-cursor"
                      x1={x(cursor)}
                      x2={x(cursor)}
                      y1={top}
                      y2={H - bottom}
                    />
                    {values[cursor] != null && (
                      <circle
                        cx={x(cursor)}
                        cy={y(values[cursor]!)}
                        r="3.2"
                        fill={color}
                      />
                    )}
                  </>
                )}
              </svg>
              {valid.length === 0 && (
                <div className="scope-empty">
                  <Icon name="wave" size={26} />
                  <span>
                    {run
                      ? "Pas de mesure disponible pour ce composant."
                      : "Votre circuit, en chiffres."}
                  </span>
                  <small>
                    {run
                      ? "Choisissez une autre sonde ou une autre grandeur."
                      : "Lancez une simulation pour observer les signaux."}
                  </small>
                </div>
              )}
            </div>
            <div className="playback">
              <button
                className="icon-button"
                disabled={!run}
                title={playing ? "Pause" : "Relire l’expérience"}
                onClick={() =>
                  useWorkbench.setState({
                    playing: !playing,
                    cursor: cursor >= samples.length - 1 ? 0 : cursor,
                  })
                }
              >
                <Icon name={playing ? "pause" : "play"} size={14} />
              </button>
              <span>
                {decimal(samples[cursor]?.time ?? 0, 2)}{" "}
                <small>/ {run?.duration ?? settings.duration} s</small>
              </span>
              <input
                aria-label="Temps de simulation"
                type="range"
                min="0"
                max={Math.max(1, samples.length - 1)}
                value={cursor}
                disabled={!run}
                onChange={(e) =>
                  useWorkbench.setState({
                    cursor: Number(e.target.value),
                    playing: false,
                  })
                }
              />
              <span className="model-caption">
                {run?.engine === "ngspice"
                  ? "SPICE · électrique seul"
                  : "Modèle fonctionnel · thermique estimée"}
              </span>
            </div>
          </>
        ) : (
          <div className="events-list">
            {run?.events.length ? (
              run.events.map((event, i) => (
                <button
                  key={i}
                  onClick={() => {
                    const index = run.samples.findIndex(
                      (s) => s.time >= event.time,
                    );
                    useWorkbench.setState({
                      selected: event.componentId,
                      cursor: Math.max(0, index),
                      playing: false,
                    });
                  }}
                >
                  <span>{decimal(event.time, 3)} s</span>
                  <Icon name="warning" size={16} />
                  <p>{event.message}</p>
                  <Icon name="chevron" size={14} />
                </button>
              ))
            ) : (
              <div className="empty-small">
                <Icon name="check" size={23} />
                <p>
                  {run
                    ? "Aucune défaillance déclenchée dans cette analyse."
                    : "Les événements apparaîtront après une simulation."}
                </p>
              </div>
            )}
            {run?.warnings.map((w, i) => (
              <div className="simulation-note" key={i}>
                <Icon name="info" size={14} />
                <p>{w}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
