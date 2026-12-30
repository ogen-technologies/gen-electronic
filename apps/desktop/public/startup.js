// Runs before the module graph: errors in imports cannot bypass this fallback.
(() => {
  try {
    const saved = JSON.parse(
      localStorage.getItem("gen-electronic.preferences.v1") ?? "{}",
    );
    if (saved?.theme === "light")
      document.documentElement.dataset.theme = "light";
  } catch {
    // Storage can be unavailable before the renderer starts.
  }
  let rendered = false;
  function fail(message) {
    if (rendered) return;
    const status = document.getElementById("startup-status");
    const detail = document.getElementById("startup-detail");
    const retry = document.getElementById("startup-retry");
    if (!status || !detail || !retry) return;
    status.textContent = "L’interface n’a pas pu démarrer.";
    detail.hidden = false;
    detail.textContent = String(message).slice(0, 4000);
    retry.hidden = false;
  }
  const nativeWindow = window.__GEN_ELECTRONIC_NATIVE__?.window;
  const header = document.getElementById("startup-window");
  const maximize = document.getElementById("startup-maximize");
  const updateWindow = (state) => {
    if (!state || !maximize) return;
    const action = state.maximized ? "Restaurer" : "Agrandir";
    maximize.setAttribute("aria-label", `${action} la fenêtre`);
    maximize.title = action;
  };
  if (nativeWindow && header) {
    header.hidden = false;
    for (const action of ["minimize", "maximize", "close"]) {
      document
        .getElementById(`startup-${action}`)
        ?.addEventListener("click", () => {
          void nativeWindow
            .control(action)
            .then(updateWindow)
            .catch((error) => fail(error.message));
        });
    }
    void nativeWindow
      .state()
      .then(updateWindow)
      .catch(() => {});
  }
  const deadline = setTimeout(
    () =>
      fail(
        "Le chargement dépasse 20 secondes. Réessayez ou consultez logs/startup.log dans le dossier de l’application.",
      ),
    20000,
  );
  window.addEventListener(
    "gen:rendered",
    () => {
      rendered = true;
      clearTimeout(deadline);
    },
    { once: true },
  );
  window.addEventListener(
    "error",
    (event) =>
      fail(
        event.message ||
          `Ressource inaccessible : ${event.target?.src || event.target?.href || "inconnue"}`,
      ),
    true,
  );
  window.addEventListener("unhandledrejection", (event) =>
    fail(event.reason?.message || event.reason || "Erreur JavaScript"),
  );
  document
    .getElementById("startup-retry")
    ?.addEventListener("click", () => location.reload());
})();
