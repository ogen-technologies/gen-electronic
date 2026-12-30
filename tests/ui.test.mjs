import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "vite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Host } from "./helpers/host.mjs";

test("rendered workbench and queued edits use the actual Rust project", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "gen-electronic-ui-"));
  const host = new Host(dir);
  t.after(async () => {
    delete globalThis.window;
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  await build({
    configFile: false,
    logLevel: "silent",
    esbuild: { jsx: "automatic" },
    build: {
      ssr: "tests/helpers/render.tsx",
      outDir: ".tooling/ui-tests",
      emptyOutDir: true,
    },
  });
  const {
    useWorkbench,
    useAssistant, usePanes,
    conversationContext,
    renderRichText,
    usePreferences,
    useLaboratory,
    renderWorkbench,
    duplicateSelection,
    useStudy,
    executeStudy,
    proposeStudyPoint,
    initialDraft,
    studyRequest,
    studyCsv,
  } = await import(pathToFileURL(resolve(".tooling/ui-tests/render.js")).href);
  globalThis.window = {
    __TAURI__: {
      core: { invoke: (_name, args) => host.call(args.method, args.params) },
    },
  };
  await useWorkbench.getState().boot();
  useWorkbench.setState({ view: "pcb" });
  const markup = renderWorkbench();
  assert.match(markup, /Bibliothèque/);
  assert.match(markup, /Implantation PCB interactive/);
  assert.match(markup, /data-testid="part-mosfet"/);
  assert.equal((markup.match(/data-testid="part-/g) || []).length, 12);
  assert.ok(!markup.includes("https://"));
  // Back-to-back edits previously risked dropping the second change while IPC was pending.
  await Promise.all([
    useWorkbench
      .getState()
      .command([{ type: "renameProject", name: "Queued edit" }]),
    useWorkbench
      .getState()
      .command([
        { type: "setParameter", id: "load", key: "resistance", value: 24 },
      ]),
  ]);
  const s = await host.call("session");
  assert.equal(s.project.name, "Queued edit");
  assert.equal(
    s.project.components.find((c) => c.id === "load").values.resistance,
    24,
  );
  assert.equal(
    useWorkbench.getState().session.project.revision,
    s.project.revision,
  );
  assert.equal(useWorkbench.getState().pending, false);
  usePanes.setState({ left:"assistant" });
  const assistant = renderWorkbench();
  assert.match(assistant, /Analyser le dimensionnement/);
  assert.match(assistant, /Demande à l’assistant local/);
  assert.match(assistant, /Aide à l’application/);
  assert.match(assistant, /Conception électronique/);
  useAssistant.setState({ mode: "design", target: "newBoard" });
  assert.match(renderWorkbench(), /L’application de cet aperçu remplacera/);
  useAssistant.setState({ mode: "help", target: "currentProject" });
  const messages = Array.from({ length: 12 }, (_, i) => ({
    id: i,
    role: i % 2 ? "assistant" : "user",
    text: i === 0 ? "Brief initial" : `Message ${i}`,
    revision: 1,
  }));
  const context = conversationContext(messages);
  assert.equal(context.length, 8);
  assert.equal(context[0].content, "Brief initial");
  assert.equal(context.at(-1).content, "Message 11");
  const rich = renderRichText(
    "**Valeur** : `330 Ω`\n<img src=x onerror=alert(1)>",
  );
  assert.match(rich, /<strong>Valeur<\/strong>/);
  assert.match(rich, /<code>330 Ω<\/code>/);
  assert.ok(!rich.includes("<img"));
  assert.match(rich, /&lt;img/);
  assert.match(
    renderRichText("$I = \\frac{5 - 2}{330} \\times 1000$ mA"),
    /I = \(5 - 2\) \/ \(330\) × 1000/,
  );
  useWorkbench.setState({ dialog: "commands" });
  const search = renderWorkbench();
  assert.match(search, /role="combobox"/);
  assert.match(search, /Actions et vues/);
  assert.match(search, /Sur la carte/);
  assert.match(search, /Résultats de recherche/);

  useWorkbench.setState({ dialog: null });
  useWorkbench.getState().select("load");
  useWorkbench.getState().select("mosfet", true);
  assert.deepEqual(useWorkbench.getState().selection, ["load", "mosfet"]);
  assert.match(renderWorkbench(), /2(?:<!-- -->)? composants/);
  await duplicateSelection();
  const copies = useWorkbench.getState().selection;
  assert.equal(copies.length, 2);
  assert.ok(copies.every((id) => !["load", "mosfet"].includes(id)));
  assert.equal(useWorkbench.getState().session.project.components.length, 14);
  await useWorkbench
    .getState()
    .command([{ type: "deleteSelection", ids: copies }]);
  assert.deepEqual(useWorkbench.getState().selection, []);
  assert.equal(useWorkbench.getState().selected, null);
  useWorkbench.setState({ view: "schematic" });
  const schematic = renderWorkbench();
  assert.match(schematic, /symbol-stroke/);
  assert.match(schematic, /data-testid="part-mosfet"/);
  useWorkbench.setState({ dialog: "newProject" });
  assert.match(renderWorkbench(), /Projet sans titre/);
  useWorkbench.setState({ dialog: "examples" });
  assert.match(renderWorkbench(), /Alimentation linéaire 5 V/);
  assert.match(renderWorkbench(), /Redressement AC \/ DC/);
  useWorkbench.setState({ dialog: null });
  await useWorkbench.getState().operation("generate", {
    name: "UI numerical studies",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  useWorkbench.setState({
    view: "pcb",
    bottomTab: "studies",
    selected: "load",
  });
  const before = structuredClone(useWorkbench.getState().session.project);
  const draft = {
    ...initialDraft(before, "load"),
    from: "50",
    to: "200",
    points: "4",
    duration: "0,01",
    minimum: "0,08",
    maximum: "0,15",
  };
  useStudy.setState({ draft, result: null, error: null });
  assert.match(renderWorkbench(), /Calculer les variantes/);
  await executeStudy(before, draft);
  assert.equal(useStudy.getState().error, null);
  const report = useStudy.getState().result;
  assert.equal(report.points.length, 4);
  assert.equal(report.unit, "A");
  assert.deepEqual((await host.call("session")).project, before);
  assert.match(renderWorkbench(), /Résultats du balayage de valeur/);
  assert.equal(
    (renderWorkbench().match(/data-testid="study-point-/g) || []).length,
    4,
  );
  assert.match(studyCsv(report), /measurement \(A\)/);
  const exported = studyCsv({
    ...report,
    points: [
      { ...report.points[0], error: '=HYPERLINK("https://invalid.test")' },
    ],
  });
  assert.ok(exported.includes("'=HYPERLINK"));
  assert.throws(
    () => studyRequest(before, { ...draft, from: "not a number" }),
    /Début du balayage/,
  );
  await proposeStudyPoint(report, 0);
  assert.match(renderWorkbench(), /Étude paramétrique/);
  assert.equal(
    (await host.call("session")).project.components.find((c) => c.id === "load")
      .values.resistance,
    100,
  );
  useWorkbench.setState({ dialog: null });
  await useWorkbench
    .getState()
    .command([{ type: "renameProject", name: "Modified since study" }]);
  assert.match(renderWorkbench(), /Ce rapport reste consultable/);
  // Every bottom tab has the same size owner; expanded and collapsed are explicit.
  usePreferences
    .getState()
    .set({ bottomPanelHeight: 418, bottomPanelCollapsed: false });
  for (const bottomTab of ["scope", "studies", "events", "controls"]) {
    useWorkbench.setState({ bottomTab });
    const html = renderWorkbench();
    assert.match(html, /class="bottom-panel"[^>]*height:418px/);
    assert.match(
      html,
      /role="separator"[^>]*aria-label="Hauteur du panneau inférieur"/,
    );
  }
  usePreferences.getState().set({ bottomPanelCollapsed: true });
  assert.match(renderWorkbench(), /class="bottom-panel"[^>]*height:44px/);
  assert.match(renderWorkbench(), /class="bottom-panel-content"[^>]*hidden/);
  usePreferences.getState().set({ bottomPanelCollapsed: false });
  useWorkbench.setState({ selected: "load", bottomTab: "scope" });
  const project = (await host.call("session")).project;
  const active = await host.call("simulationStart", {
    expectedRevision: project.revision,
    recipe: await host.call("simulationRecipe"),
  });
  const paused = await host.call("simulationControl", {
    sessionId: active.sessionId,
    control: { type: "pause" },
  });
  useLaboratory.setState({ sourceBoard:"main", frame: paused, inspect: null });
  const locked = renderWorkbench();
  assert.match(locked, /Valeurs nominales figées/);
  assert.match(locked, /Régler dans le Banc d’essai/);
  assert.match(locked, /class="number-field-control"><input[^>]*disabled/);
  assert.match(locked, /class="number-field-unit"[^>]*>Ω/);
  assert.ok(
    locked.indexOf("Mesures du composant") <
      locked.indexOf("Implantation</span>"),
  );
  await host.call("simulationClose", { sessionId: active.sessionId });
  useLaboratory.setState({ frame: null });
  await useWorkbench
    .getState()
    .command([
      { type: "setParameter", id: "load", key: "ratedPower", value: 0.01 },
    ]);
  const dcReview = await host.call("designReview");
  assert.ok(dcReview.proposals.length > 0);
  useWorkbench.setState({ assistantReview:null });
  usePanes.setState({ left:"assistant" });
  useAssistant.setState({
    mode: "design",
    target: "currentProject",
    threads: {
      ...useAssistant.getState().threads,
      "design-currentProject": {
        ...useAssistant.getState().threads["design-currentProject"],
        review: dcReview,
      },
    },
  });
  const calculated = renderWorkbench();
  assert.match(calculated, /Essai numérique Rust/);
  assert.match(calculated, /P dissipée/);
  assert.match(calculated, /calculs en prose du modèle peuvent différer/);
});
