import { useEffect, type ReactNode } from "react";
import { desktopPanels, usePreferences } from "../core/preferences";
import { usePanes } from "../core/panes";
import { WorkbenchHeader } from "./WorkbenchHeader";

export function ApplicationFrame({ children }: { children: ReactNode }) {
  const theme = usePreferences((s) => s.theme);
  const performance = usePreferences((s) => s.performance);
  const native =
    typeof window !== "undefined" &&
    Boolean(window.__GEN_ELECTRONIC_NATIVE__?.window);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const media = matchMedia("(max-width: 1099px)");
    const changed = () => {
      const assistantOpen =
        usePanes.getState().left === "assistant" &&
        usePreferences.getState().libraryOpen;
      usePreferences.getState().set(
        media.matches
          ? { libraryOpen: assistantOpen, inspectorOpen: false }
          : {
              ...desktopPanels(),
              ...(assistantOpen ? { libraryOpen: true } : {}),
            },
      );
    };
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  return (
    <div
      className="application-frame"
      data-theme={theme}
      data-performance={performance}
      data-native-window={native}
    >
      <WorkbenchHeader />
      <div className="application-body">{children}</div>
    </div>
  );
}
