import { useMachineTest } from "../assembly/test-state";
import {useAssemblyUi} from "../assembly/state";
import { create } from "zustand";
import type {
  AssistantMode,
  AssistantTarget,
  AssistantTurn,
  DesignReview,
  ChangeProposal,
  ProposalApplication,
  AssistantStatus,
} from "../../../../../packages/contracts";
import { call, request } from "../../core/api";
import { useWorkbench, message, toast } from "../../core/store";
export type ThreadKey = "help" | "design-currentProject" | "design-newBoard" | "design-assembly";
export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  revision: number;
}
export interface AssistantThread {
  draft: string;
  messages: ChatMessage[];
  review: DesignReview | null;
  error: string | null;
  applied: string[];
}
const empty = (): AssistantThread => ({
  draft: "",
  messages: [],
  review: null,
  error: null,
  applied: [],
});
const threads = (): Record<ThreadKey, AssistantThread> => ({
  help: empty(),
  "design-currentProject": empty(),
  "design-newBoard": empty(),
  "design-assembly": empty(),
});
export const threadKey = (
  mode: AssistantMode,
  target: AssistantTarget,
): ThreadKey => (mode === "help" ? "help" : `design-${target}`);
let serial = 0;
const preserveBrief = (messages: ChatMessage[]) =>
  messages.length > 24 ? [messages[0]!, ...messages.slice(-23)] : messages;
