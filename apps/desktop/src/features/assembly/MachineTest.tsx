import { BenchPanel, RobotTarget } from "./BenchPanel";
import { useEffect, useState } from "react";
import type { ProjectSnapshot } from "../../../../../packages/contracts";
import { NumberField } from "../../ui/NumberField";
import {
  defaultTestSettings,
  startConfiguredTest,
  stopTest,
  useMachineTest,
} from "./test-state";
import { chooseSimulation } from "../simulation/workflow";
import { labFrozen, useLaboratory } from "../simulation/state";
import { useWorkbench } from "../../core/store";
export function MachineTest({ p }: { p: ProjectSnapshot }) {
  const { job, report, error, cursor, settings } = useMachineTest();
  const config = settings ?? defaultTestSettings(!!p.assembly?.plant);
  const { duration, mechanicalOnly, fault } = config;
  const update = (patch: Partial<typeof config>) =>
    useMachineTest.setState({ settings: { ...config, ...patch } });
  const [playing, setPlaying] = useState(false);
  const labBusy = useLaboratory((s) => s.pending || labFrozen(s.frame));
  const editing = useWorkbench((s) => s.pending || !!s.busy);
  const sample = report?.samples[cursor],
    a = p.assembly;
  useEffect(() => {
    if (!playing || !report) return;
    const start = performance.now(),
      offset = report.samples[useMachineTest.getState().cursor]?.time ?? 0;
    const id = window.setInterval(() => {
      const time = offset + (performance.now() - start) / 1000;
      const index = report.samples.findIndex((s) => s.time >= time);
      useMachineTest.setState({
        cursor: index < 0 ? report.samples.length - 1 : index,
      });
      if (index < 0) setPlaying(false);
    }, 30);
    return () => window.clearInterval(id);
  }, [playing, report]);
  return (
    <>
      <h3>Essai du montage</h3>
      <p>
        Les cartes partagent le faisceau et l’horloge de simulation. Chaque
        ESP32 exécute le programme de son exemplaire.
      </p>
      {a?.plant && (
        <label>
          Calcul
          <select
            disabled={job !== null}
            value={mechanicalOnly ? "mechanical" : "coupled"}
            onChange={(e) =>
              update({
                mechanicalOnly: e.target.value === "mechanical",
                fault: "normal",
              })
            }
          >
            <option value="mechanical">Mécanismes et séquence</option>
            <option value="coupled">Cartes, firmware et mécanismes</option>
          </select>
        </label>
      )}
      <NumberField
        label="Durée virtuelle"
        unit="s"
        min={0.02}
        max={3600}
        value={duration}
        onCommit={(duration) => update({ duration })}
      />
      <label>
        Conditions d’essai
        <select
          disabled={job !== null}
          value={fault}
          onChange={(e) => update({ fault: e.target.value })}
        >
          <option value="normal">Fonctionnement normal</option>
          <option value="blocked">Mécanismes bloqués</option>
          {!mechanicalOnly &&
            a?.wires.map((w) => (
              <option key={w.id} value={"wire/" + w.id}>
                Débrancher {w.name}
              </option>
            ))}
        </select>
      </label>
      {job === null ? (
        <button
          className="test-start"
          disabled={!a || labBusy || editing}
          onClick={() => {
            setPlaying(false);
            void chooseSimulation("assembly");
            void startConfiguredTest();
          }}
        >
          Lancer l’essai
        </button>
      ) : (
        <>
          <p role="status">Préparation des programmes et calcul du montage…</p>
          <button onClick={stopTest}>Annuler l’essai</button>
        </>
      )}
      {!a && (
        <p>
          Ajoutez une carte, une pièce ou un conducteur pour enregistrer le
          montage.
        </p>
      )}
      {a?.plant && (
        <>
          <RobotTarget p={p} />
          <BenchPanel p={p} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {sample && report && (
        <>
          {report.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
          <h3>Relecture · {(sample.time * 1000).toFixed(0)} ms</h3>
          <input
            aria-label="Instant du montage"
            type="range"
            min={0}
            max={report.samples.length - 1}
            value={cursor}
            onChange={(e) => {
              setPlaying(false);
              useMachineTest.setState({ cursor: Number(e.target.value) });
            }}
          />
          <button
            onClick={() => {
              if (cursor === report.samples.length - 1)
                useMachineTest.setState({ cursor: 0 });
              setPlaying((v) => !v);
            }}
          >
            {playing ? "Pause" : "Lire dans la scène"}
          </button>
          {a?.parts
            .filter((v) => v.joint)
            .map((v) => (
              <div key={v.id}>
                {v.name} · {(sample.positions[v.id] ?? 0).toFixed(2)}{" "}
                {v.joint?.kind === "slider" ? "mm" : "°"}
              </div>
            ))}
          <details open>
            <summary>Bus RS-485 · {report.frames.length} trames</summary>
            <p>
              UART2 · 19 200 bauds · 8E1 · {report.dropped} octets sans
              destinataire
            </p>
            <ol className="bus-monitor">
              {report.frames.map((f, i) => (
                <li key={i}>
                  <strong>
                    {(1000 * f.time).toFixed(1)} ms ·{" "}
                    {a?.mounts.find((m) => m.id === f.instance)?.name}
                  </strong>
                  <code>
                    {f.bytes
                      .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
                      .join(" ")}
                  </code>
                  <small>
                    CRC {f.crc ? "valide" : "invalide"} · {f.delivered}/
                    {f.bytes.length} transmis
                  </small>
                </li>
              ))}
            </ol>
          </details>
          <details>
            <summary>Mesures du faisceau</summary>
            {a?.wires.map((w) => {
              const v = sample.wires[w.id];
              return (
                <p key={w.id}>
                  {w.name} ·{" "}
                  {v
                    ? [
                        (v.current * 1000).toFixed(2) + " mA",
                        (v.drop * 1000).toFixed(2) + " mV",
                        (v.loss * 1000).toFixed(3) + " mW",
                      ].join(" · ")
                    : "débranché"}
                </p>
              );
            })}
          </details>
          <details>
            <summary>Températures</summary>
            {Object.entries(sample.temperatures).map(([key, temp]) => (
              <p key={key}>
                {key} · {temp.toFixed(2)} °C
              </p>
            ))}
          </details>
          {Object.entries(report.consoles).map(([id, c]) => (
            <details key={id}>
              <summary>
                Console · {a?.mounts.find((v) => v.id === c.instance)?.name}
              </summary>
              <pre>{c.text || "Aucun message UART0."}</pre>
            </details>
          ))}
        </>
      )}
      {a?.parts.some(v => v.id === "carriage" && v.joint?.kind === "slider") && <small>
        Glissière entraînée par un pignon de rayon 5 mm. Le modèle RS-485
        transporte les octets UART, avec contrôle du câblage et de la direction.
      </small>}
    </>
  );
}
