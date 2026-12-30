import { boardKey } from "../../core/api";
import { useWorkbench } from "../../core/store";
import { labFrozen, useLaboratory } from "../simulation/state";
import { simulationMode, useSimulationChoice } from "../simulation/workflow";

export function useInspectionSample() {
  const project = useWorkbench((s) => s.session?.project);
  const mode = simulationMode(
    project,
    useSimulationChoice((s) => s.mode),
  );
  const sample = useLaboratory((s) => {
    if (
      s.sourceBoard !== boardKey(project) ||
      mode !== "laboratory" ||
      (!labFrozen(s.frame) && s.frame?.revision !== project?.revision)
    )
      return undefined;
    return s.inspect === null ? s.frame?.sample : s.history[s.inspect];
  });
  const analysis = useWorkbench((s) =>
    s.runBoardId === boardKey(s.session?.project) &&
    s.run &&
    s.run.revision === project?.revision
      ? s.run.samples[s.cursor]
      : undefined,
  );
  return mode === "laboratory"
    ? sample
    : mode === "assembly"
      ? undefined
      : analysis;
}
