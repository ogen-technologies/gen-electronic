import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { usePreferences } from "../core/preferences";
import {
  COLLAPSED_PANEL_HEIGHT,
  DEFAULT_PANEL_HEIGHT,
  panelBounds,
  panelHeight,
} from "../core/panel-size";
import { Icon } from "./Icon";

/** Owns the shared size, independently from the active instrument or analysis. */
export function BottomPanel({ children }: { children: ReactNode }) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const preferred = usePreferences((s) => s.bottomPanelHeight);
  const collapsed = usePreferences((s) => s.bottomPanelCollapsed);
  const [bounds, setBounds] = useState({ min: 196, max: 800 });
  const [draft, setDraft] = useState<number | null>(null);
  const height = panelHeight(draft ?? preferred, bounds);
  const save = (value: number) =>
    usePreferences.getState().set({
      bottomPanelHeight: panelHeight(value, bounds),
      bottomPanelCollapsed: false,
    });
  useEffect(() => {
    const workspace = root.current?.parentElement;
    if (!workspace) return;
    const toolbar = workspace.querySelector<HTMLElement>(".view-toolbar");
    const resize = () => {
      const next = panelBounds(
        workspace.clientHeight,
        toolbar?.getBoundingClientRect().height ?? 0,
        parseFloat(getComputedStyle(workspace).rowGap) || 0,
      );
      setBounds((before) =>
        before.min === next.min && before.max === next.max ? before : next,
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(workspace);
    if (toolbar) observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={root}
      className="bottom-panel"
      data-collapsed={collapsed}
      data-resizing={draft !== null}
      style={{ height: collapsed ? COLLAPSED_PANEL_HEIGHT : height }}
    >
      {!collapsed && (
        <div
          className="panel-resize-handle"
          role="separator"
          tabIndex={0}
          aria-label="Hauteur du panneau inférieur"
          aria-orientation="horizontal"
          aria-controls={id}
          aria-valuemin={bounds.min}
          aria-valuemax={bounds.max}
          aria-valuenow={height}
          aria-valuetext={`${height} pixels`}
          title="Glisser pour redimensionner · Flèches haut/bas · Double-clic pour rétablir"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { y: event.clientY, height };
            setDraft(height);
          }}
          onPointerMove={(event) => {
            if (drag.current)
              setDraft(
                panelHeight(
                  drag.current.height + drag.current.y - event.clientY,
                  bounds,
                ),
              );
          }}
          onPointerUp={(event) => {
            if (!drag.current) return;
            save(drag.current.height + drag.current.y - event.clientY);
            drag.current = null;
            setDraft(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setDraft(null);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setDraft(null);
          }}
          onDoubleClick={() => save(DEFAULT_PANEL_HEIGHT)}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 48 : 16;
            const next =
              event.key === "ArrowUp"
                ? height + step
                : event.key === "ArrowDown"
                  ? height - step
                  : event.key === "Home"
                    ? bounds.min
                    : event.key === "End"
                      ? bounds.max
                      : null;
            if (next !== null) {
              event.preventDefault();
              save(next);
            }
            if (event.key === "Escape" && drag.current) {
              event.preventDefault();
              event.stopPropagation();
              drag.current = null;
              setDraft(null);
            }
          }}
        >
          <span />
        </div>
      )}
      <button
        className="bottom-panel-toggle icon-button"
        aria-label={
          collapsed
            ? "Déplier le panneau inférieur"
            : "Replier le panneau inférieur"
        }
        aria-expanded={!collapsed}
        aria-controls={id}
        title={
          collapsed ? "Déplier les instruments" : "Replier les instruments"
        }
        onClick={() =>
          usePreferences.getState().set({ bottomPanelCollapsed: !collapsed })
        }
      >
        <Icon name="down" size={16} />
      </button>
      {collapsed && (
        <button
          className="bottom-panel-summary"
          onClick={() =>
            usePreferences.getState().set({ bottomPanelCollapsed: false })
          }
        >
          <Icon name="wave" size={16} /> Laboratoire et analyses
        </button>
      )}
      <div className="bottom-panel-content" id={id} hidden={collapsed}>
        {children}
      </div>
    </div>
  );
}
