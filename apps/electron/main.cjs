const {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  session,
  dialog,
  shell,
} = require("electron");
const { join, resolve } = require("node:path");
const {
  existsSync,
  mkdirSync,
  statSync,
  renameSync,
  appendFileSync,
} = require("node:fs");
const { CoreClient } = require("./core-client.cjs");
const {
  ORIGIN,
  CSP,
  allowedNavigation,
  readResource,
  trustedSender,
} = require("./resources.cjs");
const { decodeExport, writeExport } = require("./files.cjs");
const { windowState, controlWindow } = require("./window-controls.cjs");

const { createDocuments, projectArgument } = require("./documents.cjs");
const APP_ID = "com.genelectronic.studio";
const dataDirectory = resolve(
  process.env.GEN_DATA_DIR || join(app.getPath("appData"), APP_ID),
);
// Keep the GTK package's project directory when upgrading to the Electron shell.
const linuxData =
  process.env.GEN_DATA_DIR ||
  join(
    process.env.XDG_DATA_HOME || join(app.getPath("home"), ".local/share"),
    APP_ID,
  );
const data = process.platform === "linux" ? resolve(linuxData) : dataDirectory;
mkdirSync(data, { recursive: true, mode: 0o700 });
app.setPath("userData", data);
app.setName("Gen Electronic");
app.enableSandbox();
if (process.platform === "linux") app.setDesktopName(APP_ID + ".desktop");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "genelectronic",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let window,
  core,
  quitting = false,
  watchdog,
  rendered = false,
  alerting = false,
  exitCode = 0,
  saves = 0;
const logPath = join(data, "logs/startup.log");
function log(kind, message) {
  const line = `${new Date().toISOString()} [${kind}] ${String(message).slice(0, 8000)}\n`;
  let diagnostic = line.trimEnd();
  try {
    mkdirSync(join(data, "logs"), { recursive: true, mode: 0o700 });
    if (existsSync(logPath) && statSync(logPath).size > 512_000)
      renameSync(logPath, logPath + ".1");
    appendFileSync(logPath, line, { mode: 0o600 });
  } catch (error) {
    diagnostic = `Journal ${error.message}\n${diagnostic}`;
  }
  try {
    console.error(diagnostic);
  } catch {
    // Desktop launchers can supply no usable standard error stream.
  }
}
let documentId = Number.MAX_SAFE_INTEGER - 1000;
const documents = createDocuments({
  request: (method, params) => core.request({method,params,id:documentId--}),
  dialogs: dialog, parent: () => window,
  notify: () => window?.webContents.send("gen:document-pending"),
});
documents.enqueue(projectArgument(process.argv.slice(1),process.cwd()));
const smoke = process.argv.includes("--smoke-test");
function authorized(event) {
  if (!trustedSender(event, window)) throw Error("Appel natif non autorisé.");
}

async function startupFailure(message) {
  log("startup-failure", message);
  if (quitting || alerting) return;
  clearTimeout(watchdog);
  if (smoke) {
    exitCode = 1;
    if (core) app.quit();
    else app.exit(1);
    return;
  }
  alerting = true;
  /** @type {import("electron").MessageBoxOptions} */
  const options = {
    type: "error",
    title: "Gen Electronic",
    message: "L’atelier n’a pas pu s’ouvrir.",
    detail: `${message}\n\nLe diagnostic est enregistré ici :\n${logPath}`,
    buttons: ["Réessayer", "Ouvrir le journal", "Quitter"],
    defaultId: 0,
    cancelId: 2,
  };
  const result = await (window && !window.isDestroyed()
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options));
  alerting = false;
  if (result.response === 0) {
    if (window && !window.isDestroyed()) load();
    else {
      app.relaunch();
      app.quit();
    }
  } else if (result.response === 1) await shell.openPath(logPath);
  else app.quit();
}

function load() {
  rendered = false;
  clearTimeout(watchdog);
  watchdog = setTimeout(
    () =>
      startupFailure(
        "L’interface n’a pas confirmé son démarrage après 20 secondes. Consultez le journal pour connaître la ressource ou le script en échec.",
      ),
    20000,
  );
  void window
    .loadURL(ORIGIN + "/index.html")
    .catch((error) => startupFailure(error.message));
}

