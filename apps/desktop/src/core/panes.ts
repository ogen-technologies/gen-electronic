import { create } from "zustand";
import { usePreferences } from "./preferences";
import { useWorkbench } from "./store";

type Explorer = "library" | "project";
export const usePanes = create<{
  left: Explorer | "assistant";
  previous: Explorer;
  restoreOpen: boolean;
  restoreInspector: boolean;
}>(() => ({
  left: "library",
  previous: "library",
  restoreOpen: true,
  restoreInspector: true,
}));

export function openComponentLibrary() {
  usePanes.setState({ left: "library" });
  usePreferences.getState().set({ libraryOpen: true });
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLInputElement>(
        "#component-library .library-search input",
      )
      ?.focus(),
  );
}

export function openAssistant() {
  const pane = usePanes.getState();
  const prefs = usePreferences.getState();
  if (pane.left !== "assistant")
    usePanes.setState({
      previous: pane.left,
      restoreOpen: prefs.libraryOpen,
      restoreInspector: prefs.inspectorOpen,
      left: "assistant",
    });
  prefs.set({
    libraryOpen: true,
    ...(window.innerWidth < 1100 ? { inspectorOpen: false } : {}),
  });
  useWorkbench.setState({ dialog: null, error: null });
  if (typeof requestAnimationFrame === "function")
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLTextAreaElement>("#component-library textarea")
        ?.focus({ preventScroll: true }),
    );
}
export function closeAssistant() {
  const { previous, restoreOpen, restoreInspector } = usePanes.getState();
  usePanes.setState({ left: previous });
  usePreferences
    .getState()
    .set({
      libraryOpen: restoreOpen,
      ...(window.innerWidth < 1100 && !restoreOpen
        ? { inspectorOpen: restoreInspector }
        : {}),
    });
  requestAnimationFrame(() => {
    const trigger = document.querySelector<HTMLElement>(".assistant-trigger");
    (trigger?.offsetWidth
      ? trigger
      : document.getElementById("toggle-library")
    )?.focus({ preventScroll: true });
  });
}
export function toggleAssistant() {
  if (
    usePanes.getState().left === "assistant" &&
    usePreferences.getState().libraryOpen
  )
    closeAssistant();
  else openAssistant();
}
useWorkbench.subscribe((s, prev) => {
  if (
    s.documentEpoch !== prev.documentEpoch &&
    usePanes.getState().left !== "assistant"
  )
    usePanes.setState({
      left: s.workspace === "assembly" ? "project" : "library",
    });
});
