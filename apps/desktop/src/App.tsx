import { ExplorerPanel, PropertiesPanel } from "./ui/WorkspacePanels";
import {
  openComponentLibrary,
  toggleAssistant,
  closeAssistant,
  usePanes,
} from "./core/panes";
import {
  simulationBoard,
  simulationMode,
  useSimulationChoice,
} from "./features/simulation/workflow";
import { WorkspaceToolbar } from "./ui/WorkspaceToolbar";
import {
  enterBoard,
  useAssemblyUi,
  setAssemblySection,
} from "./features/assembly/state";
import { useEffect, useRef, lazy, Suspense } from "react";
import { version as appVersion } from "../../../package.json";
import { projectFileAction } from "./core/project-file";
import { useWorkbench } from "./core/store";
import { usePreferences } from "./core/preferences";
import { Icon, Logo } from "./ui/Icon";
import { addPart } from "./features/library/Library";
import { openLayout, useLayoutController } from "./features/layout/state";
import { LayoutPeek } from "./features/layout/LayoutPeek";
import { Laboratory } from "./features/simulation/Laboratory";
import { labFrozen, useLaboratory } from "./features/simulation/state";
import { Instruments } from "./features/simulation/Instruments";
import { BottomPanel } from "./ui/BottomPanel";
import { Board2D } from "./features/viewport/Board2D";
import { Dialogs } from "./ui/Dialogs";
import { openNewProject } from "./features/projects/workflow";
import {
  duplicateSelection,
  deleteSelection,
  rotateSelection,
} from "./core/selection";
const MachineDock = lazy(() =>
  import("./features/assembly/MachineDock").then((m) => ({
    default: m.MachineDock,
  })),
);
const WorldEditor = lazy(() =>
  import("./features/world/WorldEditor").then((m) => ({
    default: m.WorldEditor,
  })),
);
const FirmwareEditor = lazy(() =>
  import("./features/firmware/FirmwareEditor").then((m) => ({
    default: m.FirmwareEditor,
  })),
);

function toggleSidePanel(name: "library" | "inspector", keyboard: boolean) {
  const prefs = usePreferences.getState();
  const wasOpen = name === "library" ? prefs.libraryOpen : prefs.inspectorOpen;
  prefs.togglePanel(name);
  if (keyboard && !wasOpen)
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `#component-${name} [role="tab"][aria-selected="true"]`,
        )
        ?.focus(),
    );
}

