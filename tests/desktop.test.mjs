import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  writeFile,
  mkdir,
  rm,
  symlink,
  readdir,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import vm from "node:vm";
import transport from "../apps/electron/core-client.cjs";
import resources from "../apps/electron/resources.cjs";
import files from "../apps/electron/files.cjs";
import controls from "../apps/electron/window-controls.cjs";
const { CoreClient, validateRequest } = transport;
const { ORIGIN, readResource, allowedNavigation, trustedSender } = resources;
const { decodeExport, writeExport } = files;

test("window commands toggle native state and reject unexposed operations", () => {
  let maximized = false,
    closed = false,
    minimized = false;
  const window = {
    isDestroyed: () => false,
    isMaximized: () => maximized,
    isFullScreen: () => false,
    minimize: () => {
      minimized = true;
    },
    maximize: () => {
      maximized = true;
    },
    unmaximize: () => {
      maximized = false;
    },
    close: () => {
      closed = true;
    },
  };
  controls.controlWindow(window, "minimize");
  assert.equal(minimized, true);
  assert.equal(controls.controlWindow(window, "maximize").maximized, true);
  assert.equal(controls.controlWindow(window, "maximize").maximized, false);
  assert.throws(
    () => controls.controlWindow(window, "executeShell"),
    /inconnue/,
  );
  controls.controlWindow(window, "close");
  assert.equal(closed, true);
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "gen-electronic-desktop-"));
  const core = new CoreClient(
    process.env.GEN_TEST_CORE || resolve("target/debug/gen-host"),
    directory,
  );
  t.after(async () => {
    await core.close();
    await rm(directory, { recursive: true, force: true });
  });
  let next = 1;
  return {
    directory,
    core,
    call: (method, params = {}) => core.request({ id: next++, method, params }),
  };
}

