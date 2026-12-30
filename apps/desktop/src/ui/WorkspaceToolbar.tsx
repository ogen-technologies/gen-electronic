import type { ProjectSnapshot } from "../../../../packages/contracts";
import { useWorkbench } from "../core/store";
import { enterBoard, showAssembly } from "../features/assembly/state";
import { useMachineTest } from "../features/assembly/test-state";
import { labFrozen, useLaboratory } from "../features/simulation/state";
import {
  chooseSimulation,
  simulationBoard,
  useSimulationChoice,
  toggleSimulation,
  type SimulationMode,
} from "../features/simulation/workflow";
import { Icon } from "./Icon";

export function WorkspaceToolbar({
  project: p,
  workflow,
}: {
  project: ProjectSnapshot;
  workflow: SimulationMode;
}) {
  const board = simulationBoard(
    p,
    useSimulationChoice((s) => s.board),
  );
  const labName = useLaboratory((s) => (s.frame ? s.sourceName : ""));
  const workspace = useWorkbench((s) => s.workspace);
  const pending = useWorkbench((s) => s.pending),
    busy = useWorkbench((s) => s.busy),
    engines = useWorkbench((s) => s.engines);
  const machineBusy = useMachineTest((s) => s.job !== null);
  const labPending = useLaboratory((s) => s.pending),
    frozen = useLaboratory((s) => labFrozen(s.frame));
  const locked = pending || !!busy || frozen || labPending || machineBusy;
  const running = frozen || machineBusy || busy?.kind === "analysis";
  return (
    <div className="workspace-bar">
      <nav className="workspace-switch" aria-label="Espaces de travail">
        <button
          aria-pressed={workspace === "board"}
          onClick={() => void enterBoard(p.assembly?.active ?? "main")}
        >
          <Icon name="circuit" size={16} />
          Carte
        </button>
        <button aria-pressed={workspace === "assembly"} onClick={showAssembly}>
          <Icon name="cube" size={16} />
          Montage
        </button>
      </nav>
      <div className="project-boards">
        <label>
          <span className="board-field-label">Carte active</span>
          <select
            aria-label="Carte active"
            value={p.assembly?.active ?? "main"}
            disabled={pending || !!busy || labPending}
            onChange={(e) => void enterBoard(e.target.value)}
          >
            <option value={p.assembly?.active ?? "main"}>
              {p.assembly?.activeName ?? p.name}
            </option>
            {p.assembly?.designs.map((d) => (
              <option value={d.id} key={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="secondary-button"
          aria-label="Ajouter une carte"
          title="Ajouter une carte"
          disabled={locked}
          onClick={() => useWorkbench.setState({ dialog: "addBoard" })}
        >
          <Icon name="plus" size={16} />{" "}
          <span className="action-text">Ajouter une carte</span>
        </button>
      </div>
      <div className="workspace-primary-actions">
        <button
          className="secondary-button"
          aria-label="Exporter"
          title="Exporter"
          onClick={() => useWorkbench.setState({ dialog: "export" })}
        >
          <Icon name="download" size={16} />
          <span className="action-text">Exporter</span>
        </button>
        <div className="run-group">
          {workflow !== "assembly" && !!p.assembly?.designs.length && (
            <select
              className="simulation-source"
              aria-label="Carte à simuler"
              title="Carte à simuler"
              value={board}
              disabled={locked}
              onChange={(e) => void chooseSimulation(workflow, e.target.value)}
            >
              {[
                { id: p.assembly.active, name: p.assembly.activeName },
                ...p.assembly.designs,
              ].map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Mode de simulation"
            value={workflow}
            disabled={locked}
            onChange={(e) =>
              void chooseSimulation(e.target.value as SimulationMode)
            }
          >
            {p.assembly && <option value="assembly">Montage complet</option>}
            <option value="laboratory">
              {p.assembly?.designs.length
                ? "Laboratoire"
                : "Labo · " + (labName || p.name)}
            </option>
            <option value="interactive">Analyse intégrée</option>
            <option
              value="detailed"
              disabled={!engines.some((e) => e.id === "ngspice" && e.available)}
            >
              Analyse SPICE
            </option>
          </select>
          <button
            className="primary-button simulate-button"
            disabled={
              pending ||
              (labPending && !busy) ||
              (!!busy && !running && !labPending)
            }
            onClick={() => void toggleSimulation()}
          >
            <Icon
              name={running || (busy && labPending) ? "stop" : "play"}
              size={15}
            />
            {labPending && busy
              ? "Annuler"
              : labPending
                ? "Préparation…"
                : running
                  ? "Arrêter"
                  : "Simuler"}
          </button>
        </div>
      </div>
    </div>
  );
}
