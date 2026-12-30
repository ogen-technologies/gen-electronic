import { boardKey, call, type SessionView } from "../../core/api";
import { create } from "zustand";
import type { ProjectSnapshot } from "../../../../../packages/contracts";
import { useWorkbench } from "../../core/store";
import { usePreferences } from "../../core/preferences";
import { labFrozen, useLaboratory } from "./state";
import {
  startConfiguredTest,
  stopTest,
  useMachineTest,
} from "../assembly/test-state";

export type SimulationMode =
  | "assembly"
  | "laboratory"
  | "interactive"
  | "detailed";
export const useSimulationChoice = create<{
  mode: SimulationMode | null;
  board: string | null;
}>(() => ({ mode: null, board: null }));

export function simulationMode(
  project: ProjectSnapshot | undefined,
  choice: SimulationMode | null,
): SimulationMode {
  if (choice && (choice !== "assembly" || project?.assembly)) return choice;
  const a = project?.assembly;
  return a && (a.plant || a.parts.length || a.wires.length)
    ? "assembly"
    : "laboratory";
}
export function simulationBoard(p: ProjectSnapshot, requested: string | null) {
  return requested &&
    (requested === boardKey(p) ||
      p.assembly?.designs.some((d) => d.id === requested))
    ? requested
    : boardKey(p);
}
export async function chooseSimulation(mode: SimulationMode, board?: string) {
  const w = useWorkbench.getState(),
    lab = useLaboratory.getState();
  if (
    !w.session ||
    w.busy ||
    w.pending ||
    lab.pending ||
    labFrozen(lab.frame) ||
    useMachineTest.getState().job !== null
  )
    return;
  if (mode === "assembly" && !w.session.project.assembly) return;
  useSimulationChoice.setState({
    mode,
    board: simulationBoard(
      w.session.project,
      board ?? useSimulationChoice.getState().board,
    ),
  });
}
export async function toggleSimulation() {
  const w = useWorkbench.getState(),
    lab = useLaboratory.getState();
  if (useMachineTest.getState().job !== null) return stopTest();
  if (labFrozen(lab.frame)) return lab.control({ type: "stop" });
  if (w.busy) {
    if (lab.pending || w.busy.kind === "analysis") await w.cancel();
    return;
  }
  if (w.pending || lab.pending || !w.session) return;
  usePreferences.getState().set({ bottomPanelCollapsed: false });
  const mode = simulationMode(
    w.session.project,
    useSimulationChoice.getState().mode,
  );
  if (mode === "assembly") return startConfiguredTest();
  const board = simulationBoard(
    w.session.project,
    useSimulationChoice.getState().board,
  );
  if (mode !== "laboratory") return w.simulate(board, mode);
  try {
    const source =
      board === boardKey(w.session.project)
        ? w.session.project
        : (await call<SessionView>("session", { boardId: board })).project;
    if (useWorkbench.getState().documentEpoch === w.documentEpoch)
      await lab.start(false, source);
  } catch (e) {
    useWorkbench.setState({ error: String(e) });
  }
}
useWorkbench.subscribe((s, prev) => {
  if (s.documentEpoch !== prev.documentEpoch)
    useSimulationChoice.setState({
      mode: null,
      board: s.session ? boardKey(s.session.project) : null,
    });
});
useLaboratory.subscribe((s, prev) => {
  if (s.frame && s.frame.sessionId !== prev.frame?.sessionId)
    useSimulationChoice.setState({ mode: "laboratory", board: s.sourceBoard });
});