test("Electron transport generates, simulates and persists with the real Rust engine", async (t) => {
  const { directory, call } = await fixture(t);
  const bootstrap = await call("bootstrap");
  assert.ok(bootstrap.catalog.length >= 100);
  assert.ok(
    bootstrap.catalog.some((definition) => definition.id === "resistor"),
  );
  const session = await call("generate", {
    name: "Desktop test",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const run = await call("simulate");
  assert.ok(Math.abs(run.samples.at(-1).readings.load.current - 0.1) < 0.001);
  await call("save");
  assert.deepEqual(
    JSON.parse(await readFile(join(directory, "project.genelec.json"), "utf8")),
    session.project,
  );
  await assert.rejects(
    call("executeShell", { command: "echo forbidden" }),
    /inconnue/,
  );
});

test("closing the desktop cancels actual Rust work and rejects duplicate request identifiers", async (t) => {
  const { core, call } = await fixture(t);
  const boot = await call("bootstrap");
  const settings = {
    ...boot.session.project.simulationSettings,
    duration: 5,
    frequency: 1000,
    duty: 0.5,
  };
  await call("apply", {
    expectedRevision: 0,
    commands: [{ type: "setSimulation", settings }],
  });
  const result = core.request({ id: 100, method: "simulate", params: {} }).then(
    () => "completed",
    (error) => error.message,
  );
  assert.throws(
    () => core.request({ id: 100, method: "bootstrap", params: {} }),
    /déjà actif/,
  );
  await core.close();
  assert.match(await result, /annulée/);
  assert.equal(core.child.exitCode, 0);
  assert.throws(() => call("bootstrap"), /arrêté/);
});

test("native transport validates message shape and reports a missing executable", async (t) => {
  for (const request of [
    null,
    [],
    { id: true, method: "bootstrap" },
    { id: 0, method: "bootstrap" },
    { id: 1, method: "" },
    { id: 1, method: "bootstrap", shell: "no" },
    { id: 2 ** 54, method: "bootstrap" },
  ])
    assert.throws(() => validateRequest(request), /invalide/);
  const directory = await mkdtemp(
    join(tmpdir(), "gen-electronic-missing-core-"),
  );
  const core = new CoreClient(join(directory, "missing"), directory);
  t.after(async () => {
    await core.close();
    await rm(directory, { recursive: true, force: true });
  });
  await assert.rejects(
    core.request({ id: 1, method: "bootstrap", params: {} }),
    /impossible|interrompue/,
  );
});

test("the application protocol serves JS with its MIME and refuses traversal, foreign origins and symlink escape", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "gen-electronic-resources-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ui = join(directory, "ui");
  await mkdir(ui);
  await writeFile(
    join(ui, "index.html"),
    "<html><head></head><body>Atelier</body></html>",
  );
  await writeFile(join(ui, "app.js"), "export const safe=true;");
  await writeFile(join(directory, "outside.json"), "private");
  await symlink(join(directory, "outside.json"), join(ui, "outside.json"));
  assert.equal(
    (await readResource(ui, ORIGIN + "/app.js")).mime,
    "application/javascript",
  );
  assert.match(
    (await readResource(ui, ORIGIN + "/")).body.toString(),
    /Atelier/,
  );
  for (const uri of [
    "file:///etc/passwd",
    "https://example.com/index.html",
    ORIGIN + "/..%2foutside.json",
    ORIGIN + "/outside.json",
    "genelectronic://app.evil/index.html",
    "genelectronic://user@app/index.html",
  ])
    await assert.rejects(readResource(ui, uri));
});

test("privileged IPC accepts only the current application window's main frame", () => {
  const mainFrame = { url: ORIGIN + "/index.html" };
  const window = { isDestroyed: () => false, webContents: { mainFrame } };
  const event = { sender: window.webContents, senderFrame: mainFrame };
  assert.equal(trustedSender(event, window), true);
  assert.equal(
    trustedSender({ ...event, senderFrame: { url: mainFrame.url } }, window),
    false,
  );
  assert.equal(trustedSender({ ...event, sender: {} }, window), false);
  assert.equal(trustedSender(event, null), false);
  mainFrame.url = "https://example.com";
  assert.equal(trustedSender(event, window), false);
  for (const uri of [
    "javascript:alert(1)",
    "file:///tmp/test",
    ORIGIN + ":1234/index.html",
    "invalid",
  ])
    assert.equal(allowedNavigation(uri), false);
});

test("native file export validates bytes and replaces a chosen destination atomically", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "gen-electronic-export-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.alloc(300_000, 0xc3);
  assert.deepEqual(
    decodeExport("résultat.zip", bytes.toString("base64")),
    bytes,
  );
  for (const name of ["../test", "/tmp/test", "..", "bad\0name", "x\\y"])
    assert.throws(() => decodeExport(name, "e30="), /invalide/);
  for (const data of ["@@@=", "bad", "e30=ignored", "a==="])
    assert.throws(() => decodeExport("test.json", data), /invalid/);
  const target = join(directory, "result.bin");
  await writeFile(target, "old");
  await writeExport(target, bytes);
  assert.deepEqual(await readFile(target), bytes);
  assert.deepEqual(await readdir(directory), ["result.bin"]);
});