async function start() {
  const resources = app.isPackaged
    ? process.resourcesPath
    : resolve(__dirname, "../..");
  const assets = join(resources, app.isPackaged ? "ui" : "dist");
  const engine = join(
    resources,
    (app.isPackaged ? "gen-host" : "target/debug/gen-host") + (process.platform === "win32" ? ".exe" : ""),
  );
  const iconName = process.platform === "win32" ? "icon.ico" : "icon.png";
  const icon = join(
    resources,
    app.isPackaged ? iconName : join("apps/desktop/src-tauri/icons", iconName),
  );
  if (!existsSync(engine) || !existsSync(join(assets, "index.html")))
    throw Error(
      "Le moteur ou l’interface compilée manque. Réinstallez le paquet complet.",
    );
  log(
    "start",
    `Gen Electronic ${app.getVersion()} / Electron ${process.versions.electron} / ${process.platform} ${process.arch}`,
  );
  core = new CoreClient(engine, data, log, true);
  protocol.handle("genelectronic", async (request) => {
    try {
      if (!["GET", "HEAD"].includes(request.method))
        return new Response(null, { status: 405 });
      const resource = await readResource(assets, request.url);
      return new Response(request.method === "HEAD" ? null : resource.body, {
        headers: {
          "Content-Type": resource.mime,
          "Content-Security-Policy": CSP,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      log("resource", `${request.url} : ${error.message}`);
      return new Response("Ressource de l’application introuvable.", {
        status: 404,
      });
    }
  });
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
    callback({
      cancel:
        !allowedNavigation(details.url) && !details.url.startsWith("devtools:"),
    }),
  );
  window = new BrowserWindow({
    frame: false,
    title: "Gen Electronic",
    width: 1520,
    height: 980,
    minWidth: 640,
    minHeight: 640,
    backgroundColor: "#0a101a",
    icon,
    show: !smoke,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    },
  });
  window.setMenuBarVisibility(false);
  const publishState = () => {
    if (window && !window.isDestroyed())
      window.webContents.send("gen:window-state", windowState(window));
  };
  window.on("maximize", publishState);
  window.on("unmaximize", publishState);
  window.on("enter-full-screen", publishState);
  window.on("leave-full-screen", publishState);
  ipcMain.handle("gen:window-control", (event, action) => {
    authorized(event);
    return controlWindow(window, action);
  });
  ipcMain.handle("gen:window-state", (event) => {
    authorized(event);
    return windowState(window);
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!allowedNavigation(url)) event.preventDefault();
  });
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  window.webContents.on("preload-error", (_event, _path, error) =>
    startupFailure(`Pont natif : ${error.message}`),
  );
  window.webContents.on("render-process-gone", (_event, details) =>
    startupFailure(`Le moteur d’affichage s’est arrêté : ${details.reason}.`),
  );
  window.webContents.on(
    "did-fail-load",
    (_event, code, description, url, mainFrame) => {
      if (mainFrame && code !== -3)
        void startupFailure(`Chargement ${url} : ${description} (${code})`);
    },
  );
  window.webContents.on("console-message", (details) =>
    log(
      "renderer",
      `${details.message} (${details.sourceId}:${details.lineNumber})`,
    ),
  );
  window.on("unresponsive", () => startupFailure("La fenêtre ne répond plus."));
  window.on("closed", () => {
    clearTimeout(watchdog);
    window = null;
  });
  ipcMain.handle("gen:rpc", (event, request) => {
    authorized(event);
    if (typeof request?.method === "string" && request.method.startsWith("desktop"))
      throw Error("Utilisez le dialogue de fichier de l’atelier.");
    return core.request(request);
  });
  ipcMain.handle("gen:document", (event, action, revision) => {
    authorized(event);
    return action === "pending" ? documents.pending() : documents.run(action,revision);
  });
  ipcMain.handle("gen:save-file", async (event, payload) => {
    authorized(event);
    if (saves >= 4) throw Error("Terminez les enregistrements déjà ouverts.");
    const bytes = decodeExport(payload?.name, payload?.data);
    saves++;
    try {
      const selected = await dialog.showSaveDialog(window, {
        title: "Enregistrer le fichier",
        defaultPath: payload.name,
        properties: ["showOverwriteConfirmation"],
      });
      if (selected.canceled || !selected.filePath) return { saved: false };
      await writeExport(selected.filePath, bytes);
      return { saved: true };
    } finally {
      saves--;
    }
  });
  ipcMain.on("gen:startup-error", (event, message) => {
    if (trustedSender(event, window) && typeof message === "string")
      log("renderer-error", message);
  });
  ipcMain.on("gen:rendered", (event) => {
    if (!trustedSender(event, window) || rendered) return;
    rendered = true;
    clearTimeout(watchdog);
    log("rendered", "Premier rendu React confirmé.");
    if (smoke) void smokeTest();
  });
  load();
}

async function smokeTest() {
  try {
    // Exercise the actual protocol, preload, renderer and Rust bootstrap together.
    await window.webContents
      .executeJavaScript(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const poll = () => document.querySelector('.workbench') ? resolve(true) : Date.now() > deadline ? reject(new Error(document.body.innerText)) : setTimeout(poll, 100);
      poll();
    })`);
    const boot = await core.request({
      id: Number.MAX_SAFE_INTEGER - 100,
      method: "bootstrap",
      params: {},
    });
    if (!Array.isArray(boot.catalog) || !boot.catalog.length)
      throw Error("Catalogue absent du moteur embarqué.");
    log("smoke", "Interface, protocole, preload et bootstrap Rust validés.");
    app.quit();
  } catch (error) {
    await startupFailure(error.message);
  }
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (window) window.show();
});
app.on("before-quit", (event) => {
  if (quitting || !core) return;
  event.preventDefault();
  quitting = true;
  clearTimeout(watchdog);
  void core.close().finally(() => {
    if (exitCode) app.exit(exitCode);
    else app.quit();
  });
});
process.on("SIGTERM", () => app.quit());
process.on("SIGINT", () => app.quit());
process.on("uncaughtException", (error) => {
  log("exception", error.stack);
  void startupFailure(error.message);
});
process.on("unhandledRejection", (error) => {
  log("rejection", error instanceof Error ? error.stack : String(error));
});
if (!app.requestSingleInstanceLock()) {
  if (smoke) {
    log(
      "smoke",
      "Une instance utilise déjà ce dossier de données. Fermez-la avant le contrôle graphique.",
    );
    app.exit(1);
  } else app.quit();
} else {
  app.on("second-instance", (_event, argv, cwd) => {
    documents.enqueue(projectArgument(argv.slice(1),cwd));
    window?.show();
    window?.focus();
  });
  void app
    .whenReady()
    .then(start)
    .catch((error) => startupFailure(error.message));
}
