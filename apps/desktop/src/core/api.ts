import type {
  ComponentDefinition,
  SessionView,
  EngineStatus,
  ProjectSnapshot,
  ProjectCommand,
  SimulationRun,
  DesignIntent,
  ExportBundle,
  ToolResult,
  AssistantStatus,
} from "../../../../packages/contracts";
export type {
  ComponentDefinition,
  SessionView,
  EngineStatus,
  ProjectSnapshot,
  ProjectCommand,
  SimulationRun,
  DesignIntent,
  ExportBundle,
  ToolResult,
};
export interface Bootstrap {
  session: SessionView;
  catalog: ComponentDefinition[];
  engines: EngineStatus[];
  serialPorts: string[];
  startupWarning: string | null;
  assistant: AssistantStatus;
}
const boardMethods = new Set([
  "apply",
  "previewModelUpgrade",
  "previewPcbLayout",
  "applyPcbLayout",
  "previewCopperImpact",
  "simulate",
  "route",
  "simulationStart",
  "simulationRecipe",
  "assistantAsk",
  "assistantApply",
  "designReview",
  "optimizePlacement",
  "reviewRoutingImport",
  "runStudy",
  "studyPropose",
  "compile",
  "flash",
  "emulate",
  "exportDesign",
  "exportLocal",
  "manufacture",
  "validateSchematic",
]);
export const boardKey = (project?: ProjectSnapshot) =>
  project?.assembly?.active ?? "main";
let selectedBoard = () => "main";
export function bindBoardScope(read: () => string) {
  selectedBoard = read;
}
let sequence = 1;
export function isDesktop() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.__GEN_ELECTRONIC_NATIVE__ || window.__TAURI__?.core)
  );
}
export function request<T>(
  method: string,
  params: unknown = {},
): { id: number; promise: Promise<T> } {
  const id = sequence++;
  if (boardMethods.has(method))
    params = { boardId: selectedBoard(), ...(params as object) };
  const promise = window.__GEN_ELECTRONIC_NATIVE__
    ? window.__GEN_ELECTRONIC_NATIVE__.request<T>(method, params, id)
    : window.__TAURI__?.core
      ? window.__TAURI__.core.invoke<T>("rpc", { method, params, id })
      : (async () => {
          const token = document.querySelector<HTMLMetaElement>(
            'meta[name="gen-session-token"]',
          )?.content;
          if (!token)
            throw new Error(
              "L’interface doit être lancée avec npm run dev ou dans l’application de bureau.",
            );
          const response = await fetch("/__gen/rpc", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-gen-token": token,
            },
            body: JSON.stringify({ id, method, params }),
          });
          const body = await response.json();
          if (body.error) throw new Error(body.error);
          if (!response.ok) throw new Error(`Erreur ${response.status}`);
          return body.result as T;
        })();
  return { id, promise };
}
export const call = <T>(method: string, params: unknown = {}) =>
  request<T>(method, params).promise;
