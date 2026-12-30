const { contextBridge, ipcRenderer } = require("electron");

// Each capability has a fixed channel; Node and the generic IPC object stay isolated.
contextBridge.exposeInMainWorld("__GEN_ELECTRONIC_NATIVE__", {
  request: (method, params, id) =>
    ipcRenderer.invoke("gen:rpc", { method, params, id }),
  saveFile: (name, data, mime) =>
    ipcRenderer.invoke("gen:save-file", { name, data, mime }),
  document: {
    run: (action, revision) =>
      ipcRenderer.invoke("gen:document", action, revision),
    pending: () => ipcRenderer.invoke("gen:document", "pending"),
    subscribe: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("gen:document-pending", listener);
      return () => ipcRenderer.removeListener("gen:document-pending", listener);
    },
  },
  window: {
    control: (action) => ipcRenderer.invoke("gen:window-control", action),
    state: () => ipcRenderer.invoke("gen:window-state"),
    subscribe: (callback) => {
      if (typeof callback !== "function")
        throw new TypeError("Callback de fenêtre invalide.");
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("gen:window-state", listener);
      return () => ipcRenderer.removeListener("gen:window-state", listener);
    },
  },
});
window.addEventListener(
  "gen:rendered",
  () => ipcRenderer.send("gen:rendered"),
  { once: true },
);
window.addEventListener(
  "error",
  (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const message =
      event.message ||
      `Ressource inaccessible : ${target?.getAttribute("src") || target?.getAttribute("href") || "inconnue"}`;
    ipcRenderer.send("gen:startup-error", String(message).slice(0, 8000));
  },
  true,
);
window.addEventListener("unhandledrejection", (event) => {
  ipcRenderer.send(
    "gen:startup-error",
    String(event.reason?.stack || event.reason || "Erreur JavaScript").slice(
      0,
      8000,
    ),
  );
});
