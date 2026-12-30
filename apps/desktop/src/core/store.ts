import { create } from "zustand";
import { useMemo } from "react";
import type { CopperImpact } from "../../../../packages/contracts";
import {
  movementCommands,
  presentProject,
  type EntityMove,
  type PendingMove,
} from "./movement";
import {
  call,
  boardKey,
  bindBoardScope,
  request,
  type Bootstrap,
  type SessionView,
  type ComponentDefinition,
  type EngineStatus,
  type ProjectCommand,
  type ProjectSnapshot,
  type SimulationRun,
} from "./api";
export type View = "3d" | "pcb" | "schematic" | "code";
export type Tool = "select" | "move" | "connect" | "route" | "copper";
export type Dialog =
  | "pcbLayout"
  | "copperImpact"
  | "addBoard"
  | "newProject"
  | "examples"
  | "export"
  | "settings"
  | "commands"
  | null;
interface WorkbenchState {
  copperImpact:
    | (CopperImpact & { decide: (confirmed: boolean) => void })
    | null;
  documentEpoch: number;
  pendingMoves: PendingMove[];
  session: SessionView | null;
  catalog: ComponentDefinition[];
  engines: EngineStatus[];
  ports: string[];
  assistantStatus:
    | import("../../../../packages/contracts").AssistantStatus
    | null;
  assistantReview: import("../../../../packages/contracts").DesignReview | null;
  assistantPrompt: string;
  selected: string | null;
  selection: string[];
  select: (id: string | null, additive?: boolean) => void;
  workspace: "board" | "assembly";
  boardView: View;
  view: View;
  tool: Tool;
  dialog: Dialog;
  rightTab: "properties" | "monitor" | "checks";
  bottomTab: "scope" | "events" | "studies" | "controls" | "displays";
  run: SimulationRun | null;
  runBoardId: string | null;
  cursor: number;
  playing: boolean;
  thermal: boolean;
  ratsnest: boolean;
  busy: { id: number; label: string; kind?: "analysis" } | null;
  pending: boolean;
  error: string | null;
  notice: string | null;
  boot: () => Promise<void>;
  command: (
    commands:
      | ProjectCommand[]
      | ((project: ProjectSnapshot) => ProjectCommand[]),
  ) => Promise<boolean>;
  move: (move: EntityMove) => Promise<boolean>;
  operation: (name: string, params?: unknown) => Promise<void>;
  simulate: (
    board?: string,
    mode?: "interactive" | "detailed",
  ) => Promise<void>;
  cancel: () => Promise<void>;
  set: (state: Partial<WorkbenchState>) => void;
}
let noticeTimer: ReturnType<typeof setTimeout>;
let commandQueue = Promise.resolve();
let queuedCommands = 0;
let moveToken = 0;

function confirmCopperChange(impact: CopperImpact) {
  return new Promise<boolean>((resolve) => {
    useWorkbench.setState({
      dialog: "copperImpact",
      copperImpact: {
        ...impact,
        decide(confirmed) {
          useWorkbench.setState({ dialog: null, copperImpact: null });
          resolve(confirmed);
        },
      },
    });
  });
}

function enqueueEdit(
  commands: ProjectCommand[] | ((project: ProjectSnapshot) => ProjectCommand[]),
  move?: PendingMove,
): Promise<boolean> {
  const state = useWorkbench.getState();
  if (!state.session) return Promise.resolve(false);
  if (state.busy) {
    useWorkbench.setState({
      error:
        "Une opération est en cours. Réessayez la modification après sa fin.",
    });
    return Promise.resolve(false);
  }
  if (queuedCommands >= 32) {
    useWorkbench.setState({
      error: "Trop de modifications en attente. Patientez un instant.",
    });
    return Promise.resolve(false);
  }
  const epoch = state.documentEpoch,
    projectId = state.session.project.id,
    boardId = boardKey(state.session.project);
  queuedCommands++;
  useWorkbench.setState({
    pending: true,
    error: null,
    ...(move ? { pendingMoves: [...state.pendingMoves, move] } : {}),
  });
  const currentDocument = () => {
    const current = useWorkbench.getState();
    return (
      current.documentEpoch === epoch &&
      current.session?.project.id === projectId &&
      boardKey(current.session?.project) === boardId
    );
  };
  const job = commandQueue.then(async () => {
    let session: SessionView | undefined, error: string | undefined;
    try {
      if (!currentDocument()) return false;
      const project = useWorkbench.getState().session!.project;
      const batch = {
        boardId,
        expectedRevision: project.revision,
        commands: typeof commands === "function" ? commands(project) : commands,
      };
      if (
        (project.traces.length || project.vias.length) &&
        batch.commands.some(
          (c) =>
            [
              "deleteComponent",
              "deleteSelection",
              "deleteTrace",
              "deleteVia",
              "disconnectPin",
              "moveComponent",
              "setComponentPose",
              "rotateComponent",
              "clearRouting",
            ].includes(c.type) ||
            ((c.type === "translateSelection" ||
              c.type === "rotateSelection") &&
              !c.schematic),
        )
      ) {
        const impact = await call<CopperImpact>("previewCopperImpact", batch);
        if (!currentDocument()) return false;
        if (
          (impact.traces || impact.vias) &&
          !(await confirmCopperChange(impact))
        )
          return false;
        if (!currentDocument()) return false;
      }
      session = await call<SessionView>("apply", batch);
      return currentDocument();
    } catch (e) {
      error = message(e);
      return false;
    } finally {
      queuedCommands--;
      const current = useWorkbench.getState();
      // Publish the acknowledged document and retire its preview atomically.
      // A newer preview for the same entity remains visible throughout.
      useWorkbench.setState({
        pending: queuedCommands > 0,
        pendingMoves: move
          ? current.pendingMoves.filter((item) => item.token !== move.token)
          : current.pendingMoves,
        ...(currentDocument()
          ? {
              ...(session &&
              session.project.revision >= current.session!.project.revision
                ? { session, playing: false }
                : {}),
              ...(error ? { error } : {}),
            }
          : {}),
      });
    }
  });
  commandQueue = job.then(() => {});
  return job;
}

