import { terminalChoices } from "./WireEditor";
import { useState } from "react";
import type {
  AssemblyPart,
  MachinePlant,
  PlantAxis,
  PlantDrive,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
import { NumberField } from "../../ui/NumberField";
import { change } from "./commands";
import { origin } from "./model";
const empty = (): MachinePlant => ({
  axes: [],
  bodies: [],
  steps: [],
  robotChain: [],
  toolOffset: origin(),
});
const defaults: Record<PlantDrive["type"], PlantDrive> = {
  servo: { type: "servo", stiffness: 100, damping: 4, maxEffort: 10 },
  cylinder: {
    type: "cylinder",
    boreMm: 16,
    rodMm: 6,
    deadCm3: 2,
    supplyBar: 4,
    orificeMm2: 0.18,
    leakMm2: 0,
  },
  belt: { type: "belt", speedMmS: 65 },
};
const fields: Record<string, [string, string, number, number]> = {
  stiffness: ["Raideur", "SI", 0.001, 1e7],
  damping: ["Amortissement", "SI", 0, 1e5],
  maxEffort: ["Effort maximal", "", 0.001, 1e6],
  boreMm: ["Alésage", "mm", 1, 500],
  rodMm: ["Diamètre de tige", "mm", 0, 500],
  deadCm3: ["Volume mort", "cm³", 0.01, 10000],
  supplyBar: ["Pression d’alimentation", "bar", 0.1, 12],
  orificeMm2: ["Section de passage", "mm²", 0.001, 200],
  leakMm2: ["Fuite équivalente", "mm²", 0, 100],
  speedMmS: ["Vitesse de bande", "mm/s", 0.01, 20000],
};
export function PlantEditor({
  p,
  part,
}: {
  p: ProjectSnapshot;
  part: AssemblyPart;
}) {
  const cfg = p.assembly?.plant;
  const terminals = p.assembly ? terminalChoices(p, p.assembly) : [];
  const axis = cfg?.axes.find((v) => v.partId === part.id),
    body = cfg?.bodies.find((v) => v.partId === part.id);
  const [seconds, setSeconds] = useState(0),
    [percent, setPercent] = useState(100);
  const edit = (fn: (v: MachinePlant) => void) =>
    change((a) => {
      const v = a.plant ?? empty();
      fn(v);
      a.plant = v;
    });
  function setDrive(kind: string) {
    void edit((v) => {
      v.axes = v.axes.filter((a) => a.partId !== part.id);
      v.steps = v.steps.filter((s) => s.partId !== part.id);
      if (v.robotChain.includes(part.id)) v.robotChain = [];
      if (kind !== "none") {
        v.axes.push({
          partId: part.id,
          enablePin: null,
          drive: structuredClone(defaults[kind as PlantDrive["type"]]),
        });
      }
      if (kind === "belt")
        v.bodies = v.bodies.filter((b) => b.partId !== part.id);
    });
  }
  return (
    <details className="plant-settings">
      <summary>Dynamique de la pièce</summary>
      <label>
        <input
          type="checkbox"
          checked={!!body}
          disabled={axis?.drive.type === "belt"}
          onChange={(e) => {
            const yes = e.target.checked;
            void edit((v) => {
              v.bodies = v.bodies.filter((b) => b.partId !== part.id);
              if (yes)
                v.bodies.push({ partId: part.id, massKg: 0.1, friction: 0.55 });
            });
          }}
        />{" "}
        Masse et frottement personnalisés
      </label>
      {body && (
        <>
          <NumberField
            label="Masse"
            unit="kg"
            min={0.0001}
            max={10000}
            value={body.massKg}
            onCommit={(n) =>
              void edit((v) => {
                v.bodies.find((b) => b.partId === part.id)!.massKg = n;
              })
            }
          />
          <NumberField
            label="Coefficient de frottement"
            min={0}
            max={2}
            value={body.friction}
            onCommit={(n) =>
              void edit((v) => {
                v.bodies.find((b) => b.partId === part.id)!.friction = n;
              })
            }
          />
        </>
      )}
      <label>
        Actionneur
        <select
          value={axis?.drive.type ?? "none"}
          onChange={(e) => setDrive(e.target.value)}
        >
          <option value="none">Passif</option>
          {part.joint && <option value="servo">Servocommande</option>}
          {part.joint?.kind === "slider" && (
            <option value="cylinder">Vérin pneumatique</option>
          )}
          {!part.joint && <option value="belt">Bande transporteuse</option>}
        </select>
      </label>
      {axis && (
        <>
          <label>
            Autorisation électrique en co-simulation
            <select
              value={terminals.findIndex(
                (o) =>
                  o.t.instanceId === axis.enablePin?.instanceId &&
                  o.t.componentId === axis.enablePin?.componentId &&
                  o.t.pinId === axis.enablePin?.pinId,
              )}
              onChange={(e) => {
                const pin = terminals[Number(e.target.value)]?.t ?? null;
                void edit((v) => {
                  v.axes.find((a) => a.partId === part.id)!.enablePin = pin;
                });
              }}
            >
              <option value={-1}>Séquence seule</option>
              {terminals.map((o, i) => (
                <option key={i} value={i}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {Object.entries(axis.drive)
            .filter(([k]) => k !== "type")
            .map(([key, value]) => {
              const [label, unit, min, max] = fields[key]!;
              const angular = part.joint?.kind === "pivot";
              const physicalUnit =
                key === "stiffness"
                  ? angular
                    ? "N·m/rad"
                    : "N/m"
                  : key === "damping"
                    ? angular
                      ? "N·m·s/rad"
                      : "N·s/m"
                    : key === "maxEffort"
                      ? angular
                        ? "N·m"
                        : "N"
                      : unit;
              return (
                <NumberField
                  key={key}
                  label={label}
                  unit={physicalUnit}
                  min={min}
                  max={max}
                  value={Number(value)}
                  onCommit={(n) =>
                    void edit((v) => {
                      const target = v.axes.find((a) => a.partId === part.id)!;
                      target.drive = {
                        ...target.drive,
                        [key]: n,
                      } as PlantAxis["drive"];
                    })
                  }
                />
              );
            })}
          <h3>Séquence de commande</h3>
          {cfg?.steps.map(
            (s, i) =>
              s.partId === part.id && (
                <div className="plant-step" key={i}>
                  <span>
                    {s.time} s · {Math.round(s.demand * 100)} %
                  </span>
                  <button
                    aria-label={
                      "Supprimer la consigne à " + s.time + " secondes"
                    }
                    onClick={() =>
                      void edit((v) => {
                        v.steps.splice(i, 1);
                      })
                    }
                  >
                    Retirer
                  </button>
                </div>
              ),
          )}
          <NumberField
            label="Instant"
            unit="s"
            value={seconds}
            min={0}
            max={3600}
            onCommit={setSeconds}
          />
          <NumberField
            label="Consigne"
            unit="%"
            value={percent}
            min={0}
            max={100}
            onCommit={setPercent}
          />
          <button
            onClick={() =>
              void edit((v) => {
                v.steps = v.steps.filter(
                  (s) => s.partId !== part.id || s.time !== seconds,
                );
                v.steps.push({
                  partId: part.id,
                  time: seconds,
                  demand: percent / 100,
                });
                v.steps.sort((a, b) => a.time - b.time);
              })
            }
          >
            Enregistrer la consigne
          </button>
        </>
      )}
      {part.joint?.kind === "pivot" && (
        <button
          onClick={() =>
            void change((a) => {
              let item: AssemblyPart | undefined = a.parts.find(
                (v) => v.id === part.id,
              );
              const chain: string[] = [];
              while (item?.joint?.kind === "pivot" && chain.length < 6) {
                chain.unshift(item.id);
                const parent: string | null = item.parentId;
                item = a.parts.find((v) => v.id === parent);
              }
              if (chain.length !== 6)
                throw Error("Sélectionnez le dernier de six pivots en série.");
              const model = a.plant ?? empty();
              model.robotChain = chain;
              model.toolOffset = {
                x: 0,
                y: 0,
                z: part.features.at(-1)?.depth ?? 0,
              };
              a.plant = model;
            })
          }
        >
          Définir la chaîne du bras
        </button>
      )}
    </details>
  );
}
