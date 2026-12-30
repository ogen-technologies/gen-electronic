import { boardKey } from "../../core/api";
import { enterBoard } from "../assembly/state";
import { displaysFor, WorldDisplays } from "../world/WorldDisplays";
import { navigateTabs } from "../../ui/tabs";
import { useEffect } from "react";
import { useWorkbench, toast } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { engineering, decimal } from "../../ui/format";
import { StudyPanel } from "../studies/StudyPanel";
import { NumberField } from "../../ui/NumberField";
import { labFrozen, useLaboratory } from "./state";
import { LiveControls } from "./LiveControls";
import { TraceScope } from "./TraceScope";
import { PhysicsProfiles } from "./PhysicsProfiles";
export function Laboratory() {
  const p = useWorkbench((s) => s.session!.project),
    selected = useWorkbench((s) => s.selected);
  const frame = useLaboratory((s) => s.frame),
    recipe = useLaboratory((s) => s.recipe),
    error = useLaboratory((s) => s.error),
    pending = useLaboratory((s) => s.pending);
  const sourceBoard = useLaboratory((s) => s.sourceBoard),
    sourceName = useLaboratory((s) => s.sourceName);
  const sample = useLaboratory((s) =>
    s.inspect === null ? s.frame?.sample : s.history[s.inspect],
  );
  const requested = useWorkbench((s) => s.bottomTab);
  const hasDisplays = displaysFor(p).length > 0;
  const tab = requested === "displays" && !hasDisplays ? "scope" : requested;
  const elsewhere = sourceBoard !== null && sourceBoard !== boardKey(p);
  useEffect(() => {
    if (!useLaboratory.getState().frame) void useLaboratory.getState().load();
  }, [p.id, p.revision, p.assembly?.active]);
  const frozen = labFrozen(frame),
    running = frame?.status === "running" || frame?.status === "stepping";
  const labels: Record<string, string> = {
    running: "En cours",
    paused: "En pause",
    stepping: "Avancement",
    completed: "Terminé · durée atteinte",
    stopped: "Arrêté",
    failed: "Interrompu",
  };
  const control = useLaboratory.getState().control;
  if (elsewhere)
    return (
      <section
        className="instruments scoped-lab"
        aria-label="Laboratoire de simulation"
      >
        <strong>Laboratoire · {sourceName}</strong>
        <span>{frame ? labels[frame.status] : ""}</span>
        <button
          className="secondary-button"
          onClick={() => void enterBoard(sourceBoard)}
        >
          Ouvrir la carte mesurée
        </button>
        {!frozen && (
          <button
            className="secondary-button"
            onClick={() =>
              void useLaboratory
                .getState()
                .close()
                .then(() => useLaboratory.getState().load())
            }
          >
            Préparer un essai sur {p.assembly?.activeName ?? p.name}
          </button>
        )}
      </section>
    );
  return (
    <section
      className="instruments laboratory"
      aria-label="Laboratoire de simulation"
    >
      <div className="instrument-top">
        <div
          className="instrument-tabs"
          role="tablist"
          aria-label="Instruments du laboratoire"
          onKeyDown={navigateTabs}
        >
          {(
            [
              ["scope", "wave", "Oscilloscope"],
              ["controls", "settings", "Banc d’essai"],
              ["events", "bolt", "Événements"],
              ["studies", "chart", "Études"],
              ["displays", "grid", "Afficheurs"],
            ] as const
          )
            .filter(([id]) => id !== "displays" || hasDisplays)
            .map(([id, icon, label]) => (
              <button
                key={id}
                role="tab"
                id={`lab-tab-${id}`}
                aria-controls="lab-content"
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => useWorkbench.setState({ bottomTab: id })}
                className={tab === id ? "active" : ""}
              >
                <Icon name={icon} size={15} />
                {label}
                {id === "events" && !!frame?.events.length && (
                  <span className="count">{frame.events.length}</span>
                )}
              </button>
            ))}
        </div>
        <div className="lab-transport">
          <span
            className={`analysis-status ${running ? "valid" : ""}`}
            data-testid="laboratory-status"
          >
            <i />
            {frame ? (labels[frame.status] ?? frame.status) : "Prêt"} ·{" "}
            {engineering(frame?.sample.time ?? 0, "s")}
            {frozen &&
              frame &&
              ` / ${engineering(frame.settings.duration, "s")}`}
          </span>
          {frame && (
            <>
              <button
                className="icon-button"
                aria-label={running ? "Mettre en pause" : "Reprendre l’essai"}
                disabled={!frozen}
                onClick={() =>
                  void control({ type: running ? "pause" : "resume" })
                }
              >
                <Icon name={running ? "pause" : "play"} size={16} />
              </button>
              <button
                className="small-button"
                disabled={!frozen || running}
                onClick={() => void control({ type: "step", seconds: 0.001 })}
                title="Avancer le temps simulé de 1 milliseconde"
              >
                +1 ms
              </button>
              <button
                className="icon-button"
                aria-label="Réinitialiser l’essai"
                onClick={() => void control({ type: "reset" })}
              >
                <Icon name="refresh" size={16} />
              </button>
              <button
                className="icon-button"
                aria-label="Arrêter l’essai"
                disabled={!frozen}
                onClick={() => void control({ type: "stop" })}
              >
                <Icon name="stop" size={16} />
              </button>
            </>
          )}
        </div>
      </div>
      {(error || frame?.reason) && (
        <div className="lab-error" role="alert">
          <Icon name="warning" size={15} />
          <span>{error ?? frame?.reason}</span>
          <button
            onClick={() => useLaboratory.setState({ error: null })}
            aria-label="Masquer le message"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
      <div
        id="lab-content"
        role="tabpanel"
        aria-labelledby={`lab-tab-${tab}`}
        className="lab-content"
      >
        {tab === "displays" ? (
          <WorldDisplays project={p} sample={sample} />
        ) : tab === "studies" ? (
          <StudyPanel />
        ) : tab === "scope" ? (
          <TraceScope />
        ) : tab === "events" ? (
          <div className="lab-events">
            {frame?.events.length ? (
              [...frame.events].reverse().map((event, i) => (
                <button
                  key={i}
                  onClick={() =>
                    useWorkbench.getState().select(event.componentId || null)
                  }
                >
                  <time>{engineering(event.time, "s")}</time>
                  <Icon
                    name={event.kind === "input" ? "settings" : "warning"}
                    size={14}
                  />
                  <span>{event.message}</span>
                </button>
              ))
            ) : (
              <p className="lab-empty">
                Les changements du banc, alertes thermiques et ouvertures de
                fusibles apparaîtront ici.
              </p>
            )}
            {frame?.warnings.map((warning, i) => (
              <p className="simulation-note" key={i}>
                <Icon name="info" size={15} />
                {warning}
              </p>
            ))}
          </div>
        ) : (
          <div className="lab-controls">
            <div className="lab-control-row">
              <NumberField
                label="Durée de l’essai"
                value={p.simulationSettings.duration}
                unit="s"
                min={0.001}
                max={3600}
                onCommit={(duration) => {
                  if (!frozen)
                    void useWorkbench.getState().command([
                      {
                        type: "setSimulation",
                        settings: { ...p.simulationSettings, duration },
                      },
                    ]);
                }}
                disabled={frozen}
              />
              <NumberField
                label="Température ambiante"
                value={
                  frozen && frame
                    ? frame.settings.ambient
                    : p.simulationSettings.ambient
                }
                unit="°C"
                min={-40}
                max={125}
                onCommit={(value) =>
                  frozen
                    ? void useLaboratory
                        .getState()
                        .input({ type: "ambient", value })
                    : void useWorkbench.getState().command([
                        {
                          type: "setSimulation",
                          settings: {
                            ...p.simulationSettings,
                            ambient: value,
                          },
                        },
                      ])
                }
              />
              <label className="select-field">
                <span>Vitesse demandée</span>
                <select
                  aria-label="Vitesse de simulation"
                  value={frame?.speed ?? recipe?.speed ?? 1}
                  onChange={(e) =>
                    frame
                      ? void control({ type: "speed", value: +e.target.value })
                      : recipe &&
                        useLaboratory
                          .getState()
                          .configure({ ...recipe, speed: +e.target.value })
                  }
                >
                  {[0.01, 0.1, 0.5, 1, 2, 10, 100].map((v) => (
                    <option key={v} value={v}>
                      ×{decimal(v)}
                    </option>
                  ))}
                </select>
              </label>
              {recipe?.firmware && (
                <label className="select-field">
                  <span>ESP32</span>
                  <select
                    aria-label="Origine des signaux ESP32"
                    disabled={frozen}
                    value={recipe.firmware.mode}
                    onChange={(e) =>
                      useLaboratory.getState().configure({
                        ...recipe,
                        firmware: {
                          ...recipe.firmware!,
                          mode: e.target.value,
                        },
                      })
                    }
                  >
                    <option value="bench">PWM du banc</option>
                    <option value="program">Mon programme C++</option>
                  </select>
                </label>
              )}
            </div>
            <LiveControls id={selected} />
            <PhysicsProfiles />
          </div>
        )}
      </div>
      <div className="lab-footer">
        <span>
          {recipe?.firmware?.mode === "program"
            ? "ESP32 · programme C++"
            : "Signaux du banc"}{" "}
          · Thermique et dommages estimés
        </span>
        {frame && (
          <span title="Rapport entre le temps simulé et le temps réel écoulé">
            {frame.steps.toLocaleString("fr-FR")} pas · ×
            {decimal(frame.sample.time / Math.max(frame.wallTime, 0.001), 2)}{" "}
            effectif
          </span>
        )}
        <button
          className="small-button"
          disabled={!recipe || pending}
          onClick={async () => {
            await useWorkbench
              .getState()
              .command([{ type: "setSimulationRecipe", recipe: recipe! }]);
            if (!useWorkbench.getState().error)
              toast("Recette et sondes enregistrées dans le projet.");
          }}
        >
          <Icon name="save" size={14} />
          Enregistrer la recette
        </button>
      </div>
    </section>
  );
}