export const useWorkbench = create<WorkbenchState>((set, get) => ({
  copperImpact: null,
  documentEpoch: 0,
  pendingMoves: [],
  session: null,
  catalog: [],
  engines: [],
  ports: [],
  assistantStatus: null,
  assistantReview: null,
  assistantPrompt: "",
  selected: "mosfet",
  selection: ["mosfet"],
  select: (id, additive = false) => {
    const before = get().selection;
    const selection = id
      ? additive
        ? before.includes(id)
          ? before.filter((v) => v !== id)
          : [...before, id]
        : [id]
      : additive
        ? before
        : [];
    set({
      selection,
      ...(id && get().tool === "copper" ? { tool: "select" as const } : {}),
      selected: id && selection.includes(id) ? id : (selection.at(-1) ?? null),
    });
  },
  workspace: "board",
  boardView: "3d",
  view: "3d",
  tool: "select",
  dialog: null,
  rightTab: "properties",
  bottomTab: "scope",
  run: null,
  runBoardId: null,
  cursor: 0,
  playing: false,
  thermal: false,
  ratsnest: false,
  busy: null,
  pending: false,
  error: null,
  notice: null,
  set,
  boot: async () => {
    try {
      const b = await call<Bootstrap>("bootstrap");
      set({
        documentEpoch: get().documentEpoch + 1,
        pendingMoves: [],
        session: b.session,
        ...initialWorkspace(b.session.project),
        catalog: b.catalog,
        engines: b.engines,
        ports: b.serialPorts,
        assistantStatus: b.assistant,
        error: b.startupWarning,
      });
    } catch (e) {
      set({ error: message(e) });
    }
  },
  command: (commands) => enqueueEdit(commands),
  move: (move) => {
    const { session, documentEpoch } = get();
    if (!session || !Object.keys(move.positions).length)
      return Promise.resolve(false);
    const snapshot = structuredClone(move);
    const designId = session.project.assembly?.active ?? "main";
    return enqueueEdit(
      (project) => {
        if ((project.assembly?.active ?? "main") !== designId)
          throw Error("La carte active a changé.");
        return movementCommands(project, snapshot);
      },
      {
        designId,
        ...snapshot,
        token: ++moveToken,
        documentEpoch,
        projectId: session.project.id,
      },
    );
  },
  operation: async (name, params = {}) => {
    await commandQueue;
    if (get().busy) return;
    const fileAction =
      name === "open" ||
      name === "openPending" ||
      name === "save" ||
      name === "saveAs"
        ? name
        : null;
    const desktop = window.__GEN_ELECTRONIC_NATIVE__?.document;
    const file =
      desktop && fileAction && get().session
        ? desktop.run(fileAction, get().session!.project.revision)
        : null;
    const r = file
      ? { id: 0, promise: file.then((result) => result?.session) }
      : request<SessionView>(name, params);
    set({
      busy: {
        id: r.id,
        label:
          (
            {
              route: "Routage de la carte",
              generate: "Génération du circuit",
              createProject: "Création du projet",
              save: "Enregistrement",
              import: "Ouverture du projet",
            } as Record<string, string>
          )[name] || "Mise à jour du projet",
      },
      error: null,
      playing: false,
    });
    try {
      let session = await r.promise;
      if (!session) return;
      const created = name === "createProject";
      const replaced =
        created || ["generate", "import", "open", "openPending"].includes(name);
      const desired = get().session?.project.assembly?.active;
      if (
        !replaced &&
        session &&
        desired &&
        session.project.assembly?.designs.some((d) => d.id === desired)
      )
        session = await call<SessionView>("session", { boardId: desired });
      const warning = file && (await file)?.warning;
      const components = session.project.components;
      const selected = created
        ? (components.find((c) =>
            ["mosfet", "regulator", "bridge", "timer", "load"].includes(c.id),
          )?.id ?? null)
        : (components.find((c) => c.id === get().selected)?.id ??
          components[0]?.id ??
          null);
      set({
        session,
        ...(warning ? { error: warning } : {}),
        ...(replaced
          ? {
              run: null,
              runBoardId: null,
              cursor: 0,
              assistantReview: null,
              pendingMoves: [],
              selection: selected ? [selected] : [],
              dialog: null,
              documentEpoch: get().documentEpoch + 1,
              ...initialWorkspace(session.project),
              tool: "select",
            }
          : {}),
        ...(created
          ? {
              rightTab: "properties",
              bottomTab: "scope",
              thermal: false,
              ratsnest: false,
            }
          : {}),
        selected,
      });
      toast(
        ["save", "saveAs"].includes(name)
          ? "Projet enregistré localement."
          : name === "route"
            ? "Routage terminé. Consultez les contrôles."
            : created || name === "generate"
              ? `Projet « ${session.project.name} » créé.`
              : replaced
                ? `Projet « ${session.project.name} » ouvert.`
                : name === "undo"
                  ? "Modification annulée."
                  : name === "redo"
                    ? "Modification rétablie."
                    : "Projet mis à jour.",
      );
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set({ busy: null });
    }
  },
  simulate: async (board, mode) => {
    await commandQueue;
    if (get().busy) return;
    const runBoardId = board ?? boardKey(get().session?.project);
    const r = request<SimulationRun>("simulate", { boardId: runBoardId, mode });
    set({
      busy: { id: r.id, label: "Calcul du circuit", kind: "analysis" },
      error: null,
      playing: false,
    });
    try {
      const run = await r.promise;
      set({
        run,
        runBoardId,
        cursor: run.samples.length - 1,
        playing: false,
        bottomTab: "scope",
      });
      toast(
        `Analyse terminée · ${run.steps.toLocaleString("fr-FR")} pas calculés`,
      );
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set({ busy: null });
    }
  },
  cancel: async () => {
    const job = get().busy;
    if (job) await call("cancel", { jobId: job.id });
  },
}));
// Keep the primary selection compatible with existing inspector/palette callers and prune deleted IDs.
useWorkbench.subscribe((state, previous) => {
  if (!state.session) return;
  if (
    state.session === previous.session &&
    state.selected === previous.selected &&
    state.selection === previous.selection
  )
    return;
  let selection = state.selection;
  if (
    state.selected !== previous.selected &&
    state.selection === previous.selection
  )
    selection = state.selected ? [state.selected] : [];
  const ids = new Set(state.session.project.components.map((c) => c.id));
  selection = selection.filter((id) => ids.has(id));
  const selected =
    state.selected && selection.includes(state.selected)
      ? state.selected
      : (selection.at(-1) ?? null);
  if (
    selected !== state.selected ||
    selection.length !== state.selection.length ||
    selection.some((id, i) => id !== state.selection[i])
  )
    useWorkbench.setState({ selected, selection });
});
export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function toast(notice: string) {
  clearTimeout(noticeTimer);
  useWorkbench.setState({ notice });
  noticeTimer = setTimeout(() => useWorkbench.setState({ notice: null }), 4000);
}
export function selectedReading() {
  const s = useWorkbench.getState();
  if (
    s.runBoardId !== boardKey(s.session?.project) ||
    !s.run ||
    s.run.revision !== s.session?.project.revision ||
    !s.selected
  )
    return null;
  return s.run.samples[s.cursor]?.readings[s.selected] ?? null;
}

export function usePresentedProject() {
  const project = useWorkbench((s) => s.session!.project);
  const moves = useWorkbench((s) => s.pendingMoves);
  const epoch = useWorkbench((s) => s.documentEpoch);
  return useMemo(
    () => presentProject(project, moves, epoch),
    [project, moves, epoch],
  );
}

function initialWorkspace(
  project: ProjectSnapshot,
): Pick<WorkbenchState, "view" | "boardView" | "workspace"> {
  const view =
    !project.assembly && !project.world && !project.components.length
      ? "schematic"
      : "3d";
  return {
    view,
    boardView: view,
    workspace: project.assembly || project.world ? "assembly" : "board",
  };
}
bindBoardScope(() => boardKey(useWorkbench.getState().session?.project));