export default function App() {
  useLayoutController();
  const session = useWorkbench((s) => s.session),
    view = useWorkbench((s) => s.view),
    tool = useWorkbench((s) => s.tool),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending),
    error = useWorkbench((s) => s.error),
    notice = useWorkbench((s) => s.notice),
    thermal = useWorkbench((s) => s.thermal),
    ratsnest = useWorkbench((s) => s.ratsnest),
    selected = useWorkbench((s) => s.selected),
    selection = useWorkbench((s) => s.selection);
  const assembling = useWorkbench((s) => s.workspace === "assembly");
  const section = useAssemblyUi((s) => s.section);
  const initialized = useRef(false);
  const targetBoard = useSimulationChoice((s) => s.board);
  const choice = useSimulationChoice((s) => s.mode);
  const workflow = simulationMode(session?.project, choice);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const libraryOpen = usePreferences((s) => s.libraryOpen),
    inspectorOpen = usePreferences((s) => s.inspectorOpen);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void useWorkbench.getState().boot();
  }, []);
  useEffect(
    () =>
      useWorkbench.subscribe((state, before) => {
        const current = useLaboratory.getState();
        if (
          current.frame &&
          !labFrozen(current.frame) &&
          (state.documentEpoch !== before.documentEpoch ||
            state.session?.project.revision !==
              before.session?.project.revision)
        ) {
          void current
            .close()
            .then(() => useLaboratory.getState().load())
            .catch((e) => useLaboratory.setState({ error: String(e) }));
        }
      }),
    [],
  );
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const s = useWorkbench.getState();
      const target = e.target as HTMLElement;
      const text = target.matches(
        'input,textarea,select,[contenteditable="true"]',
      );
      if (!s.dialog && s.tool === "copper" && e.key === "Escape") {
        e.preventDefault();
        s.set({ tool: "select" });
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!s.dialog || s.dialog === "commands")
          s.set({ dialog: s.dialog === "commands" ? null : "commands" });
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (!s.dialog) toggleAssistant();
        return;
      }
      if (!s.dialog && (e.ctrlKey || e.metaKey)) {
        const key = e.key.toLowerCase();
        if (key === "n" && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          openNewProject();
          return;
        }
        if (key === "o" || key === "s") {
          e.preventDefault();
          void projectFileAction(
            key === "o" ? "open" : e.shiftKey ? "saveAs" : "save",
          );
          return;
        }
      }
      if (
        e.key === "Escape" &&
        !s.dialog &&
        usePanes.getState().left === "assistant" &&
        usePreferences.getState().libraryOpen
      ) {
        closeAssistant();
        return;
      }
      if (
        !s.dialog &&
        e.key === "Escape" &&
        window.matchMedia("(max-width: 1099px)").matches
      ) {
        const { libraryOpen, inspectorOpen, togglePanel } =
          usePreferences.getState();
        const panel = inspectorOpen
          ? "inspector"
          : libraryOpen
            ? "library"
            : null;
        if (panel) {
          e.preventDefault();
          togglePanel(panel);
          document.getElementById("toggle-" + panel)?.focus();
          return;
        }
      }
      if (s.dialog || text) return;
      // World objects have their own editor; PCB shortcuts must not act on an old selection.
      if (
        s.view === "3d" &&
        s.workspace === "assembly" &&
        !(
          (e.metaKey || e.ctrlKey) &&
          ["s", "z", "y"].includes(e.key.toLowerCase())
        )
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        const ids = s.session?.project.components.map((c) => c.id) ?? [];
        s.set({
          selection: ids,
          selected: ids.at(-1) ?? null,
          ...(s.tool === "copper" ? { tool: "select" as const } : {}),
        });
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        void duplicateSelection();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void s.operation(e.shiftKey ? "redo" : "undo");
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void s.operation("redo");
      } else if (e.ctrlKey || e.metaKey || e.altKey || s.view === "code")
        return;
      else if (e.key === "Delete" && s.selected) {
        e.preventDefault();
        deleteSelection();
      } else if (e.key.toLowerCase() === "r" && s.selected && s.view !== "3d") {
        rotateSelection();
      } else if (e.key.toLowerCase() === "v") {
        s.set({ tool: "select" });
      } else if (e.key.toLowerCase() === "m" && s.view !== "3d") {
        s.set({ tool: "move" });
      } else if (e.key.toLowerCase() === "w") {
        s.set({ view: s.view === "3d" ? "3d" : "schematic", tool: "connect" });
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  if (!session)
    return (
      <div className="startup">
        <Logo />
        <h1>Ouverture de l’atelier</h1>
        <p>{error ?? "Connexion à votre atelier local…"}</p>
        {error ? (
          <button
            className="primary-button"
            onClick={() => void useWorkbench.getState().boot()}
          >
            Réessayer
          </button>
        ) : (
          <span className="loader" />
        )}
      </div>
    );
  const p = session.project,
    issueCount = session.diagnostics.filter(
      (d) => d.severity === "error",
    ).length;
  const tools = [
    ["select", "pointer", "Sélectionner", "V"],
    ["move", "move", "Déplacer", "M"],
    ["connect", "link", "Connecter les broches", "W"],
    ["route", "route", "Tracer une piste", ""],
  ] as const;
  return (
    <div className="workbench">
      <WorkspaceToolbar project={p} workflow={workflow} />
      <div
        className="workspace-body"
        data-library-open={libraryOpen}
        data-inspector-open={inspectorOpen}
      >
        <div
          className="panel-slot library-slot"
          id="component-library"
          hidden={!libraryOpen}
        >
          <ExplorerPanel />
        </div>
        <main className="main-workspace">
          <div className="view-toolbar">
            <button
              id="toggle-library"
              className={`icon-button panel-toggle ${libraryOpen ? "active" : ""}`}
              aria-label={
                libraryOpen
                  ? "Replier la bibliothèque"
                  : "Ouvrir la bibliothèque"
              }
              aria-expanded={libraryOpen}
              aria-controls="component-library"
              onClick={(e) => toggleSidePanel("library", e.detail === 0)}
            >
              <Icon name="layers" size={18} />
            </button>
            <div
              className="view-tabs"
              role="toolbar"
              aria-label={assembling ? "Outils du montage" : "Vues de la carte"}
            >
              {assembling
                ? (
                    [
                      ["assembly", "cube", "Assembler"],
                      ["draw", "layers", "Dessiner"],
                      ["wire", "link", "Câbler"],
                      ["environment", "grid", "Environnement"],
                    ] as const
                  ).map(([key, icon, label]) => (
                    <button
                      key={key}
                      className={section === key ? "active" : ""}
                      aria-pressed={section === key}
                      onClick={() => {
                        setAssemblySection(key);
                        if (
                          key !== "draw" &&
                          !usePreferences.getState().inspectorOpen
                        )
                          usePreferences.getState().togglePanel("inspector");
                      }}
                    >
                      <Icon name={icon} size={15} />
                      {label}
                    </button>
                  ))
                : (
                    [
                      ["schematic", "circuit", "Schéma"],
                      ["pcb", "layers", "PCB"],
                      ["3d", "cube", "3D"],
                      ["code", "code", "Code"],
                    ] as const
                  ).map(([id, icon, label]) => (
                    <button
                      key={id}
                      className={view === id ? "active" : ""}
                      aria-pressed={view === id}
                      title={label}
                      onClick={() =>
                        useWorkbench.setState({ view: id, tool: "select" })
                      }
                    >
                      <Icon name={icon} size={15} />
                      {label}
                    </button>
                  ))}
            </div>
            <div className="history-controls">
              <button
                className="icon-button"
                aria-label="Annuler"
                title="Annuler · Ctrl Z"
                disabled={!session.canUndo || !!busy || pending || frozen}
                onClick={() => void useWorkbench.getState().operation("undo")}
              >
                <Icon name="undo" size={16} />
              </button>
              <button
                className="icon-button"
                aria-label="Rétablir"
                title="Rétablir · Ctrl Maj Z"
                disabled={!session.canRedo || !!busy || pending || frozen}
                onClick={() => void useWorkbench.getState().operation("redo")}
              >
                <Icon name="redo" size={16} />
              </button>
            </div>
            <button
              id="toggle-inspector"
              className={`icon-button panel-toggle ${inspectorOpen ? "active" : ""}`}
              aria-label={
                inspectorOpen
                  ? "Replier les propriétés"
                  : "Ouvrir les propriétés"
              }
              aria-expanded={inspectorOpen}
              aria-controls="component-inspector"
              onClick={(e) => toggleSidePanel("inspector", e.detail === 0)}
            >
              <Icon name="settings" size={18} />
            </button>
            {!assembling && selection.length > 1 && (
              <div className="selection-actions">
                <span>{selection.length} composants</span>
                <button
                  aria-label="Dupliquer la sélection"
                  onClick={() => void duplicateSelection()}
                  disabled={pending || !!busy || frozen}
                >
                  <Icon name="plus" size={14} />
                  Dupliquer
                </button>
                <button
                  aria-label="Supprimer la sélection"
                  onClick={deleteSelection}
                  disabled={pending || !!busy || frozen}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            )}
          </div>
          {view === "code" ? (
            <Suspense
              fallback={
                <div className="loading-view">Chargement de l’éditeur…</div>
              }
            >
              <FirmwareEditor />
            </Suspense>
          ) : (
            <>
              <div
                className="canvas-stage"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData(
                    "application/gen-component",
                  );
                  const part = useWorkbench
                    .getState()
                    .catalog.find((p) => p.id === id);
                  if (part && !assembling) void addPart(part);
                }}
              >
                <Suspense
                  fallback={
                    <div className="loading-view">
                      <span className="loader" />
                      Construction de votre carte…
                    </div>
                  }
                >
                  {view === "3d" ? (
                    <WorldEditor />
                  ) : (
                    <Board2D schematic={view === "schematic"} />
                  )}
                </Suspense>
                {!assembling && (
                  <>
                    {!p.components.length && (
                      <button
                        className="first-component-button"
                        onClick={openComponentLibrary}
                        disabled={!!busy || pending || frozen}
                      >
                        <Icon name="plus" size={16} />
                        Ajouter le premier composant
                      </button>
                    )}
                    <div className="viewport-label">
                      <span className="viewport-title">
                        {view === "schematic"
                          ? "Schéma électrique"
                          : view === "pcb"
                            ? "Implantation PCB"
                            : "Carte électronique"}
                      </span>
                      <span>
                        {view === "schematic" ? (
                          <>
                            {p.components.length}{" "}
                            {p.components.length > 1 ? "symboles" : "symbole"}{" "}
                            <i /> {p.nets.length}{" "}
                            {p.nets.length > 1 ? "réseaux" : "réseau"}
                          </>
                        ) : (
                          <>
                            {p.board.width} × {p.board.height} mm <i />{" "}
                            {p.board.layers} couches
                          </>
                        )}
                      </span>
                    </div>
                    <div
                      className={
                        "canvas-toolbox" + (view === "3d" ? " circuit-3d" : "")
                      }
                    >
                      {tools
                        .filter(([id]) => view !== "3d" || id !== "move")
                        .map(([id, icon, label, key]) => (
                          <button
                            key={id}
                            className={tool === id ? "active" : ""}
                            aria-pressed={tool === id}
                            disabled={frozen && id !== "select"}
                            aria-label={label}
                            title={`${label}${key ? ` · ${key}` : ""}`}
                            onClick={() =>
                              useWorkbench.setState({
                                tool: id,
                                ...(id === "connect" && view !== "3d"
                                  ? { view: "schematic" as const }
                                  : id === "route"
                                    ? { view: "pcb" as const }
                                    : {}),
                              })
                            }
                          >
                            <Icon name={icon} size={18} />
                          </button>
                        ))}
                      <div />
                      {view !== "3d" && (
                        <button
                          aria-label="Tourner le composant"
                          title="Tourner · R"
                          disabled={!selected || frozen}
                          onClick={rotateSelection}
                        >
                          <Icon name="rotate" size={18} />
                        </button>
                      )}
                      {(view === "3d" || view === "pcb") && (
                        <button
                          title="Optimiser le placement selon les connexions"
                          aria-label="Optimiser le placement"
                          disabled={!!busy || pending || frozen}
                          onClick={() => openLayout("placement")}
                        >
                          <Icon name="fit" size={18} />
                        </button>
                      )}
                      <button
                        aria-label="Router automatiquement"
                        title="Routage automatique local"
                        disabled={!!busy || pending || frozen}
                        onClick={() => openLayout("routing")}
                      >
                        <Icon name="spark" size={18} />
                      </button>
                    </div>
                    {view === "schematic" && p.components.length > 0 && (
                      <LayoutPeek />
                    )}
                    {view !== "schematic" && tool !== "route" && (
                      <div className="view-overlays">
                        {view === "pcb" &&
                          (p.traces.length + p.vias.length > 0 ||
                            tool === "copper") && (
                            <button
                              className={
                                tool === "copper"
                                  ? "overlay-toggle active"
                                  : "overlay-toggle"
                              }
                              aria-pressed={tool === "copper"}
                              aria-label="Inspecter le cuivre"
                              onClick={() =>
                                useWorkbench.setState({
                                  tool: tool === "copper" ? "select" : "copper",
                                  selected: null,
                                  selection: [],
                                })
                              }
                            >
                              <Icon name="layers" size={14} />
                              Cuivre
                            </button>
                          )}
                        <button
                          className={
                            ratsnest
                              ? "overlay-toggle active"
                              : "overlay-toggle"
                          }
                          aria-pressed={ratsnest}
                          onClick={() =>
                            useWorkbench.setState({ ratsnest: !ratsnest })
                          }
                        >
                          <Icon name="link" size={14} />
                          Connexions
                        </button>
                        {view === "3d" && (
                          <button
                            className={
                              thermal
                                ? "overlay-toggle thermal active"
                                : "overlay-toggle"
                            }
                            aria-pressed={thermal}
                            onClick={() =>
                              useWorkbench.setState({ thermal: !thermal })
                            }
                          >
                            <Icon name="temperature" size={14} />
                            Thermique
                          </button>
                        )}
                      </div>
                    )}
                    <div className="canvas-hint">
                      {frozen ? (
                        <span>
                          Circuit figé pendant l’essai · Réglages dans Banc
                          d’essai
                        </span>
                      ) : tool === "copper" && view === "pcb" ? (
                        <>
                          <kbd>Clic</kbd> Piste ou via <i /> <kbd>Échap</kbd>{" "}
                          Quitter
                        </>
                      ) : tool === "move" && view !== "3d" ? (
                        <>
                          <kbd>Glisser</kbd> Déplacer un composant · pas de 0,5
                          mm
                        </>
                      ) : view === "3d" ? (
                        <>
                          <kbd>Clic</kbd> Sélectionner <i /> <kbd>Glisser</kbd>{" "}
                          Naviguer
                        </>
                      ) : (
                        <>
                          <kbd>Cliquer</kbd> Sélectionner <i />
                          <kbd>M</kbd> Déplacer
                        </>
                      )}
                    </div>
                  </>
                )}
                {busy && (
                  <div className="job-pill">
                    <span className="loader" />
                    {busy.label}
                    <button
                      onClick={() => void useWorkbench.getState().cancel()}
                    >
                      Annuler
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
          <BottomPanel>
            {workflow === "assembly" ? (
              <Suspense>
                <MachineDock />
              </Suspense>
            ) : simulationBoard(p, targetBoard) !==
              (p.assembly?.active ?? "main") ? (
              <div className="instruments scoped-lab">
                <strong>
                  {workflow === "laboratory" ? "Laboratoire" : "Analyse"} ·{" "}
                  {p.assembly?.designs.find((d) => d.id === targetBoard)?.name}
                </strong>
                <button
                  className="secondary-button"
                  onClick={() =>
                    void enterBoard(simulationBoard(p, targetBoard))
                  }
                >
                  Ouvrir la carte mesurée
                </button>
              </div>
            ) : workflow === "laboratory" ? (
              <Laboratory />
            ) : (
              <Instruments />
            )}
          </BottomPanel>
        </main>
        <div
          className="panel-slot inspector-slot"
          id="component-inspector"
          hidden={!inspectorOpen}
        >
          <PropertiesPanel />
        </div>
      </div>
      <footer className="status-bar">
        <span className="connected-status">
          <i />
          Atelier local
        </span>
        {assembling ? (
          <>
            <span>{p.assembly?.mounts.length ?? 1} cartes</span>
            <span>{p.assembly?.parts.length ?? 0} pièces</span>
            <span>{p.assembly?.wires.length ?? 0} conducteurs</span>
          </>
        ) : (
          <>
            <span>{p.components.length} composants</span>
            <span>{p.nets.length} réseaux</span>
            <span>{p.traces.length} pistes</span>
          </>
        )}
        <button
          className={issueCount ? "status-warning" : ""}
          onClick={() => {
            usePreferences.getState().set({ inspectorOpen: true });
            useWorkbench.setState({ rightTab: "checks" });
            requestAnimationFrame(() =>
              document
                .getElementById("inspector-tab-checks")
                ?.focus({ preventScroll: true }),
            );
          }}
        >
          <Icon name={issueCount ? "warning" : "check"} size={12} />
          {issueCount
            ? `${issueCount} erreur${issueCount > 1 ? "s" : ""}`
            : "Contrôles actifs"}
        </button>
        <div />
        <span>Révision {p.revision}</span>
        <span>
          <Icon name="lock" size={11} />
          Récupération automatique
        </span>
        <span>Gen Electronic {appVersion}</span>
      </footer>
      {error && (
        <div className="error-banner" role="alert">
          <Icon name="warning" size={19} />
          <div>
            <strong>L’opération n’a pas abouti</strong>
            <p>{error}</p>
          </div>
          <button
            className="icon-button"
            aria-label="Fermer l’erreur"
            onClick={() => useWorkbench.setState({ error: null })}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      {notice && !error && (
        <div className="toast" role="status">
          <Icon name="check" size={17} />
          {notice}
        </div>
      )}
      <Dialogs />
    </div>
  );
}
