import { useEffect, useState } from "react";
import { useWorkbench, message } from "../core/store";

export function WindowControls() {
  const native =
    typeof window === "undefined"
      ? undefined
      : window.__GEN_ELECTRONIC_NATIVE__?.window;
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!native) return;
    let active = true;
    void native
      .state()
      .then((state) => {
        if (active) setMaximized(state.maximized);
      })
      .catch(() => {});
    const unsubscribe = native.subscribe((state) =>
      setMaximized(state.maximized),
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [native]);
  if (!native) return null;
  const control = (action: "minimize" | "maximize" | "close") => {
    void native
      .control(action)
      .catch((error) => useWorkbench.setState({ error: message(error) }));
  };
  return (
    <div
      className="window-controls"
      role="group"
      aria-label="Commandes de la fenêtre"
    >
      <button
        className="window-control"
        onClick={() => control("minimize")}
        aria-label="Réduire la fenêtre"
        title="Réduire"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5 10h10" />
        </svg>
      </button>
      <button
        className="window-control"
        onClick={() => control("maximize")}
        aria-label={maximized ? "Restaurer la fenêtre" : "Agrandir la fenêtre"}
        title={maximized ? "Restaurer" : "Agrandir"}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          {maximized ? (
            <>
              <path d="M7 6V4h9v9h-2" />
              <rect x="4" y="7" width="9" height="9" rx="1" />
            </>
          ) : (
            <rect x="5" y="5" width="10" height="10" rx="1" />
          )}
        </svg>
      </button>
      <button
        className="window-control close"
        onClick={() => control("close")}
        aria-label="Fermer l’application"
        title="Fermer"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="m6 6 8 8M14 6l-8 8" />
        </svg>
      </button>
    </div>
  );
}
