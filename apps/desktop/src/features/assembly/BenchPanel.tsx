import { useEffect, useRef, useState } from "react";
import type {
  MachineSample,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
import { call } from "../../core/api";
import { download } from "../../core/download";
import { NumberField } from "../../ui/NumberField";
import { useMachineTest } from "./test-state";
import { change } from "./commands";
type Status = {
  phase: "idle" | "waiting" | "connected" | "running" | "stopped";
  address?: string;
  late?: number;
  maxLagMs?: number;
  reason?: string;
  sample?: MachineSample;
};
const names = {
  idle: "Hors ligne",
  waiting: "En attente de l’automate",
  connected: "Automate connecté",
  running: "Banc en fonctionnement",
  stopped: "Banc arrêté",
};
export function BenchPanel({ p }: { p: ProjectSnapshot }) {
  const [bind, setBind] = useState("127.0.0.1"),
    [peer, setPeer] = useState("127.0.0.1"),
    [port, setPort] = useState(1502);
  const [status, setStatus] = useState<Status>({ phase: "idle" }),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  const armed = useRef(false),
    mounted = useRef(false);
  const active = ["waiting", "connected", "running"].includes(status.phase);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      useMachineTest.setState({ live: null });
      if (armed.current) {
        armed.current = false;
        void call("hilStop").catch(() => {});
      }
    };
  }, []);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let timeout: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await call<Status>("hilStatus");
        if (disposed) return;
        setStatus(next);
        useMachineTest.setState({
          live: next.phase === "running" ? (next.sample ?? null) : null,
        });
        if (next.phase === "stopped") {
          armed.current = false;
          await call("hilStop");
          useMachineTest.setState((s) => ({
            historyRevision: s.historyRevision + 1,
          }));
          return;
        }
      } catch (e) {
        if (!disposed) setError(String(e));
      }
      if (!disposed) timeout = setTimeout(() => void poll(), 200);
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timeout);
    };
  }, [active]);
  const toggle = async () => {
    setPending(true);
    setError("");
    try {
      if (active) {
        await call("hilStop");
        armed.current = false;
        useMachineTest.setState((s) => ({
          live: null,
          historyRevision: s.historyRevision + 1,
        }));
        setStatus({ phase: "idle" });
      } else {
        const next = await call<Status>("hilStart", {
          bind,
          peer,
          port,
          expectedRevision: p.revision,
        });
        if (!mounted.current) {
          await call("hilStop");
          return;
        }
        armed.current = true;
        setStatus(next);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      if (mounted.current) setPending(false);
    }
  };
  const axes = p.assembly?.plant?.axes ?? [];
  return (
    <details className="plant-settings">
      <summary>Banc connecté · Modbus TCP</summary>
      <p>
        L’automate pilote les actionneurs simulés. Une écriture toutes les deux
        secondes maintient la session.
      </p>
      <label>
        Interface du poste
        <input
          value={bind}
          onChange={(e) => setBind(e.target.value)}
          disabled={active || pending}
        />
      </label>
      <label>
        Adresse de l’automate
        <input
          value={peer}
          onChange={(e) => setPeer(e.target.value)}
          disabled={active || pending}
        />
      </label>
      <NumberField
        label="Port TCP"
        value={port}
        min={1024}
        max={65535}
        onCommit={setPort}
      />
      <div className="plant-step">
        <strong role="status">{names[status.phase]}</strong>
        <button
          disabled={pending || !axes.length}
          onClick={() => void toggle()}
        >
          {active ? "Arrêter le banc" : "Armer le banc"}
        </button>
      </div>
      {status.reason && <p>{status.reason}</p>}
      {error && <p role="alert">{error}</p>}
      {status.phase === "running" && (
        <p>
          Retard maximal {status.maxLagMs?.toFixed(1)} ms · {status.late}{" "}
          échéances dépassées
        </p>
      )}
      <table className="bench-map">
        <caption>Adresses Modbus à partir de zéro</caption>
        <thead>
          <tr>
            <th>Axe</th>
            <th>Consigne</th>
            <th>Position</th>
          </tr>
        </thead>
        <tbody>
          {axes.map((a, i) => (
            <tr key={a.partId}>
              <td>{p.assembly?.parts.find((v) => v.id === a.partId)?.name}</td>
              <td>{i}</td>
              <td>{16 + 3 * i}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        onClick={() =>
          download(
            "entrees-sorties.json",
            JSON.stringify(
              {
                unitId: 1,
                port,
                watchdogMs: 2000,
                scanMs: 20,
                holding: axes.map((a, i) => ({
                  axis: a.partId,
                  address: i,
                  range: [0, 10000],
                })),
                input: axes.map((a, i) => ({
                  axis: a.partId,
                  position: { address: 16 + 3 * i, scale: 0.1 },
                  pressureAB: {
                    addresses: [17 + 3 * i, 18 + 3 * i],
                    scale: 0.001,
                    unit: "bar",
                  },
                })),
              },
              null,
              2,
            ),
            "application/json",
          )
        }
      >
        Exporter la table d’échange
      </button>
    </details>
  );
}
export function RobotTarget({ p }: { p: ProjectSnapshot }) {
  const [values, setValues] = useState([0, 0, 0, 0, 0, 0]);
  const [time, setTime] = useState(1),
    [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  if (!p.assembly?.plant?.robotChain.length) return null;
  return (
    <details className="plant-settings">
      <summary>Pose de l’outil</summary>
      {["X", "Y", "Z", "Rotation X", "Rotation Y", "Rotation Z"].map((n, i) => (
        <NumberField
          label={n}
          key={n}
          value={values[i]!}
          min={i < 3 ? -1e5 : -360}
          max={i < 3 ? 1e5 : 360}
          unit={i < 3 ? "mm" : "°"}
          onCommit={(v) =>
            setValues((old) => old.map((n, j) => (j === i ? v : n)))
          }
        />
      ))}
      <NumberField
        label="Instant"
        unit="s"
        value={time}
        min={0}
        max={3600}
        onCommit={setTime}
      />
      <button
        disabled={working}
        onClick={async () => {
          setError("");
          setWorking(true);
          try {
            const [x, y, z, rx, ry, rz] = values;
            const target = {
              position: { x, y, z },
              rotation: { x: rx, y: ry, z: rz },
            };
            const result = await call<Record<string, number>>(
              "solveRobotPose",
              { target, seed: {} },
            );
            await change((a, latest) => {
              if (latest.revision !== p.revision || !a.plant)
                throw Error("Le montage a changé.");
              a.plant.steps = a.plant.steps.filter(
                (s) => s.time !== time || !(s.partId in result),
              );
              a.plant.steps.push(
                ...Object.entries(result).map(([partId, demand]) => ({
                  partId,
                  time,
                  demand,
                })),
              );
              a.plant.steps.sort((a, b) => a.time - b.time);
            });
          } catch (e) {
            setError(String(e));
          } finally {
            setWorking(false);
          }
        }}
      >
        Ajouter la pose à la séquence
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