/** Keep the original brief and the newest exchanges; disclose the bounded history in the UI. */
export function conversationContext(messages: ChatMessage[]): AssistantTurn[] {
  const selected =
    messages.length <= 8 ? messages : [messages[0]!, ...messages.slice(-7)];
  const result = selected.map(({ role, text }) => ({ role, content: text }));
  const bytes = (turns: AssistantTurn[]) =>
    turns.reduce((n, t) => n + new TextEncoder().encode(t.content).length, 0);
  while (bytes(result) > 32000 && result.length > 1) result.splice(1, 1);
  return result;
}
interface AssistantState {
  mode: AssistantMode;
  target: AssistantTarget;
  epoch: number;
  threads: Record<ThreadKey, AssistantThread>;
  sending: ThreadKey | null;
  checking: boolean;
  checkedAt: number;
  ensureContext: () => void;
  chooseMode: (mode: AssistantMode) => void;
  chooseTarget: (target: AssistantTarget) => void;
  draft: (text: string) => void;
  prepare: (mode: AssistantMode, text: string) => void;
  clear: () => void;
  send: () => Promise<void>;
  probe: () => Promise<void>;
  runTool: (method: "designReview" | "optimizePlacement") => Promise<void>;
  apply: (proposal: ChangeProposal, threadId?: ThreadKey) => Promise<void>;
  dismiss: (id: string, threadId?: ThreadKey) => Promise<void>;
}
export const useAssistant = create<AssistantState>((set, get) => {
  const update = (key: ThreadKey, patch: Partial<AssistantThread>) =>
    set((s) => ({
      threads: { ...s.threads, [key]: { ...s.threads[key], ...patch } },
    }));
  const active = () => threadKey(get().mode, get().target);
  const receive = (key: ThreadKey, review: DesignReview) => {
    update(key, {
      review,
      error: null,
      draft: "",
      applied: [],
      messages: preserveBrief([
        ...get().threads[key].messages,
        {
          id: ++serial,
          role: "assistant",
          text: review.summary,
          revision: review.revision,
        },
      ]),
    });
  };
  return {
    mode: "help",
    target: "currentProject",
    epoch: 0,
    threads: threads(),
    sending: null,
    checking: false,
    checkedAt: 0,
    ensureContext: () => {
      const epoch = useWorkbench.getState().documentEpoch;
      if (epoch !== get().epoch) set({ epoch, threads: threads() });
    },
    chooseMode: (mode) => {
      if (!get().sending) set({ mode });
    },
    chooseTarget: (target) => {
      if (!get().sending) set({ target });
    },
    draft: (text) => update(active(), { draft: text, error: null }),
    prepare: (mode, text) => {
      if (get().sending) return;
      get().ensureContext();
      set({ mode, target: "currentProject" });
      update(threadKey(mode, "currentProject"), { draft: text, error: null });
    },
    clear: () => {
      if (!get().sending) update(active(), empty());
    },
    probe: async () => {
      if (get().checking) return;
      set({ checking: true });
      try {
        const status = await call<AssistantStatus>("assistantProbe");
        useWorkbench.setState({ assistantStatus: status });
      } catch (error) {
        const before = useWorkbench.getState().assistantStatus;
        if (before)
          useWorkbench.setState({
            assistantStatus: {
              ...before,
              ready: false,
              detail: message(error),
            },
          });
      } finally {
        set({ checking: false, checkedAt: Date.now() });
      }
    },
    send: async () => {
      get().ensureContext();
      const workbench = useWorkbench.getState();
      if (
        !workbench.session ||
        workbench.busy ||
        workbench.pending ||
        get().sending
      )
        return;
      const key = active(),
        before = get().threads[key],
        text = before.draft.trim();
      if (!text) return;
      if (new TextEncoder().encode(text).length > 8000) {
        update(key, {
          error: "La demande dépasse 8 000 octets. Raccourcissez-la.",
        });
        return;
      }
      const epoch = get().epoch,
        revision = workbench.session.project.revision;
      const test=useMachineTest.getState();
      const recording=test.report?.revision===revision?test.report:null;
      const r = request<DesignReview>("assistantAsk", {
        prompt: text,
        mode: get().mode,
        target: get().target,
        history: conversationContext(before.messages),
        view: workbench.view,
        selected: get().target==="assembly"?useAssemblyUi.getState().selected:workbench.selected,
        recordedSample:recording && (get().mode==="help" || get().target==="assembly")?{recording:recording.recording,time:recording.samples[test.cursor]?.time??0}:null,
      });
      const user = { id: ++serial, role: "user" as const, text, revision };
      update(key, {
        error: null,
        messages: [...before.messages, user],
        review: null,
      });
      set({ sending: key });
      useWorkbench.setState({
        busy: {
          id: r.id,
          label:
            get().mode === "help"
              ? "Réponse de l’assistant local"
              : "Conception et validation du circuit",
        },
        error: null,
      });
      try {
        const review = await r.promise;
        if (useWorkbench.getState().documentEpoch === epoch)
          receive(key, review);
      } catch (error) {
        if (useWorkbench.getState().documentEpoch === epoch)
          update(key, { messages: before.messages, error: message(error) });
      } finally {
        set({ sending: null });
        if (useWorkbench.getState().busy?.id === r.id)
          useWorkbench.setState({ busy: null });
      }
    },
    runTool: async (method) => {
      const w = useWorkbench.getState();
      if (w.busy || w.pending || get().sending) return;
      get().ensureContext();
      set({ mode: "design", target: "currentProject" });
      const key = threadKey("design", "currentProject"),
        epoch = get().epoch;
      const r = request<DesignReview>(method);
      set({ sending: key });
      update(key, { error: null });
      useWorkbench.setState({
        busy: {
          id: r.id,
          label:
            method === "designReview"
              ? "Analyse du dimensionnement"
              : "Optimisation du placement",
        },
        error: null,
      });
      try {
        const review = await r.promise;
        if (useWorkbench.getState().documentEpoch === epoch)
          receive(key, review);
      } catch (error) {
        if (useWorkbench.getState().documentEpoch === epoch)
          update(key, { error: message(error) });
      } finally {
        set({ sending: null });
        if (useWorkbench.getState().busy?.id === r.id)
          useWorkbench.setState({ busy: null });
      }
    },
    apply: async (proposal, threadId) => {
      const w = useWorkbench.getState();
      if (w.busy || w.pending) return;
      const key = threadId ?? active(),
        r = request<ProposalApplication>("assistantApply", {
          proposalId: proposal.id,
        });
      useWorkbench.setState({
        busy: { id: r.id, label: "Application de la proposition" },
        error: null,
      });
      try {
        const result = await r.promise;
        useWorkbench.setState({
          session: result.session,
          playing: false,
          error: result.auditWarning,
          ...(key === "design-newBoard"
            ? { workspace:"board" as const, view: "pcb" as const, selected: null, selection: [] }
            : {}),
        });
        update(key, { applied: [...get().threads[key].applied, proposal.id] });
        toast("Proposition appliquée · Ctrl Z pour annuler.");
      } catch (error) {
        update(key, { error: message(error) });
      } finally {
        if (useWorkbench.getState().busy?.id === r.id)
          useWorkbench.setState({ busy: null });
      }
    },
    dismiss: async (id, threadId) => {
      const key = threadId ?? active();
      try {
        await call("assistantDismiss", { proposalId: id });
        const review = get().threads[key].review;
        if (review)
          update(key, {
            review: {
              ...review,
              proposals: review.proposals.filter((p) => p.id !== id),
            },
          });
      } catch (error) {
        update(key, { error: message(error) });
      }
    },
  };
});
