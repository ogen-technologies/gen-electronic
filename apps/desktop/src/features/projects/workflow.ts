import type {
  CreateProjectRequest,
  ProjectStart,
} from "../../../../../packages/contracts";
import { useMachineTest } from "../assembly/test-state";
import { labFrozen, useLaboratory } from "../simulation/state";
import { useWorkbench } from "../../core/store";

const documentBusy = (s: ReturnType<typeof useWorkbench.getState>) =>
  !s.session || !!s.busy;
const laboratoryBusy = (s: ReturnType<typeof useLaboratory.getState>) =>
  labFrozen(s.frame) || s.pending;
const machineBusy = (s: ReturnType<typeof useMachineTest.getState>) =>
  s.job !== null;

export function useProjectCreationLocked() {
  const document = useWorkbench(documentBusy);
  const laboratory = useLaboratory(laboratoryBusy);
  const machine = useMachineTest(machineBusy);
  return document || laboratory || machine;
}

export function openNewProject(examples = false) {
  if (
    documentBusy(useWorkbench.getState()) ||
    laboratoryBusy(useLaboratory.getState()) ||
    machineBusy(useMachineTest.getState())
  )
    return;
  useWorkbench.setState({
    dialog: examples ? "examples" : "newProject",
    error: null,
  });
}

export async function createProject(start: ProjectStart, saveFirst: boolean) {
  const before = useWorkbench.getState();
  if (
    !before.session ||
    (before.dialog !== "newProject" && before.dialog !== "examples")
  )
    return;
  if (saveFirst && before.session.dirty) {
    await before.operation("save");
    const saved = useWorkbench.getState();
    if (
      !saved.session ||
      saved.session.dirty ||
      saved.error ||
      saved.dialog !== before.dialog ||
      saved.documentEpoch !== before.documentEpoch
    )
      return;
  }
  const request: CreateProjectRequest = {
    id: crypto.randomUUID(),
    expectedRevision: before.session.project.revision,
    start,
  };
  await before.operation("createProject", request);
}
