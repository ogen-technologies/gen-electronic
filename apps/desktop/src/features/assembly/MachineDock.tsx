import { TraceControls } from "./TraceControls";
import { useState } from "react";
import { useWorkbench } from "../../core/store";
import { useMachineTest } from "./test-state";
import { MachineTest } from "./MachineTest";
import { navigateTabs } from "../../ui/tabs";
export function MachineDock() {
  const report = useMachineTest((s) => s.report),
    cursor = useMachineTest((s) => s.cursor),
    job = useMachineTest((s) => s.job),
    historyRevision = useMachineTest((s) => s.historyRevision),
    p = useWorkbench((s) => s.session!.project),
    a = p.assembly;
  const controls = useWorkbench((s) => s.bottomTab === "controls");
  const error = useMachineTest((s) => s.error);
  const [source, setSource] = useState("");
  const axes =
    a?.parts
      .filter((v) => v.joint)
      .map((v) => ({
        id: "j/" + v.id,
        name: v.name,
        unit: v.joint!.kind === "slider" ? "mm" : "°",
      })) ?? [];
  const wires =
    a?.wires.map((w) => ({ id: "w/" + w.id, name: w.name, unit: "mA" })) ?? [];
  const first = report?.samples[0];
  const cartesian = (a?.plant?.bodies ?? []).flatMap((body) => {
    const part = a?.parts.find((p) => p.id === body.partId);
    return first?.poses[body.partId] && !part?.joint
      ? (["x", "y", "z"] as const).map((k) => ({
          id: "p" + k + "/" + body.partId,
          name: (part?.name ?? body.partId) + " · " + k.toUpperCase(),
          unit: "mm",
        }))
      : [];
  });
  const channels = [
    ...axes.filter(
      (c) => !first || Object.hasOwn(first.positions, c.id.slice(2)),
    ),
    ...cartesian,
    ...Object.keys(first?.signals ?? {}).map((k) => ({
      id: "s/" + k,
      name: k.replace(" (bar)", ""),
      unit: k.endsWith("(bar)") ? "bar" : "contacts",
    })),
    ...wires.filter((w) => !report || first?.wires[w.id.slice(2)]),
    ...Object.keys(first?.electrical ?? {}).flatMap((k) => [
      { id: "v/" + k, name: k, unit: "V" },
      { id: "i/" + k, name: k, unit: "A" },
    ]),
    ...Object.keys(first?.temperatures ?? {}).map((k) => ({
      id: "t/" + k,
      name: k,
      unit: "°C",
    })),
  ];
  const channel = channels.find((v) => v.id === source) ?? channels[0];
  const samples = report?.samples ?? [];
  const values = channel
    ? samples.map((s) => {
        const cut = channel.id.indexOf("/"),
          kind = channel.id.slice(0, cut),
          key = channel.id.slice(cut + 1);
        switch (kind) {
          case "j":
            return s.positions[key];
          case "s":
            return s.signals[key];
          case "t":
            return s.temperatures[key];
          case "v":
            return s.electrical[key]?.voltage;
          case "i":
            return s.electrical[key]?.current;
          case "px":
          case "py":
          case "pz":
            return s.poses[key]?.position[kind[1] as "x" | "y" | "z"];
          default:
            return s.wires[key] && s.wires[key].current * 1000;
        }
      })
    : [];
  const present = values.filter((v) => v !== undefined);
  const lo = Math.min(0, ...present),
    hi = Math.max(lo + 0.001, ...present),
    width = 640,
    height = 90;
  const points = values
    .map((v, i) => {
      if (v === undefined) return "";
      const x = (samples[i]!.time / (report?.duration ?? 1)) * width;
      const y = height - 4 - ((v - lo) / (hi - lo)) * (height - 8);
      return (
        (values[i - 1] === undefined ? "M" : "L") +
        x.toFixed(2) +
        "," +
        y.toFixed(2)
      );
    })
    .join(" ");
  return (
    <section className="machine-dock" aria-label="Instruments du montage">
      <header>
        <div
          className="instrument-tabs"
          role="tablist"
          aria-label="Instruments du montage"
          onKeyDown={navigateTabs}
        >
          {(
            [
              ["scope", "Mesures"],
              ["controls", "Paramètres de l’essai"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-controls="machine-instrument"
              aria-selected={controls === (key === "controls")}
              tabIndex={controls === (key === "controls") ? 0 : -1}
              onClick={() => useWorkbench.setState({ bottomTab: key })}
            >
              {label}
            </button>
          ))}
        </div>
        {!controls && report && channel && (
          <select
            aria-label="Signal du montage"
            value={channel.id}
            onChange={(e) => setSource(e.target.value)}
          >
            {channels.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.unit})
              </option>
            ))}
          </select>
        )}
      </header>
      <div
        id="machine-instrument"
        role="tabpanel"
        className="machine-instrument-content"
      >
        {controls ? (
          <MachineTest p={p} />
        ) : (
          <>
            {error && <p role="alert">{error}</p>}
            {job === null && (
              <TraceControls
                projectKey={p.id + "/" + p.revision + "/" + historyRevision}
                recording={report?.recording}
                channel={channel?.id}
                unit={channel?.unit}
              />
            )}
            {report && channel ? (
              <>
                <div className="machine-plot">
                  <svg
                    viewBox={"0 0 " + width + " " + height}
                    preserveAspectRatio="none"
                    role="img"
                    aria-label={channel.name + " en fonction du temps"}
                  >
                    <path
                      d="M0 4H640 M0 45H640 M0 86H640"
                      stroke="var(--line)"
                    />
                    <path
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="2"
                      vectorEffect="non-scaling-stroke"
                      d={points}
                    />
                    <path
                      d={
                        "M" +
                        (samples[cursor]!.time / report.duration) * width +
                        " 0v90"
                      }
                      stroke="var(--amber)"
                    />
                  </svg>
                </div>
                <div className="plot-values">
                  <span>{(samples[cursor]!.time * 1000).toFixed(1)} ms</span>
                  <strong>
                    {values[cursor] === undefined
                      ? "—"
                      : values[cursor].toFixed(2) + " " + channel.unit}
                  </strong>
                </div>
                <input
                  type="range"
                  aria-label="Curseur de mesure"
                  min={0}
                  max={samples.length - 1}
                  value={cursor}
                  onChange={(e) =>
                    useMachineTest.setState({ cursor: Number(e.target.value) })
                  }
                />
              </>
            ) : (
              <div className="machine-standby">
                <p>
                  {job !== null
                    ? "Calcul du montage en cours…"
                    : report
                      ? "Aucune liaison ni conducteur à mesurer."
                      : "Lancez un essai pour suivre la course des pièces et le courant dans les fils."}
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
