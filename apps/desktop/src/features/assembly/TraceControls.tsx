import { useEffect, useRef, useState } from "react";
import { change } from "./commands";
import { useWorkbench } from "../../core/store";
import { evidenceDetails } from "../../core/qualification";
import type {
  MachineReport,
  ModelEvidence,
} from "../../../../../packages/contracts";
import { call } from "../../core/api";
import { download } from "../../core/download";
import { useMachineTest } from "./test-state";
import { readMeasurements, compareMeasurements } from "./measurements";
type Saved = {
  id: string;
  conditions: { mode: string; duration: number };
  sampleCount: number;
};
export function TraceControls({
  projectKey,
  recording,
  channel,
  unit,
}: {
  projectKey: string;
  recording?: string;
  channel?: string;
  unit?: string;
}) {
  const [saved, setSaved] = useState<Saved[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [manifest, setManifest] = useState<{
    modelRevision: string;
    caseId: string;
    conditions: { duration: number; mode: string };
  } | null>(null);
  const caseKey =
    channel && manifest?.caseId ? channel + "@" + manifest.caseId : "";
  const current = useWorkbench(
    (s) => s.session?.project.assembly?.qualification?.[caseKey],
  );
  const context = [projectKey, recording, channel].join("|");
  const comparing = useRef(context);
  comparing.current = context;
  const [candidate, setCandidate] = useState<ModelEvidence | null>(null),
    [conditions, setConditions] = useState("");
  useEffect(() => {
    let alive = true;
    setManifest(null);
    setCandidate(null);
    setConditions("");
    if (recording)
      void call<{ manifest: NonNullable<typeof manifest> }>("machineTrace", {
        recording,
        count: 1,
      })
        .then((r) => {
          if (alive) setManifest(r.manifest);
        })
        .catch((e) => {
          if (alive) setMessage(String(e));
        });
    return () => {
      alive = false;
    };
  }, [recording, channel, projectKey]);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    setMessage("");
    setSaved([]);
    void call<Saved[]>("machineRecordings")
      .then((r) => {
        if (active) setSaved(r);
      })
      .catch((e) => {
        if (active) setMessage(String(e));
      });
    return () => {
      active = false;
    };
  }, [projectKey, recording]);
  useEffect(() => {
    setMessage("");
  }, [channel]);
  async function task(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const signal = () => call<string>("machineChannel", { recording, channel });
  return (
    <div className="trace-controls">
      {saved.length > 0 && (
        <select
          aria-label="Rouvrir un essai du projet"
          disabled={busy}
          value={recording ?? ""}
          onChange={(e) => {
            const id = e.target.value;
            if (id)
              void task(async () => {
                const report = await call<MachineReport>("machineReopen", {
                  recording: id,
                });
                useMachineTest.setState({ report, cursor: 0, error: "" });
              });
          }}
        >
          <option value="">Essais enregistrés</option>
          {saved.map((v, i) => (
            <option key={v.id} value={v.id}>
              {v.conditions.mode === "mechanical"
                ? "Mécanique"
                : v.conditions.mode === "hil"
                  ? "Automate"
                  : "Co-simulation"}{" "}
              · {v.conditions.duration.toFixed(2)} s · {v.id.slice(4)}
              {i === 0 ? " (dernier)" : ""}
            </option>
          ))}
        </select>
      )}
      {recording && channel && (
        <>
          <button
            disabled={busy}
            onClick={() =>
              void task(async () => {
                await download(
                  recording + "-" + channel.replace(/[^\w-]+/g, "_") + ".csv",
                  await signal(),
                  "text/csv",
                );
              })
            }
          >
            Exporter le signal
          </button>
          <button
            disabled={busy}
            title={"CSV time_s,value · valeurs en " + unit}
            onClick={() => file.current?.click()}
          >
            Comparer une mesure
          </button>
          <input
            ref={file}
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f)
                void task(async () => {
                  if (f.size > 10_000_000) throw Error("CSV limité à 10 Mo.");
                  const raw = await f.arrayBuffer();
                  const measurements = readMeasurements(
                    new TextDecoder().decode(raw),
                  );
                  const r = compareMeasurements(
                    readMeasurements(await signal()),
                    measurements,
                  );
                  if (comparing.current !== context) return;
                  if (manifest?.modelRevision && unit) {
                    const hash = Array.from(
                      new Uint8Array(
                        await crypto.subtle.digest("SHA-256", raw),
                      ),
                      (v) => v.toString(16).padStart(2, "0"),
                    ).join("");
                    const range = measurements.reduce(
                      (r, v) => ({
                        minimum: Math.min(r.minimum, v.value),
                        maximum: Math.max(r.maximum, v.value),
                      }),
                      { minimum: Infinity, maximum: -Infinity },
                    );
                    if (comparing.current !== context) return;
                    setCandidate({
                      level: "measured",
                      reference: f.name.slice(0, 160) + " · SHA-256 " + hash,
                      modelRevision: manifest.modelRevision,
                      unit,
                      range,
                      conditions: "",
                      parameters: {},
                      maximumError: r.maximum,
                    });
                  }
                  setMessage(
                    f.name +
                      " · " +
                      r.count +
                      " mesures · erreur RMS " +
                      r.rmse.toPrecision(3) +
                      " " +
                      unit +
                      " · écart maximal " +
                      r.maximum.toPrecision(3) +
                      " " +
                      unit,
                  );
                });
            }}
          />
        </>
      )}
      {recording && channel && manifest && (
        <small>
          Modèle du signal ·{" "}
          {current?.modelRevision === manifest.modelRevision
            ? (current.level === "measured" ? "Mesuré" : "Documenté") +
              " · " +
              evidenceDetails(current)
            : current
              ? "Estimé · hors qualification"
              : "Estimé"}
        </small>
      )}
      {candidate && channel && manifest && (
        <label>
          Conditions de mesure
          <input
            value={conditions}
            maxLength={320}
            onChange={(e) => setConditions(e.target.value)}
            placeholder="Instrument, alimentation et charge"
          />
          <button
            disabled={!conditions.trim() || busy}
            onClick={() =>
              void task(async () => {
                const e = {
                  ...candidate,
                  conditions:
                    conditions.trim() +
                    " · " +
                    manifest.conditions.mode +
                    " · " +
                    manifest.conditions.duration +
                    " s",
                };
                await change((a) => {
                  a.qualification = { ...a.qualification, [caseKey]: e };
                });
                setCandidate(null);
              })
            }
          >
            Associer la mesure au signal
          </button>
        </label>
      )}
      {message && <output aria-live="polite">{message}</output>}
    </div>
  );
}
