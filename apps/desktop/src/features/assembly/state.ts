import { create } from "zustand";
import type { Terminal } from "../../../../../packages/contracts";
import { boardKey, call, type SessionView } from "../../core/api";
import { message, useWorkbench } from "../../core/store";
export const useAssemblyUi = create<{
  worldMount: string | null;
  worldId: string;
  worldTab: "objects" | "devices" | "water";
  selected: string | null;
  selection: string[];
  hiddenParts: string[];
  wiring: boolean;
  endpoints: Terminal[];
  section: "assembly" | "draw" | "wire" | "environment";
}>(() => ({
  worldMount: null,
  worldId: "",
  worldTab: "objects",
  selected: null,
  selection: [],
  hiddenParts: [],
  wiring: false,
  endpoints: [],
  section: "assembly",
}));
let navigation = 0;
export function showAssembly() {
  navigation++;
  const s = useWorkbench.getState();
  if (s.workspace === "assembly") return;
  useWorkbench.setState({
    workspace: "assembly",
    boardView: s.view,
    view: "3d",
    tool: "select",
  });
}
export function setAssemblySection(
  section: ReturnType<typeof useAssemblyUi.getState>["section"],
) {
  showAssembly();
  useAssemblyUi.setState({
    section,
    wiring: section === "wire",
    endpoints: [],
    ...(section === "environment"
      ? { selection: [], selected: null }
      : { worldId: "" }),
  });
  useWorkbench.setState({ rightTab: "properties", tool: "select" });
}
export async function enterBoard(
  id: string,
  openPcb = false,
  keepAssembly = false,
) {
  const ticket = ++navigation,
    state = useWorkbench.getState();
  if (!state.session) return false;
  let session = state.session;
  const changed = boardKey(session.project) !== id;
  if (changed) {
    if (state.pending || state.busy) return false;
    try {
      session = await call<SessionView>("session", { boardId: id });
    } catch (e) {
      if (ticket === navigation) useWorkbench.setState({ error: message(e) });
      return false;
    }
  }
  const now = useWorkbench.getState();
  if (
    (changed && (now.pending || now.busy)) ||
    ticket !== navigation ||
    now.documentEpoch !== state.documentEpoch ||
    now.session?.project.revision !== session.project.revision
  )
    return false;
  useWorkbench.setState({
    session,
    workspace: keepAssembly ? "assembly" : "board",
    tool: "select",
    view: keepAssembly
      ? "3d"
      : openPcb
        ? "pcb"
        : now.workspace === "board"
          ? now.view
          : now.boardView,
    ...(changed ? { selected: null, selection: [] } : {}),
  });
  return true;
}
useWorkbench.subscribe((s, prev) => {
  if (s.documentEpoch !== prev.documentEpoch)
    useAssemblyUi.setState({
      worldMount: null,
      worldId: "",
      worldTab: "objects",
      selected: null,
      selection: [],
      hiddenParts: [],
      endpoints: [],
      wiring: false,
      section:
        s.session?.project.world && !s.session.project.assembly
          ? "environment"
          : "assembly",
    });
  else if (s.session?.project !== prev.session?.project) {
    if (boardKey(s.session?.project) !== boardKey(prev.session?.project))
      useAssemblyUi.setState({
        worldMount: null,
        worldId: "",
        worldTab: "objects",
      });
    const ui = useAssemblyUi.getState();
    const a = s.session?.project.assembly;
    if (!a) {
      if (prev.session?.project.assembly)
        useAssemblyUi.setState({
          selected: null,
          selection: [],
          hiddenParts: [],
        });
      return;
    }
    const hiddenParts = ui.hiddenParts.filter((id) =>
      a.parts.some((part) => part.id === id),
    );
    if (hiddenParts.length !== ui.hiddenParts.length)
      useAssemblyUi.setState({ hiddenParts });
    if (!ui.selection.length) return;
    const ids = new Set([...a.mounts, ...a.parts, ...a.wires].map((v) => v.id));
    for (const mount of a.mounts) {
      const components =
        mount.designId === a.active
          ? s.session!.project.components
          : a.designs.find((d) => d.id === mount.designId)?.components;
      for (const c of components ?? []) ids.add(mount.id + "/" + c.id);
    }
    const selection = ui.selection.filter((id) => ids.has(id));
    if (selection.length !== ui.selection.length)
      useAssemblyUi.setState({ selection, selected: selection.at(-1) ?? null });
  }
});

export function selectAssemblyEntity(id: string | null, additive = false) {
  const current = useAssemblyUi.getState().selection;
  const selection = !id
    ? []
    : !additive
      ? [id]
      : current.includes(id)
        ? current.filter((v) => v !== id)
        : [...current, id];
  useAssemblyUi.setState({
    selection,
    selected: selection.at(-1) ?? null,
    worldId: "",
  });
}
useAssemblyUi.subscribe((s, prev) => {
  if (s.selected !== prev.selected && s.selection === prev.selection)
    selectAssemblyEntity(s.selected);
});

export function selectWorldEntity(worldId: string, device = false) {
  useAssemblyUi.setState({
    selected: null,
    selection: [],
    worldId,
    ...(worldId ? ({ worldTab: device ? "devices" : "objects" } as const) : {}),
  });
}

export async function inspectMountedWorld(
  designId: string,
  mountId: string,
  id: string,
  device = false,
) {
  const epoch = useWorkbench.getState().documentEpoch;
  showAssembly();
  if (!(await enterBoard(designId, false, true))) return;
  const state = useWorkbench.getState();
  if (
    state.documentEpoch !== epoch ||
    state.workspace !== "assembly" ||
    boardKey(state.session?.project) !== designId
  )
    return;
  useAssemblyUi.setState({ worldMount: mountId });
  state.select(device ? id : null);
  selectWorldEntity(id, device);
  useWorkbench.setState({ rightTab: "properties" });
}
