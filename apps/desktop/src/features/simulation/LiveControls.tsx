import { useEffect, useState } from "react";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { NumberField } from "../../ui/NumberField";
import { labFrozen, useLaboratory } from "./state";
import type { SourceWaveform } from "../../../../../packages/contracts";
export function LiveControls({ id }: { id: string | null }) {
  const p = useWorkbench((s) => s.session!.project),
    frame = useLaboratory((s) => s.frame),
    recipe = useLaboratory((s) => s.recipe);
  const c = p.components.find((c) => c.id === id),
    d = p.definitions.find((d) => d.id === c?.definitionId);
  const [fault, setFault] = useState("open"),
    [active, setActive] = useState(false),
    [shape, setShape] = useState("constant");
  const [frequency, setFrequency] = useState(50),
    [level, setLevel] = useState(12),
    [duty, setDuty] = useState(50);
  useEffect(() => {
    setActive(false);
    setLevel(c?.values.voltage ?? 12);
  }, [id]);
  if (!c || !d)
    return (
      <p className="lab-empty">
        Sélectionnez un composant sur la carte pour régler sa valeur ou injecter
        un défaut.
      </p>
    );
  const frozen = labFrozen(frame),
    source = ["source", "source_ac", "current_source"].includes(d.kind);
  const inject = (waveform: SourceWaveform) =>
    void useLaboratory
      .getState()
      .input({ type: "source", componentId: c.id, waveform });
  return (
    <>
      <div className="live-component">
        <strong>
          {c.reference} · {d.name}
        </strong>
        <span>
          {frozen
            ? "Les réglages modifient uniquement cet essai."
            : "Les valeurs du projet définissent le prochain essai."}
        </span>
      </div>
      {d.kind === "mcu" && recipe?.firmware?.mode !== "program" && (
        <div className="lab-control-row">
          <NumberField
            label="PWM du banc"
            unit="%"
            value={(frame?.settings.duty ?? p.simulationSettings.duty) * 100}
            min={0}
            max={100}
            onCommit={(duty) =>
              frozen
                ? void useLaboratory.getState().input({
                    type: "bench",
                    duty: duty / 100,
                    frequency:
                      frame?.settings.frequency ??
                      p.simulationSettings.frequency,
                  })
                : void useWorkbench.getState().command([
                    {
                      type: "setSimulation",
                      settings: { ...p.simulationSettings, duty: duty / 100 },
                    },
                  ])
            }
          />
          <NumberField
            label="Fréquence du banc"
            unit="Hz"
            value={frame?.settings.frequency ?? p.simulationSettings.frequency}
            min={0.1}
            max={10000}
            onCommit={(frequency) =>
              frozen
                ? void useLaboratory.getState().input({
                    type: "bench",
                    duty: frame?.settings.duty ?? p.simulationSettings.duty,
                    frequency,
                  })
                : void useWorkbench.getState().command([
                    {
                      type: "setSimulation",
                      settings: { ...p.simulationSettings, frequency },
                    },
                  ])
            }
          />
        </div>
      )}
      <div className="lab-control-row live-values">
        {d.parameters.slice(0, 5).map((parameter) => (
          <NumberField
            key={`${c.id}-${parameter.key}`}
            label={parameter.label}
            unit={parameter.unit}
            min={parameter.min}
            max={parameter.max}
            value={
              frame?.parameters[c.id]?.[parameter.key] ??
              c.values[parameter.key] ??
              parameter.initial
            }
            onCommit={(value) =>
              frozen
                ? void useLaboratory.getState().input({
                    type: "parameter",
                    componentId: c.id,
                    key: parameter.key,
                    value,
                  })
                : void useWorkbench.getState().command([
                    {
                      type: "setParameter",
                      id: c.id,
                      key: parameter.key,
                      value,
                    },
                  ])
            }
          />
        ))}
        {source && recipe?.physics[c.id] && (
          <NumberField
            label="Limite de courant"
            unit="A"
            min={0.000001}
            max={1000}
            disabled={frozen}
            value={recipe.physics[c.id]!.parameters.currentLimit ?? 10}
            onCommit={(currentLimit) =>
              useLaboratory.getState().configure({
                ...recipe,
                physics: {
                  ...recipe.physics,
                  [c.id]: {
                    ...recipe.physics[c.id]!,
                    parameters: {
                      ...recipe.physics[c.id]!.parameters,
                      currentLimit,
                    },
                  },
                },
              })
            }
          />
        )}
      </div>
      {frozen && d.kind !== "mcu" && d.kind !== "connector" && (
        <div className="lab-control-row">
          <label className="select-field">
            <span>Défaut sur {c.reference}</span>
            <select
              aria-label="Type de défaut"
              disabled={active}
              value={fault}
              onChange={(e) => setFault(e.target.value)}
            >
              <option value="open">Circuit ouvert</option>
              <option value="short">Court-circuit</option>
              {source && <option value="reverse">Polarité inversée</option>}
              {d.kind === "motor" && (
                <option value="stall">Rotor bloqué</option>
              )}
            </select>
          </label>
          <button
            className={active ? "small-button danger-text" : "small-button"}
            onClick={async () => {
              await useLaboratory.getState().input({
                type: "fault",
                componentId: c.id,
                kind: fault,
                enabled: !active,
              });
              if (!useLaboratory.getState().error) setActive(!active);
            }}
          >
            <Icon name="bolt" size={14} />
            {active ? "Retirer le défaut" : "Injecter le défaut"}
          </button>
          {source && (
            <>
              <label className="select-field">
                <span>Générateur</span>
                <select
                  aria-label="Forme d’onde"
                  value={shape}
                  onChange={(e) => setShape(e.target.value)}
                >
                  <option value="constant">Continu</option>
                  <option value="sine">Sinusoïdal</option>
                  <option value="pulse">Impulsions</option>
                </select>
              </label>
              <NumberField
                label={
                  d.kind === "current_source"
                    ? "Courant / amplitude"
                    : "Tension / amplitude"
                }
                unit={d.kind === "current_source" ? "A" : "V"}
                value={level}
                min={-1000}
                max={1000}
                onCommit={setLevel}
              />
              {shape !== "constant" && (
                <NumberField
                  label="Fréquence"
                  unit="Hz"
                  value={frequency}
                  min={0.001}
                  max={100000}
                  onCommit={setFrequency}
                />
              )}{" "}
              {shape === "pulse" && (
                <NumberField
                  label="Rapport cyclique"
                  unit="%"
                  value={duty}
                  min={0}
                  max={100}
                  onCommit={setDuty}
                />
              )}
              <button
                className="small-button"
                onClick={() =>
                  inject(
                    shape === "constant"
                      ? { type: "constant", value: level }
                      : shape === "sine"
                        ? {
                            type: "sine",
                            offset: 0,
                            amplitude: Math.abs(level),
                            frequency,
                            phase: 0,
                          }
                        : {
                            type: "pulse",
                            low: 0,
                            high: level,
                            frequency,
                            duty: duty / 100,
                            rise: 0,
                            fall: 0,
                            delay: frame!.sample.time,
                          },
                  )
                }
              >
                Appliquer le signal
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
