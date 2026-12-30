import { openAssistant } from "../../core/panes";
import { create } from "zustand";
import type {
  DesignReview,
  ProjectSnapshot,
  StudyResult,
} from "../../../../../packages/contracts";
import { request } from "../../core/api";
import { useWorkbench, message, toast } from "../../core/store";
import { studyRequest, type StudyDraft } from "./model";
export const useStudy = create<{
  draft: StudyDraft | null;
  result: StudyResult | null;
  error: string | null;
}>(() => ({ draft: null, result: null, error: null }));
export async function executeStudy(p: ProjectSnapshot, draft: StudyDraft) {
  if (useWorkbench.getState().busy || useWorkbench.getState().pending) return;
  useStudy.setState({ draft, error: null });
  try {
    const input = studyRequest(p, draft);
    const job = request<StudyResult>("runStudy", input);
    useWorkbench.setState({
      busy: { id: job.id, label: "Étude des variantes" },
      playing: false,
      error: null,
    });
    const result = await job.promise;
    useStudy.setState({ result });
    toast(`${result.points.length} variantes calculées · projet conservé.`);
  } catch (e) {
    useStudy.setState({ error: message(e) });
  } finally {
    useWorkbench.setState({ busy: null });
  }
}
export async function proposeStudyPoint(
  result: StudyResult,
  pointIndex: number,
) {
  if (useWorkbench.getState().busy || useWorkbench.getState().pending) return;
  const job = request<DesignReview>("studyPropose", {
    studyId: result.id,
    pointIndex,
  });
  useWorkbench.setState({
    busy: { id: job.id, label: "Aperçu des valeurs de la variante" },
    error: null,
  });
  useStudy.setState({ error: null });
  try {
    const review = await job.promise;
    useWorkbench.setState({ assistantReview: review });
    openAssistant();
  } catch (e) {
    useStudy.setState({ error: message(e) });
  } finally {
    useWorkbench.setState({ busy: null });
  }
}


type StudyPanelState = ReturnType<typeof useStudy.getState>;
const byBoard = new Map<string, StudyPanelState>();
useWorkbench.subscribe((next, prev) => {
  const before = prev.session?.project.assembly?.active ?? "main";
  const after = next.session?.project.assembly?.active ?? "main";
  if (next.documentEpoch !== prev.documentEpoch) {
    byBoard.clear();
    useStudy.setState({draft:null,result:null,error:null});
  } else if (before !== after) {
    byBoard.set(before,useStudy.getState());
    useStudy.setState(byBoard.get(after) ?? {draft:null,result:null,error:null});
  }
});
