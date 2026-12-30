import { useEffect, useRef } from "react";
import { create } from "zustand";
import type {
  ApplyPcbLayout,
  CopperPolicy,
  PcbLayoutMode,
  PcbLayoutPreview,
  PcbLayoutRequest,
  ProjectSnapshot,
  SessionView,
} from "../../../../../packages/contracts";
import { boardKey, call, request } from "../../core/api";
import { message, toast, useWorkbench } from "../../core/store";
import { labFrozen, useLaboratory } from "../simulation/state";

type Status =
  | "idle"
  | "waiting"
  | "running"
  | "ready"
  | "error"
  | "ignored"
  | "applied";
type LayoutState = {
  source: string;
  status: Status;
  mode: PcbLayoutMode;
  copper: CopperPolicy;
  refresh: number;
  result: PcbLayoutPreview | null;
  error: string | null;
};

const defaults = { mode: "combined", copper: "preserve" } as const;
export const usePcb = create<LayoutState>(() => ({
  ...defaults,
  source: "",
  status: "idle",
  refresh: 0,
  result: null,
  error: null,
}));

function key(epoch: number, p: ProjectSnapshot) {
  return JSON.stringify([epoch, p.id, boardKey(p), p.revision]);
}
function currentSource() {
  const s = useWorkbench.getState();
  return s.session ? key(s.documentEpoch, s.session.project) : "";
}

export function openLayout(mode: PcbLayoutMode = "combined") {
  const w = useWorkbench.getState();
  if (!w.session || w.pending || w.busy) return;
  const s = usePcb.getState();
  const reuse =
    s.status === "ready" &&
    s.source === currentSource() &&
    s.mode === mode &&
    s.copper === "preserve";
  if (!reuse) recalculate(mode, "preserve");
  w.set({ dialog: "pcbLayout" });
}

export function recalculate(
  mode: PcbLayoutMode = "combined",
  copper: CopperPolicy = "preserve",
) {
  usePcb.setState((s) => ({
    mode,
    copper,
    refresh: s.refresh + 1,
    error: null,
    status: "waiting",
    result: null,
  }));
}

export function ignoreLayout() {
  usePcb.setState({
    ...defaults,
    source: currentSource(),
    status: "ignored",
    result: null,
    error: null,
  });
  useWorkbench.setState({ dialog: null });
}

// A PCB job has its own lifecycle. It never sets the global busy flag while
// computing, nor does it interrupt a text edit or enter the assistant history.
export function useLayoutController() {
  const project = useWorkbench((s) => s.session?.project);
  const epoch = useWorkbench((s) => s.documentEpoch);
  const pending = useWorkbench((s) => s.pending);
  const visible = useWorkbench(
    (s) => s.view === "schematic" && s.workspace === "board",
  );
  const open = useWorkbench((s) => s.dialog === "pcbLayout");
  const refresh = usePcb((s) => s.refresh);
  const previous = useRef<ProjectSnapshot | undefined>(undefined);
  const source = project ? key(epoch, project) : "";
  useEffect(() => {
    if (!project || pending) return;
    const state = usePcb.getState();
    const same = source === state.source;
    const last = previous.current;
    previous.current = project;
    // Edits can also come from the library, a pin in 3D or the assistant.
    const logicalEdit =
      last &&
      last.id === project.id &&
      boardKey(last) === boardKey(project) &&
      last.revision !== project.revision &&
      (JSON.stringify([last.nets, last.schematic]) !==
        JSON.stringify([project.nets, project.schematic]) ||
        project.components.some(
          (c, i) =>
            c.definitionId !== last.components[i]?.definitionId ||
            c.placementLocked !== last.components[i]?.placementLocked ||
            JSON.stringify(c.values) !==
              JSON.stringify(last.components[i]?.values),
        ));
    if (!open && !visible && !logicalEdit) return;
    if (
      !open &&
      same &&
      (state.status === "ignored" || state.status === "applied")
    )
      return;
    const options = open
      ? { mode: state.mode, copper: state.copper }
      : defaults;
    if (
      same &&
      state.result &&
      state.result.mode === options.mode &&
      state.result.copper === options.copper
    )
      return;
    if (!open && !project.components.length) {
      usePcb.setState({
        ...defaults,
        source,
        result: null,
        error: null,
        status: "idle",
      });
      return;
    }
    let live = true;
    let job: number | undefined;
    const fresh = () =>
      live && currentSource() === source && !useWorkbench.getState().pending;
    usePcb.setState({
      ...options,
      source,
      result: null,
      error: null,
      status: "waiting",
    });
    const timer = setTimeout(
      async () => {
        if (!fresh()) return;
        usePcb.setState({ status: "running" });
        const params: PcbLayoutRequest = {
          expectedRevision: project.revision,
          ...options,
        };
        const r = request<PcbLayoutPreview>("previewPcbLayout", {
          boardId: boardKey(project),
          ...params,
        });
        job = r.id;
        try {
          const result = await r.promise;
          if (
            fresh() &&
            result.revision === project.revision &&
            result.boardId === boardKey(project)
          )
            usePcb.setState({ status: "ready", result });
        } catch (e) {
          if (fresh()) usePcb.setState({ status: "error", error: message(e) });
        } finally {
          job = undefined;
        }
      },
      open ? 0 : 300,
    );
    return () => {
      live = false;
      clearTimeout(timer);
      if (job !== undefined)
        void call("cancel", { jobId: job }).catch(() => {});
    };
  }, [source, project, epoch, pending, visible, open, refresh]);
}

export async function applyLayout() {
  const { result, source } = usePcb.getState();
  const w = useWorkbench.getState();
  if (
    !result?.applicable ||
    w.pending ||
    w.busy ||
    source !== currentSource() ||
    labFrozen(useLaboratory.getState().frame)
  )
    return;
  const params: ApplyPcbLayout = {
    expectedRevision: result.revision,
    previewId: result.id,
  };
  const r = request<SessionView>("applyPcbLayout", {
    ...params,
    boardId: result.boardId,
  });
  w.set({
    busy: { id: r.id, label: "Application de l’implantation" },
    error: null,
  });
  try {
    const session = await r.promise;
    if (currentSource() !== source) return;
    usePcb.setState({
      ...defaults,
      source: key(w.documentEpoch, session.project),
      status: "applied",
      result: null,
      error: null,
    });
    w.set({
      session,
      dialog: null,
      playing: false,
      run: null,
      runBoardId: null,
      thermal: false,
      cursor: 0,
    });
    const remaining = session.airwires.length;
    toast(
      remaining
        ? `Implantation appliquée · ${remaining} liaison${remaining > 1 ? "s" : ""} à router.`
        : "Implantation appliquée · Connexions complètes.",
    );
  } catch (e) {
    usePcb.setState({ error: message(e), status: "error", result: null });
  } finally {
    w.set({ busy: null });
  }
}

export function proposedProject(
  p: ProjectSnapshot,
  result: PcbLayoutPreview,
): ProjectSnapshot {
  const poses = new Map(result.poses.map((pose) => [pose.id, pose]));
  return {
    ...p,
    traces: result.traces,
    vias: result.vias,
    components: p.components.map((c) =>
      poses.has(c.id) ? { ...c, ...poses.get(c.id)! } : c,
    ),
  };
}
