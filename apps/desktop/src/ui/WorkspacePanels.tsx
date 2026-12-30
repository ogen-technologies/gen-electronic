import { lazy, Suspense } from "react";
import { useWorkbench } from "../core/store";
import { closeAssistant, openAssistant, usePanes } from "../core/panes";
import { Library } from "../features/library/Library";
import { Inspector } from "../features/inspector/Inspector";
import { BoardSupervision } from "../features/inspector/BoardSupervision";
import { useAssemblyUi } from "../features/assembly/state";
import {
  simulationMode,
  useSimulationChoice,
} from "../features/simulation/workflow";
import { Icon } from "./Icon";
import { navigateTabs } from "./tabs";

import { Assistant } from "../features/assistant/Assistant";
const ProjectTree = lazy(() =>
  import("../features/assembly/ProjectTree").then((m) => ({
    default: m.ProjectTree,
  })),
);
const AssemblyLibrary = lazy(() =>
  import("../features/assembly/AssemblyLibrary").then((m) => ({
    default: m.AssemblyLibrary,
  })),
);
const AssemblyPanel = lazy(() =>
  import("../features/assembly/AssemblyPanel").then((m) => ({
    default: m.AssemblyPanel,
  })),
);
const AssemblyMonitor = lazy(() =>
  import("../features/assembly/AssemblyMonitor").then((m) => ({
    default: m.AssemblyMonitor,
  })),
);

export function ExplorerPanel() {
  const tab = usePanes((s) => s.left),
    assembly = useWorkbench((s) => s.workspace === "assembly");
  return (
    <>
      <div
        className="pane-tabs"
        role="tablist"
        aria-label="Explorateur"
        onKeyDown={navigateTabs}
      >
        {(
          [
            ["project", "Projet"],
            ["library", "Bibliothèque"],
            ["assistant", "Assistant"],
          ] as const
        ).map(([key, label]) => (
          <button
            role="tab"
            id={"left-tab-" + key}
            aria-controls="left-content"
            key={key}
            tabIndex={tab === key ? 0 : -1}
            aria-selected={tab === key}
            onClick={() =>
              key === "assistant"
                ? openAssistant()
                : usePanes.setState({ left: key })
            }
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="pane-content"
        id="left-content"
        role="tabpanel"
        aria-labelledby={"left-tab-" + tab}
      >
        <Suspense>
          {tab === "assistant" ? (
            <section className="assistant-pane" aria-label="Assistant local">
              <header>
                <strong>
                  <Icon name="spark" size={16} />
                  Assistant local
                </strong>
                <button
                  className="icon-button"
                  onClick={closeAssistant}
                  aria-label="Fermer l’assistant"
                >
                  <Icon name="close" size={16} />
                </button>
              </header>
              <Assistant />
            </section>
          ) : tab === "project" ? (
            <div className="explorer-scroll">
              <ProjectTree />
              {!assembly && <Library tab="project" />}
            </div>
          ) : assembly ? (
            <AssemblyLibrary />
          ) : (
            <Library />
          )}
        </Suspense>
      </div>
    </>
  );
}

export function PropertiesPanel() {
  const tab = useWorkbench((s) => s.rightTab),
    project = useWorkbench((s) => s.session!.project);
  const assembly = useWorkbench((s) => s.workspace === "assembly"),
    environment = useAssemblyUi(
      (s) => s.section === "environment" && !s.selected,
    );
  const worldId = useAssemblyUi((s) => s.worldId);
  const mode = simulationMode(
    project,
    useSimulationChoice((s) => s.mode),
  );
  const diagnostics = useWorkbench((s) => s.session!.diagnostics);
  return (
    <>
      <div
        className="pane-tabs"
        role="tablist"
        aria-label="Panneau Propriétés"
        onKeyDown={navigateTabs}
      >
        {(
          [
            ["properties", "Propriétés"],
            ["monitor", "Suivi"],
            ["checks", "Contrôles"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            id={"inspector-tab-" + key}
            role="tab"
            aria-selected={key === tab}
            tabIndex={key === tab ? 0 : -1}
            aria-controls="inspector-content"
            onClick={() => useWorkbench.setState({ rightTab: key })}
          >
            {label}
            {key === "checks" && diagnostics.length > 0 && (
              <span className="count">{diagnostics.length}</span>
            )}
          </button>
        ))}
      </div>
      <div
        className="pane-content"
        id="inspector-content"
        role="tabpanel"
        aria-labelledby={"inspector-tab-" + tab}
      >
        <div
          id="environment-inspector"
          hidden={
            tab !== "properties" || !assembly || !(environment || worldId)
          }
        />
        <Suspense>
          {tab === "monitor" ? (
            <div className="monitor-pane">
              {mode === "assembly" ? (
                <AssemblyMonitor project={project} />
              ) : (
                <BoardSupervision />
              )}
            </div>
          ) : tab === "checks" || !assembly ? (
            <Inspector />
          ) : environment || worldId ? null : (
            <AssemblyPanel />
          )}
        </Suspense>
      </div>
    </>
  );
}
