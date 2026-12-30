import { create } from "zustand";
import { call, request, boardKey } from "../../core/api";
import { message, useWorkbench } from "../../core/store";
import type {
  SimulationControl,
  SimulationFrame,
  SimulationRecipe,
  SimulationSample,
  SimulationStimulus,
  SimulationTrace,
  Vector3,
} from "../../../../../packages/contracts";

type LabState = {
  objectMoves: Record<string, { token: number; position: Vector3 }>;
  moveObject: (id: string, position: Vector3) => Promise<boolean>;
  programSource: string | null;
  sourceBoard: string | null;
  sourceName: string;
  recipeBoard: string | null;
  frame: SimulationFrame | null;
  trace: SimulationTrace | null;
  recipe: SimulationRecipe | null;
  pending: boolean;
  error: string | null;
  window: number;
  end: number | null;
  history: SimulationSample[];
  inspect: number | null;
  configure: (recipe: SimulationRecipe) => void;
  load: () => Promise<void>;
  start: (
    program?: boolean,
    source?: import("../../core/api").ProjectSnapshot,
  ) => Promise<void>;
  control: (control: SimulationControl) => Promise<void>;
  input: (
    input: Omit<SimulationStimulus, "time"> | SimulationStimulus,
  ) => Promise<boolean>;
  close: () => Promise<void>;
  refresh: () => Promise<void>;
  setWindow: (window: number, end?: number | null) => void;
};
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let queue = Promise.resolve();
let lastTrace = 0;
let polling = false;
let objectMoveToken = 0;
let objectMoveQueue = Promise.resolve();
let queuedObjectMoves = 0;
let loadedEpoch = -1,
  loadedRecipe = "";
export const labFrozen = (frame: SimulationFrame | null) =>
  !!frame && ["running", "paused", "stepping"].includes(frame.status);
