import { create } from "zustand";
import { DEFAULT_PANEL_HEIGHT } from "./panel-size";

const wide = () =>
  typeof matchMedia === "undefined" ||
  matchMedia("(min-width: 1100px)").matches;
type RenderQuality = "auto" | "fast" | "balanced" | "high";
function saved() {
  try {
    const value = JSON.parse(
      localStorage.getItem("gen-electronic.preferences.v1") ?? "{}",
    );
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}
const stored = saved();
export const desktopPanels = () => ({
  libraryOpen: stored.libraryOpen !== false,
  inspectorOpen: stored.inspectorOpen !== false,
});
interface Preferences {
  theme: "dark" | "light";
  quality: RenderQuality;
  libraryOpen: boolean;
  inspectorOpen: boolean;
  performance: boolean;
  detailed3D: boolean;
  sceneGrid: boolean;
  bottomPanelHeight: number;
  bottomPanelCollapsed: boolean;
  pcbPreviewCollapsed: boolean;
  togglePanel: (panel: "library" | "inspector") => void;
  set: (
    patch: Partial<
      Pick<
        Preferences,
        | "theme"
        | "libraryOpen"
        | "inspectorOpen"
        | "performance"
        | "detailed3D"
        | "sceneGrid"
        | "quality"
        | "bottomPanelHeight"
        | "bottomPanelCollapsed"
        | "pcbPreviewCollapsed"
      >
    >,
  ) => void;
}
export const usePreferences = create<Preferences>((set, get) => ({
  theme: stored.theme === "light" ? "light" : "dark",
  ...(wide() ? desktopPanels() : { libraryOpen: false, inspectorOpen: false }),
  quality: ["auto", "fast", "balanced", "high"].includes(stored.quality)
    ? stored.quality
    : "auto",
  performance: stored.performance === true,
  detailed3D: stored.detailed3D === true,
  sceneGrid: stored.sceneGrid === true,
  bottomPanelHeight:
    Number.isFinite(stored.bottomPanelHeight) &&
    stored.bottomPanelHeight >= 120 &&
    stored.bottomPanelHeight <= 4096
      ? stored.bottomPanelHeight
      : DEFAULT_PANEL_HEIGHT,
  bottomPanelCollapsed: stored.bottomPanelCollapsed === true,
  pcbPreviewCollapsed: stored.pcbPreviewCollapsed === true,
  togglePanel(panel) {
    const key = panel === "library" ? "libraryOpen" : "inspectorOpen";
    get().set({ [key]: !get()[key] });
  },
  set(patch) {
    if (!wide() && patch.inspectorOpen) set({ ...patch, libraryOpen: false });
    else if (!wide() && patch.libraryOpen)
      set({ ...patch, inspectorOpen: false });
    else set(patch);
  },
}));

usePreferences.subscribe(
  ({
    theme,
    libraryOpen,
    inspectorOpen,
    quality,
    performance,
    detailed3D,
    sceneGrid,
    bottomPanelHeight,
    bottomPanelCollapsed,
    pcbPreviewCollapsed,
  }) => {
    try {
      localStorage.setItem(
        "gen-electronic.preferences.v1",
        JSON.stringify({
          theme,
          libraryOpen: wide() ? libraryOpen : stored.libraryOpen,
          inspectorOpen: wide() ? inspectorOpen : stored.inspectorOpen,
          quality,
          performance,
          detailed3D,
          sceneGrid,
          bottomPanelHeight,
          bottomPanelCollapsed,
          pcbPreviewCollapsed,
        }),
      );
      if (wide()) Object.assign(stored, { libraryOpen, inspectorOpen });
    } catch {
      /* A read-only profile keeps in-memory preferences. */
    }
  },
);
