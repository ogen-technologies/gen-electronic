import { create } from "zustand";
import { call, request } from "../../core/api";
import { useWorkbench } from "../../core/store";
import type {
  MachineReport,
  MachineSample,
} from "../../../../../packages/contracts";
type TestSettings = {
  duration: number;
  mechanicalOnly: boolean;
  fault: string;
};
export function defaultTestSettings(hasPlant: boolean): TestSettings {
  return {
    duration: hasPlant ? 3 : 0.65,
    mechanicalOnly: hasPlant,
    fault: "normal",
  };
}
export function startConfiguredTest() {
  const plant = !!useWorkbench.getState().session?.project.assembly?.plant;
  const { duration, mechanicalOnly, fault } =
    useMachineTest.getState().settings ?? defaultTestSettings(plant);
  return runTest(
    duration,
    fault === "blocked",
    !mechanicalOnly && fault.startsWith("wire/") ? fault.slice(5) : null,
    plant && mechanicalOnly,
  );
}
export const useMachineTest = create<{
  settings: TestSettings | null;
  historyRevision: number;
  report: MachineReport | null;
  live: MachineSample | null;
  preview: MachineSample | null;
  job: number | null;
  error: string;
  cursor: number;
}>(() => ({
  settings: null,
  historyRevision: 0,
  live: null,
  preview: null,
  report: null,
  job: null,
  error: "",
  cursor: 0,
}));
export function machineSample(s: ReturnType<typeof useMachineTest.getState>) {
  return s.job === null ? (s.live ?? s.report?.samples[s.cursor]) : s.preview;
}
export async function runTest(
  duration: number,
  blocked: boolean,
  unplug: string | null,
  mechanicalOnly = false,
) {
  const p = useWorkbench.getState().session?.project;
  if (!p || useMachineTest.getState().job !== null) return;
  const job = request<MachineReport>("machineRun", {
    expectedRevision: p.revision,
    duration,
    blocked,
    unplug,
    mechanicalOnly,
  });
  useMachineTest.setState({
    job: job.id,
    report: null,
    preview: null,
    cursor: 0,
    error: "",
  });
  let timer: ReturnType<typeof setTimeout>;
  const poll = async () => {
    if (useMachineTest.getState().job !== job.id) return;
    try {
      const preview = await call<MachineSample | null>("machinePreview", {
        jobId: job.id,
      });
      const current = useMachineTest.getState();
      if (
        current.job === job.id &&
        preview &&
        preview.time !== current.preview?.time
      )
        useMachineTest.setState({ preview });
    } catch {
      // The job result reports errors independently of preview delivery.
    }
    if (useMachineTest.getState().job === job.id) timer = setTimeout(poll, 150);
  };
  timer = setTimeout(poll, 150);
  try {
    const report = await job.promise;
    if (useMachineTest.getState().job === job.id)
      useMachineTest.setState({
        report,
        job: null,
        preview: null,
        cursor: Math.max(0, report.samples.length - 1),
      });
  } catch (e) {
    if (useMachineTest.getState().job === job.id)
      useMachineTest.setState({ error: String(e), job: null, preview: null });
  } finally {
    clearTimeout(timer);
  }
}
export function stopTest() {
  const id = useMachineTest.getState().job;
  if (id !== null)
    void call("cancel", { jobId: id }).catch((e) =>
      useMachineTest.setState({ error: String(e) }),
    );
}
useWorkbench.subscribe((s, prev) => {
  if (
    s.documentEpoch !== prev.documentEpoch ||
    s.session?.project.revision !== prev.session?.project.revision
  ) {
    stopTest();
    useMachineTest.setState({
      report: null,
      live: null,
      preview: null,
      job: null,
      cursor: 0,
      error: "",
      ...(s.documentEpoch !== prev.documentEpoch ? { settings: null } : {}),
    });
  }
});