export const useLaboratory = create<LabState>((set, get) => ({
  objectMoves: {},
  moveObject: async (id, position) => {
    const frame = get().frame;
    if (!frame || !labFrozen(frame) || get().inspect !== null) return false;
    if (queuedObjectMoves >= 32) {
      set({ error: "Trop de déplacements en attente. Patientez un instant." });
      return false;
    }
    queuedObjectMoves++;
    const token = ++objectMoveToken;
    set({ objectMoves: { ...get().objectMoves, [id]: { token, position } } });
    const job = objectMoveQueue
      .then(async () => {
        if (
          get().frame?.sessionId !== frame.sessionId ||
          !labFrozen(get().frame) ||
          get().inspect !== null
        )
          return false;
        return get().input({
          type: "moveObject",
          objectId: id,
          position,
          time: get().frame!.sample.time,
        });
      })
      .finally(() => {
        queuedObjectMoves--;
        if (get().objectMoves[id]?.token === token) {
          const { [id]: _, ...remaining } = get().objectMoves;
          set({ objectMoves: remaining });
        }
      });
    objectMoveQueue = job.then(() => {});
    return job;
  },
  sourceBoard: null,
  sourceName: "",
  recipeBoard: null,
  programSource: null,
  frame: null,
  trace: null,
  recipe: null,
  pending: false,
  error: null,
  window: 2,
  end: null,
  history: [],
  inspect: null,
  configure: (recipe) => {
    const before = get().recipe;
    set({ recipe });
    if (
      get().frame &&
      JSON.stringify(before?.probes) !== JSON.stringify(recipe.probes)
    )
      void get().control({ type: "probes", probes: recipe.probes });
  },
  load: async () => {
    if (get().frame) return;
    const workbench = useWorkbench.getState(),
      project = workbench.session?.project;
    if (!project) return;
    const revision = project.revision,
      epoch = workbench.documentEpoch,
      key = boardKey(project),
      signature = key + JSON.stringify(project.simulationRecipe);
    try {
      let recipe = await call<SimulationRecipe>("simulationRecipe");
      if (
        !get().frame &&
        epoch === useWorkbench.getState().documentEpoch &&
        key === boardKey(useWorkbench.getState().session?.project) &&
        revision === useWorkbench.getState().session?.project.revision
      ) {
        const before = get().recipe;
        if (before && loadedEpoch === epoch && loadedRecipe === signature) {
          const ids = new Set(project.components.map((c) => c.id)),
            nets = new Set(project.nets.map((n) => n.id));
          recipe = {
            ...before,
            physics: {
              ...recipe.physics,
              ...Object.fromEntries(
                Object.entries(before.physics).filter(([id]) => ids.has(id)),
              ),
            },
            probes: before.probes.filter((probe) =>
              probe.type === "component"
                ? ids.has(probe.componentId)
                : nets.has(probe.positive) && nets.has(probe.negative),
            ),
            stimuli: before.stimuli.filter(
              (input) =>
                !("componentId" in input) || ids.has(input.componentId),
            ),
            firmware:
              before.firmware && ids.has(before.firmware.componentId)
                ? before.firmware
                : recipe.firmware,
          };
        }
        loadedEpoch = epoch;
        loadedRecipe = signature;
        set({ recipe, recipeBoard: key });
      }
    } catch (e) {
      set({ error: message(e) });
    }
  },
  start: async (program = false, source) => {
    if (labFrozen(get().frame)) {
      set({
        error: "Arrêtez l’essai actuel avant de relancer une simulation.",
      });
      return;
    }
    if (get().pending || useWorkbench.getState().pending) return;
    set({ pending: true, error: null });
    try {
      if (get().frame) await get().close();
      const p = source ?? useWorkbench.getState().session!.project;
      const key = boardKey(p);
      const existing = get().recipeBoard === key ? get().recipe : null;
      const recipe = structuredClone(
        existing ??
          (await call<SimulationRecipe>("simulationRecipe", { boardId: key })),
      );
      if (recipe.firmware)
        recipe.firmware.mode = program ? "program" : recipe.firmware.mode;
      if (program && !recipe.firmware)
        throw new Error(
          "Ajoutez un ESP32 compatible au circuit avant de simuler le programme.",
        );
      set({ recipe, recipeBoard: key });
      if (recipe.firmware?.mode === "program") {
        const build = request("compile", { boardId: key });
        useWorkbench.setState({
          busy: { id: build.id, label: "Préparation du programme C++" },
          error: null,
        });
        try {
          await build.promise;
          const status = await call<{
            engines: import("../../../../../packages/contracts").EngineStatus[];
          }>("engines");
          useWorkbench.setState({ engines: status.engines });
        } finally {
          useWorkbench.setState({ busy: null });
        }
      }
      const frame = await call<SimulationFrame>("simulationStart", {
        boardId: key,
        expectedRevision: p.revision,
        recipe,
      });
      set({
        sourceBoard: key,
        sourceName: p.assembly?.activeName ?? p.name,
        programSource:
          recipe.firmware?.mode === "program" ? p.firmware.source : null,
        frame,
        trace: null,
        history: [frame.sample],
        inspect: null,
        end: null,
      });
      lastTrace = 0;
      generation++;
      schedulePoll(generation);
      useWorkbench.setState({ playing: false });
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set({ pending: false });
    }
  },
  control: async (control) => {
    const sessionId = get().frame?.sessionId;
    if (!sessionId) return;
    const job = queue.then(async () => {
      try {
        const frame = await call<SimulationFrame>("simulationControl", {
          sessionId,
          control,
        });
        if (get().frame?.sessionId !== sessionId) return;
        if (frame.sequence < (get().frame?.sequence ?? 0)) return;
        set({
          frame,
          error: null,
          inspect: null,
          ...(control.type === "reset"
            ? { trace: null, history: [frame.sample], end: null }
            : {}),
        });
        lastTrace = 0;
        if (!polling) schedulePoll(generation);
      } catch (e) {
        if (get().frame?.sessionId === sessionId) set({ error: message(e) });
      }
    });
    queue = job;
    await job;
  },
  input: async (input) => {
    const frame = get().frame;
    if (!frame) return false;
    const token = generation;
    // Apply immediately in the worker; null time is resolved against its virtual clock.
    const stimulus = {
      ...input,
      time: frame.sample.time,
    } as SimulationStimulus;
    try {
      const next = await call<SimulationFrame>("simulationControl", {
        sessionId: frame.sessionId,
        control: { type: "input", stimulus },
        immediate: true,
      });
      if (token !== generation || get().frame?.sessionId !== frame.sessionId)
        return false;
      set({
        ...(next.sequence >= get().frame!.sequence ? { frame: next } : {}),
        error: null,
        inspect: null,
      });
      const applied = { ...stimulus, time: next.sample.time };
      const recipe = get().recipe;
      if (recipe)
        set({ recipe: { ...recipe, stimuli: [...recipe.stimuli, applied] } });
      lastTrace = 0;
      return true;
    } catch (e) {
      if (token === generation) set({ error: message(e) });
      return false;
    }
  },
  close: async () => {
    const frame = get().frame;
    generation++;
    clearTimeout(timer);
    // Detach before awaiting IPC: consecutive project edits can both request a
    // close, and a late reply must never erase a newly started experiment.
    set({
      sourceBoard: null,
      sourceName: "",
      frame: null,
      trace: null,
      history: [],
      inspect: null,
      objectMoves: {},
    });
    if (frame) await call("simulationClose", { sessionId: frame.sessionId });
  },
  refresh: async () => {
    const frame = get().frame;
    if (!frame || polling) return;
    polling = true;
    try {
      const next = await call<SimulationFrame>("simulationRead", {
        sessionId: frame.sessionId,
      });
      if (get().frame?.sessionId !== frame.sessionId) return;
      if (next.sequence < (get().frame?.sequence ?? 0)) return;
      const history = get().history;
      const last = history.at(-1);
      if (next.events.length === frame.events.length)
        next.events = frame.events;
      if (next.warnings.length === frame.warnings.length)
        next.warnings = frame.warnings;
      set({
        frame: next,
        history:
          get().inspect !== null
            ? history
            : !last || next.sample.time > last.time
              ? [...history.slice(-599), next.sample]
              : history,
      });
      if (
        lastTrace === 0 ||
        (performance.now() - lastTrace > 180 &&
          next.sequence !== frame.sequence)
      ) {
        const end = get().end ?? next.sample.time;
        const trace = await call<SimulationTrace>("simulationTrace", {
          sessionId: next.sessionId,
          start: Math.max(0, end - get().window),
          end,
          pixels: 900,
        });
        if (get().frame?.sessionId === next.sessionId) set({ trace });
        lastTrace = performance.now();
      }
    } catch (e) {
      if (get().frame?.sessionId !== frame.sessionId) return;
      set({ error: message(e) });
      clearTimeout(timer);
      generation++;
    } finally {
      polling = false;
    }
  },
  setWindow: (window, end = null) => {
    set({ window, end });
    lastTrace = 0;
    void get().refresh();
  },
}));
function schedulePoll(token: number) {
  clearTimeout(timer);
  timer = setTimeout(
    async () => {
      if (token !== generation || !useLaboratory.getState().frame) return;
      await useLaboratory.getState().refresh();
      if (token === generation) schedulePoll(token);
    },
    typeof document !== "undefined" && document.hidden
      ? 750
      : useLaboratory.getState().frame?.status === "running" ||
          useLaboratory.getState().frame?.status === "stepping"
        ? 50
        : 500,
  );
}
export function laboratorySample() {
  const s = useLaboratory.getState();
  return s.inspect === null ? s.frame?.sample : s.history[s.inspect];
}
