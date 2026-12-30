export const DEFAULT_PANEL_HEIGHT = 220;
export const COLLAPSED_PANEL_HEIGHT = 44;

export function panelBounds(
  workspaceHeight: number,
  toolbarHeight: number,
  gap: number,
) {
  // Reserve a useful drawing area; the chosen height survives a smaller window.
  const max = Math.max(
    120,
    Math.floor(workspaceHeight - toolbarHeight - gap * 2 - 220),
  );
  return { min: Math.min(196, max), max };
}

export function panelHeight(
  value: number,
  bounds: { min: number; max: number },
) {
  return Math.round(
    Math.min(
      bounds.max,
      Math.max(
        bounds.min,
        Number.isFinite(value) ? value : DEFAULT_PANEL_HEIGHT,
      ),
    ),
  );
}