test("the isolated preload exposes fixed capabilities and exchanges actual Rust results", async (t) => {
  const { core } = await fixture(t);
  const listeners = new Map();
  let api;
  const channels = [];
  const stateListeners = new Map();
  const ipcRenderer = {
    invoke(channel, request) {
      channels.push(channel);
      if (channel === "gen:rpc") return core.request(request);
      if (channel === "gen:window-state" || channel === "gen:window-control")
        return Promise.resolve({ maximized: false, fullscreen: false });
      return Promise.resolve({ saved: false });
    },
    send(channel) {
      channels.push(channel);
    },
    on(channel, listener) {
      stateListeners.set(channel, listener);
    },
    removeListener(channel, listener) {
      assert.equal(stateListeners.get(channel), listener);
      stateListeners.delete(channel);
    },
  };
  vm.runInNewContext(await readFile("apps/electron/preload.cjs", "utf8"), {
    require(name) {
      assert.equal(name, "electron");
      return {
        contextBridge: {
          exposeInMainWorld(name, exposed) {
            assert.equal(name, "__GEN_ELECTRONIC_NATIVE__");
            api = exposed;
          },
        },
        ipcRenderer,
      };
    },
    window: {
      addEventListener(name, callback) {
        listeners.set(name, callback);
      },
    },
  });
  assert.deepEqual(Object.keys(api), ["request", "saveFile", "document", "window"]);
  assert.ok((await api.request("bootstrap", {}, 11)).catalog.length >= 100);
  await assert.rejects(api.request("executeShell", {}, 12), /inconnue/);
  assert.equal(
    (await api.saveFile("study.json", "e30=", "application/json")).saved,
    false,
  );
  assert.equal((await api.window.state()).maximized, false);
  await api.window.control("minimize");
  const received = [];
  const unsubscribe = api.window.subscribe((...args) => received.push(args));
  stateListeners.get("gen:window-state")(
    { privilegedEvent: true },
    { maximized: true, fullscreen: false },
  );
  assert.equal(received[0].length, 1);
  assert.equal(received[0][0].maximized, true);
  assert.equal(received[0][0].privilegedEvent, undefined);
  unsubscribe();
  assert.equal(stateListeners.size, 0);
  listeners.get("gen:rendered")();
  assert.deepEqual(channels, [
    "gen:rpc",
    "gen:rpc",
    "gen:save-file",
    "gen:window-state",
    "gen:window-control",
    "gen:rendered",
  ]);
});

test("a failed module import preserves startup errors, retry and native window controls before React", async () => {
  const elements = new Map(
    [
      "startup-status",
      "startup-detail",
      "startup-retry",
      "startup-window",
      "startup-minimize",
      "startup-maximize",
      "startup-close",
    ].map((id) => [
      id,
      {
        textContent: "",
        hidden: true,
        attributes: {},
        listeners: {},
        addEventListener(name, callback) {
          this.listeners[name] = callback;
        },
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
      },
    ]),
  );
  const actions = [];
  let maximized = false;
  const listeners = new Map();
  let deadline,
    cleared = false;
  vm.runInNewContext(await readFile("apps/desktop/public/startup.js", "utf8"), {
    document: { getElementById: (id) => elements.get(id) },
    window: {
      __GEN_ELECTRONIC_NATIVE__: {
        window: {
          state: async () => ({ maximized }),
          control: async (action) => {
            actions.push(action);
            if (action === "maximize") maximized = !maximized;
            return { maximized };
          },
        },
      },
      addEventListener(name, callback) {
        listeners.set(name, callback);
      },
    },
    location: { reload() {} },
    setTimeout(callback) {
      deadline = callback;
      return 1;
    },
    clearTimeout() {
      cleared = true;
    },
  });
  listeners.get("error")({ message: "Failed to load module <script>" });
  assert.match(
    elements.get("startup-status").textContent,
    /n’a pas pu démarrer/,
  );
  assert.equal(
    elements.get("startup-detail").textContent,
    "Failed to load module <script>",
  );
  assert.equal(elements.get("startup-detail").hidden, false);
  assert.equal(elements.get("startup-retry").hidden, false);
  assert.equal(elements.get("startup-window").hidden, false);
  elements.get("startup-minimize").listeners.click();
  elements.get("startup-maximize").listeners.click();
  await Promise.resolve();
  assert.equal(
    elements.get("startup-maximize").attributes["aria-label"],
    "Restaurer la fenêtre",
  );
  elements.get("startup-close").listeners.click();
  assert.deepEqual(actions, ["minimize", "maximize", "close"]);
  listeners.get("gen:rendered")();
  assert.equal(cleared, true);
  elements.get("startup-detail").textContent = "rendered";
  deadline();
  assert.equal(elements.get("startup-detail").textContent, "rendered");
});
