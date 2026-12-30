import { useRef, useId, useCallback, type ReactNode } from "react";
import { useWorkbench } from "../core/store";
import { useModalFocus } from "./useModalFocus";
import { Icon } from "./Icon";
export function Modal({
  title,
  subtitle,
  children,
  wide = false,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useCallback(() => {
    const state = useWorkbench.getState();
    if (state.copperImpact) state.copperImpact.decide(false);
    else if (state.dialog !== "pcbLayout" || !state.busy)
      state.set({ dialog: null });
  }, []);
  const titleId = useId();
  useModalFocus(ref, dismiss);
  return (
    <div
      className="modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div
        ref={ref}
        className={`modal ${wide ? "wide" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="modal-heading">
          <div>
            <h2 id={titleId} tabIndex={-1}>
              {title}
            </h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            className="icon-button"
            aria-label="Fermer la fenêtre"
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
