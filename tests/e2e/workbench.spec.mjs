import { openExamples } from "../helpers/new-project.mjs";
import { test, expect } from "@playwright/test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join, resolve, extname, sep } from "node:path";
import { tmpdir } from "node:os";
import { measureRobotOrbit } from "../helpers/viewport.mjs";
import { Host } from "../helpers/host.mjs";
import { makeBoard } from "../helpers/pcb-scenarios.mjs";

// No mock project or fake simulator: page IPC is connected to the compiled Rust host.
// Static bundle interception avoids needing a local HTTP server in the test runner.
test.beforeEach(async ({ page }, testInfo) => {
  const dir = await mkdtemp(join(tmpdir(), "gen-electronic-e2e-")),
    host = new Host(dir);
  testInfo.host = host;
  testInfo.dataDir = dir;
  const jobs = new Map();
  await page.exposeFunction("nativeRpc", async (_name, args) => {
    if (args.method === "assistantAsk" && testInfo.assistantReply)
      return testInfo.assistantReply(args.params);
    const params =
      args.params?.jobId == null
        ? args.params
        : {
            ...args.params,
            jobId: jobs.get(args.params.jobId) ?? args.params.jobId,
          };
    const request = host.start(args.method, params);
    jobs.set(args.id, request.id);
    try {
      const result = await request.promise;
      if (args.method === "previewPcbLayout")
        await testInfo.onPreview?.(result);
      return result;
    } finally {
      jobs.delete(args.id);
    }
  });
  await page.addInitScript(() => {
    window.__TAURI__ = {
      core: { invoke: (name, args) => window.nativeRpc(name, args) },
    };
  });
  const bundle = resolve(process.env.GEN_E2E_BUNDLE ?? "dist");
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://gen-electronic.test") return route.abort();
    const name =
      url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname.slice(1));
    const file = resolve(bundle, name);
    if (!file.startsWith(bundle + sep)) return route.abort();
    const types = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".svg": "image/svg+xml",
    };
    try {
      await route.fulfill({
        body: await readFile(file),
        contentType: types[extname(file)] ?? "application/octet-stream",
      });
    } catch {
      await route.fulfill({ status: 404, body: "Missing asset" });
    }
  });
  await page.goto("https://gen-electronic.test");
  await waitForWorkbench(page);
});

async function waitForWorkbench(page) {
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible({ timeout: 15000 });
}

test.afterEach(async ({}, info) => {
  await info.host?.close();
  if (info.dataDir) await rm(info.dataDir, { recursive: true, force: true });
});

async function captureAssistantState(page, info, state) {
  for (const [width, height, theme] of [
    [1600, 1000, "dark"],
    [1280, 800, "dark"],
    [640, 640, "light"],
    [900, 480, "dark"],
  ]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({
      reducedMotion: height === 480 ? "reduce" : "no-preference",
    });
    await page.evaluate(async (theme) => {
      document.documentElement.dataset.theme = theme;
      document.querySelector(".application-frame").dataset.theme = theme;
      await document.fonts.ready;
    }, theme);
    await page.screenshot({
      path: info.outputPath(
        `assistant-${state}-${width}-${height}-${theme}.png`,
      ),
      animations: "disabled",
    });
  }
}

test("assistant loading, long response and error recovery preserve real project data", async ({
  page,
}, info) => {
  // Controlled model messages qualify UI states only. Live inference is tested separately.
  test.setTimeout(90000);
  const project = (await info.host.call("session")).project;
  let release;
  const requests = [];
  info.assistantReply = (request) => {
    requests.push(request);
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  await page.keyboard.press("Control+j");
  const composer = page.getByRole("textbox", {
    name: "Demande à l’assistant local",
  });
  await composer.fill("Comment connecter deux composants ?");
  await page.getByRole("button", { name: "Poser ma question" }).click();
  await expect(page.locator(".assistant-pending")).toBeVisible();
  await captureAssistantState(page, info, "loading");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+j");
  await expect(page.locator(".assistant-pending")).toBeVisible();
  release({
    revision: project.revision,
    summary:
      "**Fixture UI** : ouvrez le schéma, puis sélectionnez les broches à connecter.\n\n".repeat(
        20,
      ),
    diagnostics: [],
    proposals: [],
    warnings: [
      "Contenu de test d’interface, pas une réponse qualifiée du modèle.",
    ],
  });
  await expect(page.locator(".assistant-pending")).toHaveCount(0);
  await captureAssistantState(page, info, "long-response");
  info.assistantReply = async (request) => {
    requests.push(request);
    throw Error(
      "Serveur de test indisponible. Vérifiez la connexion et réessayez.",
    );
  };
  await composer.fill("Et pour lire les mesures ?");
  await page.getByRole("button", { name: "Poser ma question" }).click();
  await expect(page.locator(".assistant-alert")).toContainText(
    "Vérifiez la connexion",
  );
  await expect(composer).toHaveValue("Et pour lire les mesures ?");
  await captureAssistantState(page, info, "error");
  expect(requests[0].mode).toBe("help");
  expect(requests[1].history[0].content).toBe(
    "Comment connecter deux composants ?",
  );
  expect((await info.host.call("session")).project).toEqual(project);
});

test("global search finds board references, changes views and adds a catalog part through Rust", async ({
  page,
}, info) => {
  const before = (await info.host.call("session")).project;
  const load = before.components.find((c) => c.id === "load");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", {
    name: "Rechercher dans l’atelier",
  });
  await expect(search).toBeFocused();
  await search.fill(`@${load.reference}`);
  await expect(
    page.getByRole("listbox").getByRole("option").first(),
  ).toContainText(load.reference);
  await search.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#component-inspector")).toBeVisible();
  await page.keyboard.press("Control+k");
  await search.fill("> schema");
  await search.press("Enter");
  await expect(
    page.getByRole("button", { name: "Schéma", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+k");
  await search.fill("+ resistance axiale");
  await expect(
    page.getByRole("listbox").getByRole("option").first(),
  ).toContainText("Résistance axiale");
  await page.screenshot({ path: info.outputPath("global-search-catalog.png") });
  await search.press("Enter");
  await expect
    .poll(
      async () => (await info.host.call("session")).project.components.length,
    )
    .toBe(before.components.length + 1);
});

test("search prepares an AI draft without sending, and assistant modes preserve independent drafts", async ({
  page,
}, info) => {
  const before = (await info.host.call("session")).project;
  await page.keyboard.press("Control+k");
  await page
    .getByRole("combobox", { name: "Rechercher dans l’atelier" })
    .fill("Comment raccorder ma sonde xyzunique ?");
  await expect(page.getByText(/Aucun résultat pour/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("global-search-empty.png") });
  await page.getByRole("button", { name: "Aide", exact: true }).click();
  const composer = page.getByRole("textbox", {
    name: "Demande à l’assistant local",
  });
  await expect(composer).toHaveValue("Comment raccorder ma sonde xyzunique ?");
  await expect(
    page.getByRole("tab", { name: /Aide à l’application/ }),
  ).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: info.outputPath("assistant-help.png") });
  await page.getByRole("tab", { name: /Conception électronique/ }).click();
  await page
    .getByRole("button", { name: "Nouvelle carte", exact: true })
    .click();
  await composer.fill("Créer une carte à LED alimentée en 5 V.");
  await expect(page.locator(".assistant-replacement-note")).toBeVisible();
  await page.screenshot({ path: info.outputPath("assistant-new-board.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+j");
  await expect(composer).toHaveValue("Créer une carte à LED alimentée en 5 V.");
  await page.getByRole("tab", { name: /Aide à l’application/ }).click();
  await expect(composer).toHaveValue("Comment raccorder ma sonde xyzunique ?");
  await page.keyboard.press("Control+k");
  await expect(
    page.getByRole("combobox", { name: "Rechercher dans l’atelier" }),
  ).toBeFocused();
  expect((await info.host.call("session")).project).toEqual(before);
});

test("assistant and search keep their controls inside compact, light and reduced-motion windows", async ({
  page,
}, info) => {
  for (const [width, height, theme] of [
    [1600, 1000, "dark"],
    [1280, 800, "dark"],
    [640, 640, "light"],
    [900, 480, "dark"],
  ]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({
      reducedMotion: height === 480 ? "reduce" : "no-preference",
    });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
      document.querySelector(".application-frame").dataset.theme = value;
    }, theme);
    await page.keyboard.press("Control+j");
    const modal = page.getByRole("region", {
      name: "Assistant local",
      exact: true,
    });
    await expect(modal).toBeVisible();
    const box = await modal.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
    await page.screenshot({
      path: info.outputPath(`assistant-${width}-${height}-${theme}.png`),
    });
    await page.keyboard.press("Control+k");
    await expect(
      page.getByRole("combobox", { name: "Rechercher dans l’atelier" }),
    ).toBeFocused();
    await page.screenshot({
      path: info.outputPath(`search-${width}-${height}-${theme}.png`),
    });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  }
});

test("the vector mark stays visible and has a named keyboard target in a compact header", async ({
  page,
}) => {
  const brand = page.getByRole("link", { name: "Gen Electronic" });
  const mark = brand.locator("img");
  await expect(
    page.locator('link[rel="icon"][type="image/svg+xml"]'),
  ).toHaveAttribute("href", "/brand/logo.svg");
  await expect(mark).toHaveAttribute("src", "/brand/logo.svg");
  await mark.evaluate((img) => img.decode());
  await page.setViewportSize({ width: 375, height: 760 });
  await expect(brand.locator(":scope > span")).toBeHidden();
  await expect(mark).toBeVisible();
  const box = await brand.boundingBox();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Tab");
  await expect(brand).toBeFocused();
});

test("collapsible panels and compact header retain accessible controls in a narrow window", async ({
  page,
}) => {
  const library = page.locator("#toggle-library");
  const inspector = page.locator("#toggle-inspector");
  await library.click();
  await expect(library).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#component-library")).toBeHidden();
  await page.setViewportSize({ width: 640, height: 760 });
  await expect(inspector).toHaveAttribute("aria-expanded", "false");
  await library.click();
  await expect(page.locator("#component-library")).toBeVisible();
  await inspector.click();
  await expect(page.locator("#component-inspector")).toBeVisible();
  await expect(page.locator("#component-library")).toBeHidden();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "PCB", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.locator(".compact-actions > summary").click();
  await page.getByRole("button", { name: "Réglages", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toBeVisible();
  await expect(page.locator(".workspace-body")).toHaveAttribute("inert", "");
  await page.keyboard.press("Shift+Tab");
  await expect(
    modal.getByRole("button", { name: "Ouvrir l’assistant", exact: true }),
  ).toBeFocused();
  await modal.getByRole("checkbox", { name: /Effets visuels réduits/ }).check();
  await page.keyboard.press("Tab");
  await expect(
    modal.getByRole("button", { name: "Ouvrir l’assistant", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    modal.getByRole("button", { name: "Fermer la fenêtre" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(page.locator(".compact-actions > summary")).toBeFocused();
  await expect(page.locator(".workspace-body")).not.toHaveAttribute(
    "inert",
    "",
  );
});

test("assistant keeps keyboard access to the canvas and restores the previous panel", async ({
  page,
}) => {
  await page.getByRole("tab", { name: "Projet", exact: true }).click();
  await page.keyboard.press("Control+j");
  const assistant = page.getByRole("region", { name: "Assistant local" });
  await expect(
    assistant.getByRole("textbox", { name: "Demande à l’assistant local" }),
  ).toBeFocused();
  await expect(page.locator(".workspace-body")).not.toHaveAttribute(
    "inert",
    "",
  );
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(assistant).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("tab", { name: "Projet", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

test("3D scene, 2D selection, properties, undo and persistence", async ({
  page,
}, info) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await expect(page.locator(".three-canvas canvas")).toBeVisible();
  await page.screenshot({ path: info.outputPath("workbench-3d.png") });
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByTestId("part-load").click();
  const resistance = page.getByRole("textbox", {
    name: "Résistance",
    exact: true,
  });
  await resistance.fill("24");
  await resistance.press("Tab");
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.components.find(
          (c) => c.id === "load",
        ).values.resistance,
    )
    .toBe(24);
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.components.find(
          (c) => c.id === "load",
        ).values.resistance,
    )
    .toBe(12);
  await page
    .getByRole("button", { name: "Enregistrer le projet", exact: true })
    .click();
  await expect
    .poll(async () => {
      try {
        return JSON.parse(
          await readFile(join(info.dataDir, "project.genelec.json"), "utf8"),
        ).components.length;
      } catch {
        return 0;
      }
    })
    .toBe(12);
  expect(errors).toEqual([]);
});
test("component search, generated project, routing and code editing", async ({
  page,
}, info) => {
  await page
    .getByRole("textbox", { name: "Rechercher un composant" })
    .fill("NTC");
  await expect(page.locator(".catalog-row").first()).toContainText(/NTC/i);
  await openExamples(page);
  await page.getByRole("button", { name: /Banc résistif/ }).click();
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(page.locator('[data-testid^="part-"]')).toHaveCount(2);
  await page
    .getByRole("button", { name: "Router automatiquement", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Comparaison PCB" }),
  ).toBeVisible();
  expect((await info.host.call("session")).project.traces.length).toBe(0);
  await page
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect
    .poll(async () => (await info.host.call("session")).project.traces.length)
    .toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Code", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Code du firmware ESP32" });
  const source = await editor.inputValue();
  await editor.fill(source + "\n// Browser edit\n");
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect
    .poll(async () => (await info.host.call("session")).project.firmware.source)
    .toContain("// Browser edit");
});

function draftTraces(page) {
  return page.locator(".wire-preview").evaluateAll((spans) =>
    spans.map((span) => ({
      layer: span.dataset.layer,
      width: parseFloat(span.style.strokeWidth),
      points: span
        .getAttribute("points")
        .split(" ")
        .map((pair) => {
          const [x, y] = pair.split(",").map(Number);
          return { x, y };
        }),
    })),
  );
}

test("PCB draft snaps to exact pad centres and shows the same 45 degree corner as the saved route", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page
    .getByRole("button", { name: "Tracer une piste", exact: true })
    .click();
  await page.getByLabel("Largeur de piste").fill("0.6");
  const first = page.getByTestId("part-gate").locator(".pcb-pin").last();
  const end = page.getByTestId("part-pulldown").locator(".pcb-pin").first();
  await first.click();
  await end.hover();
  await expect
    .poll(async () => (await draftTraces(page))[0]?.points.length)
    .toBe(3);
  const [draft] = await draftTraces(page);
  expect(draft.points[0].x).toBeCloseTo(70.08, 6);
  expect(draft.points[2].x).toBeCloseTo(62.92, 6);
  expect(draft.points[1].x).toBeCloseTo(draft.points[2].x, 6);
  expect(draft.points[1].y).toBeCloseTo(57.16, 6);
  await page.keyboard.press("Escape");
  await expect(page.locator(".wire-preview")).toHaveCount(0);
  expect((await info.host.call("session")).project.traces).toEqual([]);
  await first.click();
  await end.click();
  await expect
    .poll(async () => (await info.host.call("session")).project.traces)
    .toEqual([expect.objectContaining(draft)]);
});

test("schematic placement is independent and manual routes cross layers through vias", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Simuler", exact: true }).waitFor();
  await openExamples(page);
  await page.getByRole("button", { name: /Banc résistif/ }).click();
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  await page.getByTestId("part-load").click();
  const physical = (await info.host.call("session")).project.components.find(
    (c) => c.id === "load",
  ).position;
  const x = page.getByRole("textbox", { name: "Position X", exact: true });
  await page
    .locator(".property-disclosure > summary")
    .filter({ hasText: "Placement" })
    .click();
  await x.fill("180");
  await x.press("Tab");
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.schematic.load.position.x,
    )
    .toBe(180);
  expect(
    (await info.host.call("session")).project.components.find(
      (c) => c.id === "load",
    ).position,
  ).toEqual(physical);
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page
    .getByRole("button", { name: "Tracer une piste", exact: true })
    .click();
  await page.getByTestId("part-source").locator(".pcb-pin").first().click();
  const point = await page.locator(".board-svg").evaluate((svg) => {
    const point = svg.createSVGPoint();
    point.x = 45;
    point.y = 60;
    const screen = point.matrixTransform(svg.getScreenCTM());
    return { x: screen.x, y: screen.y };
  });
  await page.keyboard.down("Shift");
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Shift");
  await expect(page.locator(".connection-hint")).toContainText(
    "Arrière (B.Cu)",
  );
  const arrival = page.getByTestId("part-load").locator(".pcb-pin").first();
  await arrival.hover();
  await expect(page.locator(".pending-via")).toHaveCount(1);
  await expect(page.locator(".wire-preview")).toHaveCount(2);
  await expect
    .poll(async () => (await draftTraces(page))[1].points.at(-1).x)
    .toBeCloseTo(physical.x - 10.16, 6);
  const draft = await draftTraces(page);
  await arrival.click();
  await expect
    .poll(async () => (await info.host.call("session")).project.vias.length)
    .toBe(1);
  const routed = (await info.host.call("session")).project;
  expect(routed.traces).toEqual(draft.map((t) => expect.objectContaining(t)));
  await expect(page.locator(".pending-via")).toHaveCount(0);
  expect(routed.traces.map((t) => t.layer).sort()).toEqual(["B.Cu", "F.Cu"]);
  await page.getByRole("button", { name: "Sélectionner", exact: true }).click();
  await page.getByTestId("via-" + routed.vias[0].id).click();
  const tool = page.getByRole("group", { name: "Inspection du cuivre" });
  await expect(tool).toContainText("Perçage");
  await tool.getByRole("button", { name: "Retirer ce via" }).click();
  await page.getByRole("button", { name: "Conserver la carte" }).click();
  expect((await info.host.call("session")).project).toEqual(routed);
  await tool.getByRole("button", { name: "Retirer ce via" }).click();
  await page.getByRole("button", { name: "Confirmer la modification" }).click();
  await expect
    .poll(async () => (await info.host.call("session")).project.vias)
    .toEqual([]);
  expect((await info.host.call("session")).project.traces).toEqual(
    routed.traces,
  );
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await info.host.call("session")).project.vias)
    .toEqual(routed.vias);
});

test("PCB copper inspection filters layers and repairs a removed track without replacing the other branches", async ({
  page,
}, info) => {
  const read = () => info.host.call("session");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("PCB").click();
  await button("Router automatiquement").click();
  await button("Appliquer cette proposition").click();
  const dialog = page.getByRole("dialog", { name: "Comparaison PCB" });
  await expect(dialog).toHaveCount(0);
  const original = await read();
  expect(original.airwires).toEqual([]);
  const track = original.project.traces.find((t) => t.netId === "vin");
  await button("Inspecter le cuivre").click();
  const panel = page.getByRole("group", { name: "Inspection du cuivre" });
  const layer = panel.getByRole("combobox", { name: "Face de cuivre" });
  await layer.selectOption("B.Cu");
  await expect(page.locator(".pcb-copper .trace-front")).toHaveCount(0);
  await layer.selectOption(track.layer);
  await panel
    .getByRole("combobox", { name: "Piste ou via" })
    .selectOption("trace/" + track.id);
  await expect(page.getByTestId("trace-" + track.id)).toHaveAttribute(
    "data-copper",
    "selected",
  );
  await expect(panel).toContainText("Largeur");
  await page.screenshot({ path: info.outputPath("inspect-copper.png") });
  await button("Retirer cette piste").click();
  await button("Confirmer la modification").click();
  await expect
    .poll(async () => (await read()).airwires.length)
    .toBeGreaterThan(0);
  const partial = await read();
  expect(partial.project.components).toEqual(original.project.components);
  expect(partial.project.traces).toEqual(
    original.project.traces.filter((t) => t.id !== track.id),
  );
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await button("Router automatiquement").click();
  await button("Appliquer cette proposition").click();
  await expect(dialog).toHaveCount(0);
  const repaired = await read();
  expect(repaired.airwires).toEqual([]);
  expect(
    repaired.project.traces.slice(0, partial.project.traces.length),
  ).toEqual(partial.project.traces);
  expect(repaired.project.vias.slice(0, partial.project.vias.length)).toEqual(
    partial.project.vias,
  );
  const via = repaired.project.vias[0];
  await button("Inspecter le cuivre").click();
  await panel
    .getByRole("combobox", { name: "Piste ou via" })
    .selectOption("via/" + via.id);
  await button("Retirer ce via").click();
  await button("Confirmer la modification").click();
  await expect.poll(async () => (await read()).openCopper.length).toBe(2);
  await page.keyboard.press("Escape");
  await button("Router automatiquement").click();
  await button("Appliquer cette proposition").click();
  await expect(dialog).toHaveCount(0);
  const restored = await read();
  expect(restored.airwires).toEqual([]);
  expect(restored.openCopper).toEqual([]);
  expect(restored.project.traces).toEqual(repaired.project.traces);
  expect(restored.project.vias).toHaveLength(repaired.project.vias.length);
  expect(restored.project.vias.at(-1)).toMatchObject({
    position: via.position,
    netId: via.netId,
    diameter: via.diameter,
    drill: via.drill,
  });
});

test("PCB flags loose ends and reuses them after a manual move, without changing the saved tracks", async ({
  page,
}, info) => {
  const read = () => info.host.call("session");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const proposal = await info.host.call("previewPcbLayout", {
    expectedRevision: (await read()).project.revision,
  });
  const routed = await info.host.call("applyPcbLayout", {
    expectedRevision: proposal.revision,
    previewId: proposal.id,
  });
  const moved = await info.host.call("apply", {
    expectedRevision: routed.project.revision,
    commands: [{ type: "moveComponent", id: "source", x: 96, y: 43 }],
  });
  expect(moved.openCopper.length).toBeGreaterThan(0);
  await page.reload();
  await button("PCB").click();
  await button("Inspecter le cuivre").click();
  const marks = page.locator(".pcb-copper .pcb-copper-marker");
  await expect(marks).toHaveCount(moved.openCopper.length);
  const panel = page.getByRole("group", { name: "Inspection du cuivre" });
  const pick = panel.getByRole("combobox", { name: "Piste ou via" });
  const first = moved.openCopper[0];
  const id = (first.via ? "via/" : "trace/") + first.id;
  await panel.getByRole("button", { name: /Cuivre à vérifier/ }).click();
  await expect(pick).toHaveValue(id);
  await panel
    .getByRole("combobox", { name: "Face de cuivre" })
    .selectOption("B.Cu");
  await expect(marks).toHaveCount(
    moved.openCopper.filter((e) => !e.layer || e.layer === "B.Cu").length,
  );
  await panel
    .getByRole("combobox", { name: "Face de cuivre" })
    .selectOption("all");
  await marks.first().click();
  await expect(pick).toHaveValue(id);
  await page.screenshot({ path: info.outputPath("inspection-extremites.png") });
  await page.keyboard.press("Escape");
  await button("Router automatiquement").click();
  const dialog = page.getByRole("dialog", { name: "Comparaison PCB" });
  const maps = dialog.locator(".pcb-map");
  await expect(maps.first().locator(".pcb-copper-marker")).toHaveCount(
    moved.openCopper.length,
  );
  await expect(maps.last().locator(".pcb-copper-marker")).toHaveCount(0);
  expect(await read()).toEqual(moved);
  await button("Appliquer cette proposition").click();
  await expect(dialog).toHaveCount(0);
  const repaired = await read();
  expect(repaired.airwires).toEqual([]);
  expect(repaired.openCopper).toEqual([]);
  for (const key of ["traces", "vias", "components"]) {
    const saved = moved.project[key];
    expect(repaired.project[key].slice(0, saved.length)).toEqual(saved);
  }
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await read()).openCopper)
    .toEqual(moved.openCopper);
});

test("design review shows actual calculated changes before explicit application", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByTestId("part-load").click();
  const watts = page.getByRole("textbox", {
    name: "Puissance nominale",
    exact: true,
  });
  await watts.fill("1");
  await watts.press("Tab");
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.components.find(
          (c) => c.id === "load",
        ).values.ratedPower,
    )
    .toBe(1);
  await page.getByRole("button", { name: "Ouvrir l’assistant local" }).click();
  await page.getByText("Outils de calcul sans modèle", { exact: true }).click();
  await page
    .getByRole("button", { name: "Analyser le dimensionnement" })
    .click();
  const proposal = page
    .locator(".proposal-card")
    .filter({ hasText: "ratedPower" });
  await expect(proposal).toBeVisible();
  await captureAssistantState(page, info, "proposal");
  expect(
    (await info.host.call("session")).project.components.find(
      (c) => c.id === "load",
    ).values.ratedPower,
  ).toBe(1);
  await proposal
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.components.find(
          (c) => c.id === "load",
        ).values.ratedPower,
    )
    .toBe(25);
});

test("multiple selection duplicates and deletes an entire group with undo", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByTestId("part-load").click();
  await page.getByTestId("part-mosfet").click({ modifiers: ["Shift"] });
  await expect(page.locator(".pcb-component.selected")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Dupliquer la sélection", exact: true })
    .click();
  await expect
    .poll(
      async () => (await info.host.call("session")).project.components.length,
    )
    .toBe(14);
  await expect(page.locator(".pcb-component.selected")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Supprimer la sélection", exact: true })
    .click();
  await expect
    .poll(
      async () => (await info.host.call("session")).project.components.length,
    )
    .toBe(12);
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect
    .poll(
      async () => (await info.host.call("session")).project.components.length,
    )
    .toBe(14);
});

test("KiCad routing file opens a real preview before application", async ({
  page,
}, info) => {
  await openExamples(page);
  await page.getByRole("button", { name: /Banc résistif/ }).click();
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page
    .getByRole("button", { name: "Router automatiquement", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Comparaison PCB" }),
  ).toBeVisible();
  expect((await info.host.call("session")).project.traces.length).toBe(0);
  await page
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect
    .poll(async () => (await info.host.call("session")).project.traces.length)
    .toBeGreaterThanOrEqual(2);
  const bundle = await info.host.call("exportDesign");
  const source = bundle.files.find((f) => f.name === "board.kicad_pcb").content;
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect
    .poll(async () => (await info.host.call("session")).project.traces.length)
    .toBe(0);
  await page.getByRole("button", { name: "Exporter", exact: true }).click();
  await page.getByLabel("Fichier de routage KiCad").setInputFiles({
    name: "board.kicad_pcb",
    mimeType: "text/plain",
    buffer: Buffer.from(source),
  });
  const proposal = page.locator(".proposal-card");
  await expect(proposal).toBeVisible();
  expect((await info.host.call("session")).project.traces.length).toBe(0);
  await proposal
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect
    .poll(async () => (await info.host.call("session")).project.traces.length)
    .toBeGreaterThanOrEqual(2);
});

test("parameter sweep leaves the project unchanged until a reviewed candidate is applied", async ({
  page,
}, info) => {
  await openExamples(page);
  await page.getByRole("button", { name: /Banc résistif/ }).click();
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByTestId("part-load").click();
  const before = (await info.host.call("session")).project;
  await page.getByRole("tab", { name: "Études", exact: true }).click();
  await page.getByLabel("Début du balayage", { exact: true }).fill("50");
  await page.getByLabel("Fin du balayage", { exact: true }).fill("200");
  await page.getByLabel("Nombre de variantes", { exact: true }).fill("4");
  await page.getByLabel("Durée par variante · s", { exact: true }).fill("0,01");
  await page
    .getByRole("button", { name: "Calculer les variantes", exact: true })
    .click();
  await expect(page.locator('[data-testid^="study-point-"]')).toHaveCount(4);
  expect((await info.host.call("session")).project).toEqual(before);
  await page.screenshot({ path: info.outputPath("study-sweep.png") });
  await page
    .getByRole("button", { name: "Prévisualiser la variante 1", exact: true })
    .click();
  await expect(page.locator(".proposal-card")).toBeVisible();
  expect(
    (await info.host.call("session")).project.components.find(
      (c) => c.id === "load",
    ).values.resistance,
  ).toBe(before.components.find((c) => c.id === "load").values.resistance);
  await page
    .getByRole("button", { name: "Appliquer cette proposition", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.components.find(
          (c) => c.id === "load",
        ).values.resistance,
    )
    .toBe(50);
  await page
    .getByRole("button", { name: "Fermer l’assistant", exact: true })
    .click();
  await expect(page.locator(".study-results .study-error")).toContainText(
    "Le projet a changé",
  );
});

test("seeded tolerance study supports network probes and exports a reproducible report", async ({
  page,
}) => {
  await openExamples(page);
  await page.getByRole("button", { name: /Banc résistif/ }).click();
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("tab", { name: "Études", exact: true }).click();
  await page
    .getByLabel("Type d’étude", { exact: true })
    .selectOption("tolerance");
  await page.getByLabel("Tolérance 1", { exact: true }).fill("10");
  await page.getByLabel("Graine reproductible", { exact: true }).fill("123");
  await page.getByLabel("Nombre de variantes", { exact: true }).fill("6");
  await page.getByLabel("Durée par variante · s", { exact: true }).fill("0.01");
  await page
    .getByLabel("Sonde de l’étude", { exact: true })
    .selectOption("voltage");
  await page
    .getByRole("button", { name: "Calculer les variantes", exact: true })
    .click();
  await expect(page.locator('[data-testid^="study-point-"]')).toHaveCount(6);
  await expect(page.locator(".study-results")).toContainText("graine 123");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const saved = await download;
  const report = JSON.parse(await readFile(await saved.path(), "utf8"));
  expect(report.request.plan.seed).toBe(123);
  expect(report.unit).toBe("V");
  expect(report.points).toHaveLength(6);
});

test("555 oscillator generates a real periodic signal and exposes its output state", async ({
  page,
}, info) => {
  await openExamples(page);
  await page.getByRole("button", { name: /Oscillateur 555/ }).click();
  await page.getByLabel("Tension d’entrée", { exact: true }).fill("5");
  await page.getByLabel("Charge en sortie haute", { exact: true }).fill("0.01");
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(page.locator('[data-testid^="part-"]')).toHaveCount(8);
  await page.getByTestId("part-timer").click();
  await page
    .getByRole("combobox", { name: "Mode de simulation" })
    .selectOption("interactive");
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(page.getByTestId("simulation-status")).toContainText(
    "Analyse disponible",
    { timeout: 30000 },
  );
  await expect(page.getByText("Sortie logique", { exact: true })).toBeVisible();
  expect(
    (await info.host.call("session")).project.simulationSettings.maxTimeStep,
  ).toBe(0.00002);
  await page.screenshot({ path: info.outputPath("oscillator-555.png") });
});

test("instrument panel resizes, persists and keeps its height across tabs", async ({
  page,
}) => {
  const dock = page.locator(".bottom-panel");
  const height = async () => Math.round((await dock.boundingBox()).height);
  const original = await height();
  for (const name of ["Études", "Événements", "Banc d’essai", "Oscilloscope"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    expect(await height()).toBe(original);
  }
  const separator = page.getByRole("separator", {
    name: "Hauteur du panneau inférieur",
  });
  const handle = await separator.boundingBox();
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2 - 64,
    { steps: 8 },
  );
  await page.mouse.up();
  expect(await height()).toBe(original + 64);
  await separator.focus();
  await page.keyboard.press("ArrowUp");
  expect(await height()).toBe(original + 80);
  await page
    .getByRole("button", { name: "Replier le panneau inférieur", exact: true })
    .click();
  expect(await height()).toBe(44);
  await expect(page.locator(".bottom-panel-content")).toBeHidden();
  await page
    .getByRole("button", { name: "Déplier le panneau inférieur", exact: true })
    .click();
  expect(await height()).toBe(original + 80);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible();
  expect(await height()).toBe(original + 80);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect
    .poll(
      async () => (await page.locator(".canvas-stage").boundingBox()).height,
    )
    .toBeGreaterThanOrEqual(159);
  for (const name of ["Études", "Événements", "Oscilloscope"]) {
    const before = await height();
    await page.getByRole("tab", { name, exact: true }).click();
    expect(await height()).toBe(before);
  }
  // At high zoom / very short windows the workspace scrolls instead of clipping tools.
  await page.setViewportSize({ width: 640, height: 450 });
  await dock.scrollIntoViewIfNeeded();
  const scrolling = await page.locator(".workspace-body").evaluate((node) => ({
    height: node.clientHeight,
    scroll: node.scrollHeight,
    overflow: getComputedStyle(node).overflowY,
  }));
  expect(scrolling.overflow).toBe("auto");
  expect(scrolling.scroll).toBeGreaterThan(scrolling.height);
});

test("property fields keep units on one row and document labels use millimetres", async ({
  page,
}) => {
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.locator('[data-testid="part-load"]').click();
  await page.getByRole("tab", { name: "Propriétés", exact: true }).click();
  const input = page
    .locator(".property-fields")
    .getByRole("textbox", { name: "Résistance", exact: true });
  await expect(input).toBeVisible();
  const valueBox = await input.boundingBox();
  const unitBox = await input
    .locator("..")
    .locator(".number-field-unit")
    .boundingBox();
  expect(unitBox.x).toBeGreaterThanOrEqual(valueBox.x + valueBox.width - 1);
  expect(
    Math.abs(unitBox.y + unitBox.height / 2 - valueBox.y - valueBox.height / 2),
  ).toBeLessThan(2);
  const referenceSize = await page
    .locator(".component-ref")
    .first()
    .evaluate((node) => node.getBBox().height);
  expect(referenceSize).toBeLessThan(5);
  await input.fill("24,5");
  await input.press("Enter");
  await expect(input).toHaveValue("24.5");
  await input.fill("bad");
  await input.press("Enter");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await input.focus();
  await input.press("Escape");
  await expect(input).toHaveValue("24.5");
});

test("multi-board workshop edits shared and independent boards, sketches a solid and restores the board editor", async ({
  page,
}, info) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openExamples(page);
  await page.getByRole("button", { name: /Chariot Modbus/ }).click();
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  const panel = page.getByRole("complementary", {
    name: "Inspecteur du montage",
  });
  await expect(panel).toBeVisible();
  const tree = page.locator(".project-tree");
  const revision = (await info.host.call("session")).project.revision;
  await tree
    .getByRole("button", { name: "Masquer Platine", exact: true })
    .click();
  await expect(
    tree.getByRole("button", { name: "Afficher Platine", exact: true }),
  ).toBeVisible();
  await tree
    .locator(".assembly-tree-row")
    .getByRole("button", { name: /Commande.*PCB/ })
    .click();
  expect((await info.host.call("session")).project.revision).toBe(revision);
  await tree
    .getByRole("button", { name: "Afficher Platine", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "Placer un autre exemplaire" })
    .click();
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.assembly.mounts.length,
    )
    .toBe(3);
  await page.getByRole("button", { name: "Dessiner", exact: true }).click();
  await panel.getByRole("button", { name: "Extruder la pièce" }).click();
  await expect(
    panel.getByRole("button", { name: "Exporter la pièce STL" }),
  ).toBeVisible();
  const project = (await info.host.call("session")).project;
  const created = project.assembly.parts.at(-1);
  const halfWidth =
    (created.features[0].profile[1].x - created.features[0].profile[0].x) / 2;
  const boardRight = Math.max(
    ...project.assembly.mounts.map(
      (m) => m.position.x + project.board.width / 2,
    ),
  );
  expect(created.position.x - halfWidth).toBeGreaterThanOrEqual(
    boardRight + 12,
  );
  await expect(
    page.getByRole("button", { name: "Déplacer sur Z", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Câbler", exact: true }).click();
  await panel.getByRole("button", { name: /D1.*mm/ }).click();
  await expect(panel.getByText(/Cuivre à 20/)).toBeVisible();
  await page
    .getByRole("tab", { name: "Paramètres de l’essai", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Lancer l’essai" }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("montage.png") });
  await page.getByRole("button", { name: "Assembler", exact: true }).click();
  await tree
    .locator(".assembly-tree-row")
    .getByRole("button", { name: /Entraînement.*PCB/ })
    .click();
  await panel.getByRole("button", { name: "Modifier cette carte" }).click();
  await expect(
    page.getByRole("combobox", { name: "Carte active" }),
  ).toHaveValue("drive");
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("industrial station reopens its recorded trace and compares an instrument CSV", async ({
  page,
}, info) => {
  test.setTimeout(90000);
  await openExamples(page);
  await page.getByRole("button", { name: /Station pneumatique/ }).click();
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  const panel = page.getByRole("complementary", {
    name: "Inspecteur du montage",
  });
  await page.getByRole("tab", { name: "Paramètres de l’essai" }).click();
  const button = page.getByRole("button", { name: "Lancer l’essai" });
  await button.click();
  await page.getByRole("tab", { name: "Mesures", exact: true }).click();
  const section = page.getByRole("region", { name: "Instruments du montage" });
  await expect(
    section.getByRole("button", { name: "Exporter le signal" }),
  ).toBeVisible({ timeout: 45000 });
  const selector = section.getByRole("combobox", { name: "Signal du montage" });
  await selector.selectOption("j/rod");
  const [saved] = await info.host.call("machineRecordings");
  const values = await info.host.call("machineChannel", {
    recording: saved.id,
    channel: "j/rod",
  });
  await section.locator("input[type=file]").setInputFiles({
    name: "mesure-mm.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(values),
  });
  await expect(section.getByText(/erreur RMS 0\.00 mm/)).toBeVisible();
  const delivered = page.waitForEvent("download");
  await section.getByRole("button", { name: "Exporter le signal" }).click();
  expect((await delivered).suggestedFilename()).toMatch(/rod\.csv$/);
  await page.reload();
  const montage = page.getByRole("button", { name: "Montage", exact: true });
  await expect(montage).toBeVisible();
  if ((await montage.getAttribute("aria-pressed")) !== "true")
    await montage.click();
  const history = section.getByRole("combobox", {
    name: "Rouvrir un essai du projet",
  });
  await history.selectOption(saved.id);
  await expect(
    section.getByRole("button", { name: "Exporter le signal" }),
  ).toBeVisible();
});

test("frame intervals during an orbit around the six-axis assembly", async ({
  page,
}, info) => {
  test.skip(
    !process.env.GEN_VIEWPORT_EVIDENCE,
    "Campagne de mesures explicite",
  );
  test.setTimeout(120000);
  const result = await measureRobotOrbit(page, {
    directory: resolve(process.env.GEN_VIEWPORT_EVIDENCE),
    runtime: "chromium",
    revision: async () => (await info.host.call("session")).project.revision,
  });
  console.log(JSON.stringify(result));
});

test("create a second board in the current project and compare live readings", async ({
  page,
}, info) => {
  const project = async () => (await info.host.call("session")).project;
  const original = await project();
  await page
    .getByRole("button", { name: "Ajouter une carte", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nom de la carte").fill("Capteurs");
  await dialog.getByRole("button", { name: "Ajouter la carte" }).click();
  await expect(dialog).toBeHidden();
  const created = await project();
  expect(created.id).toBe(original.id);
  expect(created.assembly.mounts).toHaveLength(2);
  expect(created.components).toHaveLength(0);
  const picker = page.getByRole("combobox", { name: "Carte active" });
  await picker.selectOption("main");
  await expect(picker).toHaveValue("main");
  expect((await project()).revision).toBe(created.revision);
  await page.getByRole("tab", { name: "Suivi", exact: true }).click();
  await page.getByText("Composants suivis", { exact: false }).first().click();
  const inspector = page.locator("#component-inspector");
  await expect(
    inspector.getByRole("button", { name: "Vider le suivi" }),
  ).toBeDisabled();
  const choices = inspector.getByRole("checkbox");
  await choices.nth(0).check();
  await choices.nth(1).check();
  const table = inspector.getByRole("table", {
    name: "Mesures de la sélection",
  });
  await expect(table.getByRole("row")).toHaveCount(3);
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(table.locator("tbody tr:first-child td").first()).toHaveText(
    /V/,
  );
  await choices.nth(2).check();
  await expect(table.getByRole("row")).toHaveCount(4);
  await page.screenshot({ path: info.outputPath("supervision.png") });
  await page.reload();
  await expect(
    page.getByRole("combobox", { name: "Carte active" }).locator("option"),
  ).toHaveCount(2);
});

test("mesh a solid, select boundary faces and solve its static deflection", async ({
  page,
}, info) => {
  const { project } = await info.host.call("generate", {
    template: "machineCarriage",
    name: "Poutre en aluminium",
    boardWidth: 120,
    boardHeight: 90,
    inputVoltage: 12,
    loadCurrent: 0.1,
  });
  const plate = project.assembly.parts.find((part) => part.id === "plate");
  plate.features = [
    {
      operation: "add",
      base: 0,
      depth: 4,
      radius: 0,
      center: { x: 0, y: 0 },
      profile: [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 8 },
        { x: 0, y: 8 },
      ],
    },
  ];
  await info.host.call("apply", {
    expectedRevision: project.revision,
    commands: [{ type: "setAssembly", assembly: project.assembly }],
  });
  await page.reload();
  await page.getByRole("button", { name: "Dessiner", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Pièce", exact: true })
    .selectOption("plate");
  const study = page.locator(".structural-study");
  await study.locator("summary").first().click();
  await study.getByRole("button", { name: "Mailler le solide" }).click();
  const fixed = study.getByLabel("Face encastrée");
  const loaded = study.getByLabel("Face chargée");
  await expect(fixed.locator("option")).toHaveCount(7, { timeout: 30000 });
  const faceAt = async (x) =>
    fixed
      .locator("option")
      .filter({ hasText: new RegExp("\\(" + x + " · 4 · 2\\)") })
      .getAttribute("value");
  await fixed.selectOption(await faceAt(0));
  const solve = study.getByRole("button", { name: "Calculer la déformation" });
  await expect(solve).toBeDisabled();
  await loaded.selectOption(await faceAt(80));
  await solve.click();
  await expect(study.getByText(/Déplacement maximal/)).toContainText("0.057", {
    timeout: 30000,
  });
  await expect(study.getByText(/Réaction de l’encastrement/)).toContainText(
    "MPa",
  );
  await study.getByLabel("Matériau").selectOption("steel");
  await expect(study.getByText(/Déplacement maximal/)).toHaveCount(0);
  await solve.click();
  await expect(study.getByText(/Déplacement maximal/)).toContainText("0.018", {
    timeout: 30000,
  });
});

test("compare component voltages and currents on two mounted boards at the same recorded instant", async ({
  page,
}, info) => {
  const { project } = await info.host.call("generate", {
    template: "resistorLab",
    name: "Banc double",
    inputVoltage: 12,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const origin = { x: 0, y: 0, z: 0 };
  const mounts = ["Amont", "Aval"].map((name, index) => ({
    id: "pcb" + index,
    name,
    designId: "main",
    parentId: null,
    program: null,
    position: { ...origin, x: 135 * index },
    rotation: origin,
  }));
  const [from, to] = mounts.map((m) => ({
    instanceId: m.id,
    componentId: "source",
    pinId: "2",
  }));
  await info.host.call("apply", {
    expectedRevision: project.revision,
    commands: [
      {
        type: "setAssembly",
        assembly: {
          active: "main",
          activeName: project.name,
          designs: [],
          mounts,
          parts: [],
          wires: [
            {
              id: "common",
              name: "Commun",
              from,
              to,
              via: [],
              lengthMm: 135,
              sectionMm2: 0.5,
            },
          ],
        },
      },
    ],
  });
  await page.reload();
  const panel = page.locator("#component-inspector");
  await page.getByRole("tab", { name: "Suivi", exact: true }).click();
  await panel.locator("summary").filter({ hasText: "Éléments suivis" }).click();
  const reference = project.components.find((c) => c.id === "load").reference;
  for (const { name } of mounts) {
    await panel
      .getByRole("checkbox", { name: name + " · " + reference, exact: true })
      .check();
  }
  const table = panel.getByRole("table", { name: "Mesures de la sélection" });
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  for (const row of await table.locator("tbody tr").all()) {
    await expect(row.locator("td").nth(0)).toHaveText(/V/);
    await expect(row.locator("td").nth(1)).toHaveText(/A/);
  }
  const dock = page.getByRole("region", { name: "Instruments du montage" });
  await dock
    .getByRole("combobox", { name: "Signal du montage" })
    .selectOption("v/pcb1/load");
  const cursor = dock.getByRole("slider", { name: "Curseur de mesure" });
  await cursor.focus();
  await cursor.press("Home");
  await expect(
    panel
      .getByRole("region", { name: "Supervision du montage" })
      .locator("small"),
  ).toHaveText("0 s");
  await cursor.press("End");
  await expect(
    panel
      .getByRole("region", { name: "Supervision du montage" })
      .locator("small"),
  ).toContainText("650");
});

test("robot uses the same simulation command across views and exposes one optional grid", async ({
  page,
}, info) => {
  await openExamples(page);
  await page.getByRole("button", { name: /Bras articulé/ }).click();
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  const mode = page.getByRole("combobox", { name: "Mode de simulation" });
  await expect(mode).toHaveValue("assembly");
  const { project } = await info.host.call("session");
  expect(project.assembly.parts.some((part) => part.id === "plate")).toBe(
    false,
  );
  await page.getByRole("button", { name: "Dessiner" }).click();
  await expect(
    page.getByRole("button", { name: "Montage", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Replier les propriétés" }).click();
  await expect(
    page.getByRole("button", { name: "Montage", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Ouvrir les propriétés", exact: true })
    .click();
  const grid = page.getByRole("button", { name: "Grille de référence" });
  await expect(grid).toHaveAttribute("aria-pressed", "false");
  await grid.click();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  const dock = page.getByRole("region", { name: "Instruments du montage" });
  await expect(
    dock.getByRole("combobox", { name: "Signal du montage" }),
  ).toBeVisible({ timeout: 30000 });
  const assemblyPanel = page.locator("#component-inspector");
  await page.getByRole("tab", { name: "Suivi", exact: true }).click();
  await assemblyPanel
    .locator("summary")
    .filter({ hasText: "Éléments suivis" })
    .click();
  const entities = assemblyPanel.getByRole("checkbox");
  await entities.nth(1).check();
  await entities.nth(2).check();
  const monitor = assemblyPanel.getByRole("region", {
    name: "Supervision du montage",
  });
  await expect(monitor.locator("dd")).toHaveCount(2);
  await expect(monitor.locator("dd").first()).toHaveText(/°|mm/);
  await page.screenshot({ path: info.outputPath("robot.png") });
  await page.getByRole("button", { name: "Carte", exact: true }).click();
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  await expect(mode).toHaveValue("assembly");
  await mode.selectOption("interactive");
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 640, height: 740 });
  await expect(mode).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ajouter une carte", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("compact.png") });
});

test("importing a board preserves the source project and undoes in one step", async ({
  page,
}, info) => {
  const origin = (await info.host.call("session")).project;
  const archive = await info.host.call("exportPortable", {
    expectedRevision: origin.revision,
  });
  await page
    .getByRole("button", { name: "Ajouter une carte", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nom de la carte").fill("Acquisition");
  await dialog.getByLabel(/Importer une carte/).setInputFiles({
    name: "mesure.genelec",
    mimeType: "application/zip",
    buffer: Buffer.from(archive, "base64"),
  });
  await dialog.getByRole("button", { name: "Ajouter la carte" }).click();
  await expect(dialog).toBeHidden();
  const imported = (await info.host.call("session")).project;
  expect(imported.id).toBe(origin.id);
  expect(imported.components).toEqual(origin.components);
  expect(imported.assembly.activeName).toBe("Acquisition");
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect
    .poll(async () => (await info.host.call("session")).project.assembly)
    .toBeNull();
  await page.getByRole("button", { name: "Rétablir", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Carte active" }),
  ).toHaveValue(imported.assembly.active);
});

test("watch two moving axes while the simulation is running and stop from the common toolbar", async ({
  page,
}) => {
  await openExamples(page);
  await page.getByRole("button", { name: /Bras articulé/ }).click();
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  await page.getByRole("tab", { name: "Paramètres de l’essai" }).click();
  const panel = page.locator("#component-inspector");
  const duration = page.getByRole("textbox", { name: /Durée virtuelle/ });
  await duration.fill("600");
  await duration.press("Enter");
  await page.getByRole("tab", { name: "Suivi", exact: true }).click();
  await panel.locator("summary").filter({ hasText: "Éléments suivis" }).click();
  await panel.getByRole("checkbox", { name: "Axe 1", exact: true }).check();
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  const stop = page.getByRole("button", { name: "Arrêter", exact: true });
  await expect(stop).toBeVisible();
  await panel.getByRole("checkbox", { name: "Axe 2", exact: true }).check();
  const monitor = panel.getByRole("region", { name: "Supervision du montage" });
  await expect(monitor.locator("dd")).toHaveCount(2);
  await expect(monitor.locator("small")).toHaveText(/[1-9].*s/, {
    timeout: 15000,
  });
  await expect(monitor.locator("dd").first()).toHaveText(/°/);
  await stop.click();
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible();
  await expect(monitor.locator("small")).toHaveText("Sans mesure");
});

for (const template of ["Récupération d’eau", "Robot de potager"]) {
  test(
    template + " uses a shared scene, instrument dock and contextual checks",
    async ({ page }, info) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openExamples(page);
      const chooser = page.getByRole("dialog");
      await chooser
        .getByLabel("Famille d’exemples")
        .selectOption("Environnement");
      await chooser.getByRole("searchbox").fill(template);
      await chooser.getByRole("button", { name: new RegExp(template) }).click();
      await chooser.getByRole("button", { name: "Créer le projet" }).click();
      const montage = page.getByRole("button", {
        name: "Montage",
        exact: true,
      });
      await expect(montage).toHaveAttribute("aria-pressed", "true");
      const canvas = page.getByTestId("three-viewport").locator("canvas");
      await expect(canvas).toBeVisible();
      expect((await canvas.boundingBox()).height).toBeGreaterThanOrEqual(300);
      await expect(page.locator(".canvas-stage .world-screens")).toHaveCount(0);
      const displays = page.getByRole("tab", { name: "Afficheurs" });
      {
        const height = (await canvas.boundingBox()).height;
        await displays.click();
        await expect(
          page.locator(".bottom-panel .world-screen").first(),
        ).toBeVisible();
        expect((await canvas.boundingBox()).height).toBe(height);
      }
      const saved = await info.host.call("session");
      await page.getByRole("tab", { name: /Contrôles/ }).click();
      await expect(montage).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "Carte", exact: true }).click();
      await page.getByRole("button", { name: "PCB", exact: true }).click();
      await montage.click();
      await expect(canvas).toBeVisible();
      expect((await info.host.call("session")).project.revision).toBe(
        saved.project.revision,
      );
      await page.getByRole("tab", { name: "Propriétés", exact: true }).click();
      await page.screenshot({
        path: info.outputPath("environnement-1280.png"),
        animations: "disabled",
      });
      await page.setViewportSize({ width: 640, height: 640 });
      await page.locator(".compact-actions > summary").click();
      await page.getByRole("button", { name: "Réglages", exact: true }).click();
      await page.getByRole("button", { name: "Clair", exact: true }).click();
      await page.keyboard.press("Escape");
      await expect(montage).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Simuler", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(640);
      await expect(page.locator(".application-frame")).toHaveAttribute(
        "data-theme",
        "light",
      );
      await expect(page.locator(".app-header")).toHaveCSS(
        "background-color",
        "rgb(250, 251, 252)",
      );
      await page.screenshot({
        path: info.outputPath("environnement-640.png"),
        animations: "disabled",
      });
      await page.reload();
      await expect(page.locator(".application-frame")).toHaveAttribute(
        "data-theme",
        "light",
      );
    },
  );
}

test("daylight instruments keep their contrast and switching back restores the default palette", async ({
  page,
}) => {
  const frame = page.locator(".application-frame");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const selectTheme = async (label) => {
    await button("Réglages").click();
    await button(label).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
  };
  await expect(frame).toHaveAttribute("data-theme", "dark");
  await button("Carte").click();
  await button("3D").click();
  await page
    .locator(".overlay-toggle")
    .filter({ hasText: "Thermique" })
    .click();
  const legend = page.locator(".thermal-legend");
  await expect(legend).toBeVisible();
  const palette = () =>
    legend.evaluate((node) => ({
      legend: getComputedStyle(node).backgroundColor,
      scale: getComputedStyle(node.querySelector("p")).color,
      panel: getComputedStyle(document.querySelector(".app-header"))
        .backgroundColor,
    }));
  const dark = await palette();
  await selectTheme("Clair");
  await expect(frame).toHaveAttribute("data-theme", "light");
  const light = await palette();
  const luminance = (rgb) => {
    const channels = rgb.match(/\d+/g).map((n) => Number(n) / 255);
    return channels.reduce((sum, v, i) => {
      const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][i];
    }, 0);
  };
  expect(
    (luminance(light.scale) + 0.05) / (luminance(light.legend) + 0.05),
  ).toBeGreaterThanOrEqual(4.5);
  expect(luminance(light.panel)).toBeGreaterThan(luminance(light.legend));
  const activeView = button("3D");
  await activeView.focus();
  await expect(activeView).toHaveCSS("outline-style", "solid");
  await expect(activeView).toHaveCSS("outline-width", "2px");
  await page.getByRole("tab", { name: "Banc d’essai" }).click();
  const ambient = page.getByRole("textbox", { name: "Température ambiante" });
  const field = page.locator(".number-field-control").filter({ has: ambient });
  const [surface, border] = await field.evaluate((e) => {
    const s = getComputedStyle(e);
    return [s.backgroundColor, s.borderTopColor];
  });
  expect(
    (luminance(surface) + 0.05) / (luminance(border) + 0.05),
  ).toBeGreaterThanOrEqual(3);
  await selectTheme("Sombre");
  await expect(frame).toHaveAttribute("data-theme", "dark");
  expect(await palette()).toEqual(dark);
});

test("the startup fallback respects a saved light theme when the workspace cannot load", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Réglages", exact: true }).click();
  await page.getByRole("button", { name: "Clair", exact: true }).click();
  await page.route("**/assets/index-*.js", (route) => route.abort());
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  const mark = page.locator("#startup-fallback img");
  await expect(mark).toHaveAttribute("src", "/brand/logo.svg");
  await mark.evaluate((img) => img.decode());
  await expect(mark).toBeVisible();
  await expect(page.locator("#startup-fallback")).toHaveCSS(
    "background-color",
    "rgb(237, 240, 242)",
  );
});

test("laboratory shows its time limit and keeps the project's ambient after a live change", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await page
    .getByRole("button", { name: "Mettre en pause", exact: true })
    .click();
  const status = page.getByTestId("laboratory-status");
  await expect(status).toContainText(/En pause.*\/ 10 s/);
  await page.getByRole("tab", { name: "Banc d’essai" }).click();
  const ambient = page.getByRole("textbox", { name: "Température ambiante" });
  await expect(ambient).toHaveValue("19");
  await ambient.fill("28");
  await ambient.press("Enter");
  await page.getByRole("tab", { name: "Événements" }).click();
  await expect(page.getByText("Ambiante : 28 °C")).toBeVisible();
  await page.getByRole("tab", { name: "Banc d’essai" }).click();
  await page
    .getByRole("combobox", { name: "Vitesse de simulation" })
    .selectOption("100");
  await page.getByRole("button", { name: "Reprendre l’essai" }).click();
  await expect(status).toContainText("Terminé · durée atteinte", {
    timeout: 30000,
  });
  await expect(ambient).toHaveValue("19");
  await ambient.fill("23");
  await ambient.press("Enter");
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.simulationSettings.ambient,
    )
    .toBe(23);
});

test("a board trial stays attached to its source while another PCB is open", async ({
  page,
}, info) => {
  await page
    .getByRole("button", { name: "Ajouter une carte", exact: true })
    .click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Nom de la carte").fill("Extension");
  await modal.getByRole("button", { name: "Ajouter la carte" }).click();
  await expect(modal).toBeHidden();
  const active = page.getByRole("combobox", { name: "Carte active" });
  const extension = await active.inputValue();
  const target = page.getByRole("combobox", { name: "Carte à simuler" });
  await target.selectOption("main");
  const before = await info.host.call("session");
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Arrêter", exact: true }),
  ).toBeVisible();
  await expect(active).toHaveValue(extension);
  await page.getByRole("button", { name: "Ouvrir la carte mesurée" }).click();
  await expect(active).toHaveValue("main");
  await page
    .getByRole("button", { name: "Mettre en pause", exact: true })
    .click();
  await active.selectOption(extension);
  await expect(
    page.getByRole("button", { name: "Ouvrir la carte mesurée" }),
  ).toBeVisible();
  await active.selectOption("main");
  await expect(page.getByTestId("laboratory-status")).toContainText("En pause");
  expect((await info.host.call("session")).project.revision).toBe(
    before.project.revision,
  );
  await page.getByRole("button", { name: "Arrêter", exact: true }).click();
});

test("the project tree opens an object or peripheral on another mounted board", async ({
  page,
}, info) => {
  await info.host.call("generate", {
    name: "Banc optique",
    template: "opticalLab",
    boardWidth: 200,
    boardHeight: 140,
    inputVoltage: 5,
    loadCurrent: 0.1,
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Ajouter une carte", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nom de la carte").fill("Commande");
  await dialog.getByRole("button", { name: "Ajouter la carte" }).click();
  await expect(dialog).toBeHidden();
  const before = await info.host.call("session");
  const optical = before.project.assembly.designs.find((d) => d.id === "main");
  const obstacle = optical.world.objects.find((o) => o.id === "obstacle");
  const receiver = optical.components.find((c) => c.id === "receiver");
  await page.getByRole("button", { name: "Montage", exact: true }).click();
  await page.getByRole("tab", { name: "Projet", exact: true }).click();
  const tree = page.getByRole("region", {
    name: "Environnement · Banc optique",
  });
  await tree
    .getByRole("button", { name: obstacle.name + " Objet", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Objet sélectionné" }),
  ).toHaveValue(obstacle.id);
  await expect(
    page.getByRole("combobox", { name: "Carte active" }),
  ).toHaveValue("main");
  await tree
    .getByRole("button", {
      name: receiver.reference + " Périphérique",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Composant du circuit" }),
  ).toHaveValue(receiver.id);
  await expect(
    page.getByRole("button", { name: "Montage", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await info.host.call("session")).toEqual(before);
});

test("opening a mounted PCB and returning restores its instance and camera without an edit", async ({
  page,
}, info) => {
  await info.host.call("generate", {
    name: "Cadrage",
    template: "robotArm",
    boardWidth: 200,
    boardHeight: 140,
    inputVoltage: 12,
    loadCurrent: 1,
  });
  await page.addInitScript(() => {
    window.__THREE_DEVTOOLS__ = new EventTarget();
    window.__THREE_DEVTOOLS__.addEventListener("observe", ({ detail }) => {
      if (detail.isScene)
        detail.onAfterRender = (_renderer, _scene, camera) => {
          window.lastSceneCamera = {
            type: camera.type,
            pose: camera.matrixWorld.toArray(),
            zoom: camera.zoom,
          };
        };
    });
  });
  await page.reload();
  const tree = page
    .locator(".assembly-tree-row")
    .getByRole("button", { name: /Entraînement.*PCB/ });
  await tree.click();
  await page.getByRole("combobox", { name: "Cadrage 3D" }).selectOption("top");
  await expect
    .poll(() => page.evaluate(() => window.lastSceneCamera?.type))
    .toBe("OrthographicCamera");
  const pose = await page.evaluate(() => window.lastSceneCamera);
  const saved = await info.host.call("session");
  await page.getByRole("button", { name: "Modifier cette carte" }).click();
  await expect(
    page.getByRole("combobox", { name: "Carte active" }),
  ).toHaveValue("drive");
  await expect(
    page.getByRole("button", { name: "PCB", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => {
    window.lastSceneCamera = null;
  });
  await page.getByRole("button", { name: "Montage", exact: true }).click();
  await expect(tree).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => page.evaluate(() => window.lastSceneCamera?.type))
    .toBe("OrthographicCamera");
  const restored = await page.evaluate(() => window.lastSceneCamera);
  for (const [index, value] of pose.pose.entries())
    expect(restored.pose[index]).toBeCloseTo(value, 4);
  expect(restored.zoom).toBe(pose.zoom);
  expect(await info.host.call("session")).toEqual(saved);
});

test("compact drawers keep the workspace reachable and restore the desktop layout", async ({
  page,
}) => {
  const library = page.locator("#toggle-library");
  const inspector = page.locator("#toggle-inspector");
  await expect(library).toHaveAttribute("aria-expanded", "true");
  await expect(inspector).toHaveAttribute("aria-expanded", "true");
  await page.setViewportSize({ width: 960, height: 720 });
  const search = page.getByRole("button", {
    name: "Rechercher actions, vues et composants",
  });
  await search.click();
  await expect(
    page.getByRole("combobox", { name: "Rechercher dans l’atelier" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 640, height: 640 });
  await library.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("tab", { name: "Bibliothèque", exact: true }),
  ).toBeFocused();
  await page.locator("footer button").click();
  const checks = page.getByRole("tab", { name: /Contrôles/ });
  await expect(checks).toBeFocused();
  await expect(library).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeFocused();
  await expect(inspector).toHaveAttribute("aria-expanded", "false");
  await library.click();
  await page.reload();
  await waitForWorkbench(page);
  await expect(library).toHaveAttribute("aria-expanded", "false");
  await expect(inspector).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".project-breadcrumb button")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(library).toHaveAttribute("aria-expanded", "true");
  await expect(inspector).toHaveAttribute("aria-expanded", "true");
});

test("keyboard navigation in firmware preserves source and saves the project file", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Code", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Code du firmware ESP32" });
  const initial = await editor.inputValue();
  await editor.fill(initial + "\n// Essai clavier\n");
  await editor.press("End");
  await editor.press("Tab");
  const expected = initial + "\n// Essai clavier\n  ";
  await expect(editor).toHaveValue(expected);
  await editor.press("Shift+Tab");
  await expect(editor).not.toBeFocused();
  await expect(editor).toHaveValue(expected);
  await editor.focus();
  await editor.press("Control+s");
  await expect
    .poll(async () => {
      try {
        return JSON.parse(
          await readFile(join(info.dataDir, "project.genelec.json"), "utf8"),
        ).firmware.source;
      } catch {
        return null;
      }
    })
    .toBe(expected);
  await editor.press("Escape");
  await expect(page.getByLabel("Port série")).toBeFocused();
});

test("example filters, keyboard shortcuts and saving protect the current document", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Code", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Code du firmware ESP32" });
  const draft = (await editor.inputValue()) + "\n// Avant un nouvel exemple";
  await editor.fill(draft);
  await editor.press("Escape");
  await expect
    .poll(async () => (await info.host.call("session")).project.firmware.source)
    .toBe(draft);
  await openExamples(page);
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("searchbox");
  await dialog.getByLabel("Nom du projet").fill("Projet conservé");
  await search.fill("zzzintrouvable");
  await expect(
    dialog.getByRole("button", { name: "Enregistrer et créer le projet" }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Créer sans enregistrer" }),
  ).toBeDisabled();
  await search.press("Enter");
  await search.press("Control+k");
  await search.press("Control+j");
  await expect(search).toBeFocused();
  await dialog.getByRole("button", { name: "Effacer les filtres" }).click();
  await expect(dialog.getByLabel("Nom du projet")).toHaveValue(
    "Projet conservé",
  );
  await search.fill("Chariot");
  await expect(dialog.getByLabel("Nom du projet")).toHaveCount(0);
  await search.press("Enter");
  await expect(dialog.getByLabel("Nom du projet")).toHaveValue(
    "Chariot Modbus",
  );
  await search.press("Enter");
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Enregistrer et créer le projet" })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(
    JSON.parse(
      await readFile(join(info.dataDir, "project.genelec.json"), "utf8"),
    ).firmware.source,
  ).toBe(draft);
  expect((await info.host.call("session")).project.name).toBe("Chariot Modbus");
});

test("the header creates a blank project and leads to the first component", async ({
  page,
}, info) => {
  const files = page.getByRole("group", { name: "Fichiers du projet" });
  for (const name of [
    "Nouveau projet",
    "Ouvrir un projet",
    "Enregistrer le projet",
  ])
    await expect(
      files.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  const original = (await info.host.call("session")).project;
  await files.getByRole("button", { name: "Nouveau projet" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await expect(
    dialog.getByRole("button", { name: "Projet vide" }),
  ).toHaveAttribute("aria-pressed", "true");
  const name = dialog.getByLabel("Nom du projet");
  await expect(name).toBeFocused();
  await page.screenshot({
    path: info.outputPath("nouveau-projet-sombre.png"),
    animations: "disabled",
  });
  await name.fill("Schéma d’essai");
  await dialog.getByText("Dimensions de la carte").click();
  const width = dialog.getByLabel("Largeur"),
    height = dialog.getByLabel("Hauteur");
  await width.fill("10");
  await dialog.getByRole("button", { name: "Créer le projet" }).click();
  await expect(width).toBeFocused();
  expect((await info.host.call("session")).project.id).toBe(original.id);
  await width.fill("85.5");
  await height.fill("60");
  await dialog.getByRole("button", { name: "Créer le projet" }).click();
  await expect(dialog).toHaveCount(0);
  const fresh = await info.host.call("session");
  expect(fresh.project.id).not.toBe(original.id);
  expect(fresh.project).toMatchObject({
    name: "Schéma d’essai",
    board: { width: 85.5, height: 60 },
    components: [],
    definitions: [],
    nets: [],
    traces: [],
    vias: [],
    schematic: {},
    thermalLinks: [],
    firmware: { source: "" },
    simulationSettings: { ambient: 19 },
  });
  expect(fresh.canUndo).toBe(false);
  expect(fresh.dirty).toBe(true);
  await expect(
    page.getByRole("button", { name: "Schéma", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const firstPart = page.getByRole("button", {
    name: "Ajouter le premier composant",
  });
  await firstPart.click();
  const search = page.getByRole("textbox", { name: "Rechercher un composant" });
  await expect(search).toBeFocused();
  await search.fill("Résistance axiale");
  const add = page.getByRole("button", {
    name: "Ajouter Résistance axiale",
    exact: true,
  });
  await expect(add).toHaveCSS("opacity", "1");
  await add.click();
  await expect(firstPart).toHaveCount(0);
  await files.getByRole("button", { name: "Enregistrer le projet" }).click();
  await expect
    .poll(async () => (await info.host.call("session")).dirty)
    .toBe(false);
  await page.reload();
  await expect(page.locator(".project-breadcrumb")).toContainText(
    "Schéma d’essai",
  );
  const reopened = (await info.host.call("session")).project;
  expect(reopened.id).toBe(fresh.project.id);
  expect(reopened.components).toHaveLength(1);
});

test("compact New, keyboard shortcuts and search reach the same creation dialog", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 640, height: 640 });
  const button = page.getByRole("button", {
    name: "Nouveau projet",
    exact: true,
  });
  await expect(button).toBeVisible();
  await page.locator(".compact-actions > summary").click();
  await page.getByRole("button", { name: "Réglages", exact: true }).click();
  await page.getByRole("button", { name: "Clair", exact: true }).click();
  await page.keyboard.press("Escape");
  const original = (await info.host.call("session")).project;
  await page.keyboard.press("Control+n");
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await expect(dialog).toBeVisible();
  await page.screenshot({
    path: info.outputPath("nouveau-projet-compact-clair.png"),
    animations: "disabled",
  });
  await dialog.getByLabel("Nom du projet").fill("Brouillon");
  await dialog.getByRole("button", { name: "Depuis un exemple" }).click();
  await expect(dialog.getByRole("searchbox")).toBeVisible();
  await dialog.getByRole("button", { name: "Projet vide" }).click();
  await expect(dialog.getByLabel("Nom du projet")).toHaveValue("Brouillon");
  await dialog.getByRole("button", { name: "Annuler", exact: true }).click();
  expect((await info.host.call("session")).project).toEqual(original);
  await page.keyboard.press("Control+k");
  await page
    .getByRole("combobox", { name: "Rechercher dans l’atelier" })
    .fill("projet vide");
  await page
    .getByRole("option")
    .filter({ hasText: "Nouveau projet" })
    .first()
    .click();
  await expect(
    dialog.getByRole("button", { name: "Projet vide" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(button).toBeDisabled();
  await page.keyboard.press("Control+n");
  await expect(dialog).toHaveCount(0);
});

test("the compact example chooser protects an edit made just before Ctrl+N", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Code", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Code du firmware ESP32" });
  const draft = (await editor.inputValue()) + "\n// Essai avant création";
  await editor.fill(draft);
  await editor.press("Control+n");
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await expect(dialog.getByRole("note")).toContainText(
    "modifications non enregistrées",
  );
  await page.setViewportSize({ width: 640, height: 480 });
  await dialog.getByRole("button", { name: "Depuis un exemple" }).click();
  const list = dialog.locator(".example-list");
  const example = list.getByRole("button", { name: /Chariot Modbus/ });
  await expect
    .poll(async () => (await list.boundingBox()).height)
    .toBeGreaterThanOrEqual(44);
  await example.click();
  await expect(dialog.getByLabel("Nom du projet")).toHaveValue(
    "Chariot Modbus",
  );
  await dialog
    .getByRole("button", { name: "Enregistrer et créer le projet" })
    .click();
  await expect(dialog).toHaveCount(0);
  expect((await info.host.call("session")).project.name).toBe("Chariot Modbus");
  expect(
    JSON.parse(
      await readFile(join(info.dataDir, "project.genelec.json"), "utf8"),
    ).firmware.source,
  ).toBe(draft);
});

test("drawing tools create, reshape and cut an actual solid in the assembly", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Montage", exact: true }).click();
  await page.getByRole("button", { name: "Dessiner", exact: true }).click();
  const tools = page.getByRole("toolbar", { name: "Outils de dessin" });
  const parts = async () =>
    (await info.host.call("session")).project.assembly?.parts ?? [];
  const solid = async () => (await parts())[0];
  const dimensions = page.getByRole("region", { name: "Dimensions du solide" });
  await expect(
    tools.getByRole("button", { name: "Découper", exact: true }),
  ).toBeDisabled();
  await tools.getByRole("button", { name: "Cube", exact: true }).click();
  await expect.poll(async () => (await parts()).length).toBe(1);
  const width = dimensions.getByRole("textbox", { name: "Largeur X" });
  await expect(width).toHaveValue("24");
  await width.fill("38");
  await width.press("Enter");
  await expect
    .poll(async () => {
      const { profile } = (await solid()).features[0];
      return profile[1].x - profile[0].x;
    })
    .toBe(38);

  const camera = page.getByRole("combobox", { name: "Cadrage 3D" });
  await camera.selectOption("top");
  await tools.getByRole("button", { name: "Pousser / tirer" }).click();
  const arrow = page.getByRole("button", { name: "Extruder en hauteur" });
  await expect(arrow).toBeVisible();
  await arrow.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await solid()).features[0].depth).toBe(24.5);
  await page.keyboard.press("Escape");

  await camera.selectOption("top");
  await camera.selectOption("selection");
  await tools.getByRole("button", { name: "Découper", exact: true }).click();
  await tools
    .getByRole("combobox", { name: "Profil de découpe" })
    .selectOption("circle");
  await expect(
    page.getByText("Glissez le contour sur la pièce pour la traverser."),
  ).toBeVisible();
  const canvas = page.getByTestId("three-viewport").locator("canvas");
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const span = Math.min(box.width, box.height) * 0.12;
  await page.screenshot({
    path: info.outputPath("dessin-decoupe.png"),
    animations: "disabled",
  });
  await page.mouse.move(x - span, y - span);
  await page.mouse.down();
  await page.mouse.move(x + span, y + span, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await solid()).features.length).toBe(2);
  const { features } = await solid();
  expect(features[1].operation).toBe("cut");
  expect(features[1].radius).toBeGreaterThan(0);
  expect(features[1].base).toBeLessThan(features[0].base);
  expect(features[1].base + features[1].depth).toBeGreaterThan(
    features[0].depth,
  );
  await expect(
    dimensions.getByRole("combobox", { name: "Opération" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect.poll(async () => (await solid()).features.length).toBe(1);

  await camera.selectOption("top");
  await tools.getByRole("button", { name: "Pavé", exact: true }).click();
  const view = await canvas.boundingBox();
  const start = {
    x: view.x + view.width * 0.3,
    y: view.y + view.height * 0.35,
  };
  await page.mouse.click(start.x, start.y);
  expect((await parts()).length).toBe(1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 70, start.y + 43, { steps: 7 });
  await page.mouse.up();
  await expect.poll(async () => (await parts()).length).toBe(2);

  await page.setViewportSize({ width: 640, height: 730 });
  await expect(
    tools.getByRole("button", { name: "Cube", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("dessin-compact.png"),
    animations: "disabled",
  });
});

test.describe("compact touch window", () => {
  test.use({ hasTouch: true, viewport: { width: 640, height: 640 } });
  test("project navigation and actions can be reached with a finger", async ({
    page,
  }) => {
    await page.locator("#toggle-library").tap();
    await page.getByRole("tab", { name: "Projet", exact: true }).tap();
    for (const selector of [
      ".workspace-switch button",
      ".pane-tabs button",
      ".project-tree .tree-item",
      ".workspace-primary-actions > button",
    ]) {
      for (const element of await page.locator(selector).all()) {
        if (!(await element.isVisible())) continue;
        const box = await element.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(640);
      }
    }
  });
});

test("PCB from a blank narrow board keeps the USB edge and updates after each connection", async ({
  page,
}, info) => {
  const read = () => info.host.call("session");
  await page
    .getByRole("button", { name: "Nouveau projet", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await dialog.getByLabel("Nom du projet").fill("Carte étroite");
  await dialog.getByText("Dimensions de la carte").click();
  await dialog.getByLabel("Largeur").fill("80");
  await dialog.getByLabel("Hauteur").fill("42");
  await dialog.getByRole("button", { name: "Créer le projet" }).click();
  await page
    .getByRole("button", { name: "Ajouter le premier composant" })
    .click();
  const search = page.getByRole("textbox", { name: "Rechercher un composant" });
  const lock = page.getByRole("checkbox", { name: "Fixer sur le PCB" });
  const add = async (label) => {
    await search.fill(label);
    await page
      .getByRole("button", { name: "Ajouter " + label, exact: true })
      .click();
    await expect(page.locator(".selected-component")).toContainText(label);
    return (await read()).project.components.at(-1);
  };
  const mcu = await add("ESP32 DevKitC");
  expect(mcu.rotation).toBe(90);
  expect(mcu.position.x).toBeCloseTo(28.4, 5);
  await expect(lock).toBeChecked();
  const resistor = await add("Résistance CMS");
  await expect(lock).not.toBeChecked();
  const pin = (part, n) =>
    page
      .getByTestId("part-" + part.id)
      .locator(".pcb-pin")
      .nth(n - 1)
      .locator("circle");
  const peek = page.getByRole("complementary", { name: "Aperçu PCB" });
  await page.getByRole("button", { name: "Connecter les broches" }).click();
  const hint = page.locator(".connection-hint");
  await expect(hint).toBeVisible();
  await expect(page.locator(".canvas-hint")).toBeHidden();
  const tools = await page.locator(".canvas-toolbox").boundingBox();
  for (const [a, b] of [
    [1, 1],
    [14, 2],
  ]) {
    await pin(mcu, a).click();
    await expect(hint).toContainText(a === 14 ? "U1 · 14 GND" : "U1 · 1 3V3");
    const box = await hint.boundingBox();
    expect(box.y + box.height).toBeLessThan(tools.y);
    await pin(resistor, b).click();
    await expect(peek).toContainText(
      b === 1 ? "1/1 réseau relié" : "2/2 réseaux reliés",
      {
        timeout: 12000,
      },
    );
    expect((await read()).project.traces).toEqual([]);
  }
  const before = await read();
  expect(before.project.nets.map((net) => net.name)).toEqual(["N1", "GND"]);
  await peek.getByRole("button", { name: "Comparer", exact: true }).click();
  await page
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const after = await read();
  expect(after.project.components[0]).toEqual(mcu);
  expect(after.project.schematic).toEqual(before.project.schematic);
  expect(after.project.traces.length).toBeGreaterThan(0);
  expect(after.airwires).toEqual([]);
  expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

test("PCB with 24 switched outputs can be routed and simulated from the workbench", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const { session } = await makeBoard(info.host, "mos", 24);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.reload();
  await waitForWorkbench(page);
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  const peek = page.getByRole("complementary", { name: "Aperçu PCB" });
  await expect(peek).toContainText("98/98 réseaux reliés", { timeout: 60000 });
  await peek.getByRole("button", { name: "Comparer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Comparaison PCB" });
  await dialog
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect(dialog).toHaveCount(0);
  const routed = await info.host.call("session");
  expect(routed.project.nets).toEqual(session.project.nets);
  expect(routed.airwires).toEqual([]);
  expect(routed.openCopper).toEqual([]);
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(page.locator('[data-testid^="part-"]')).toHaveCount(149);
  await page
    .getByRole("combobox", { name: "Mode de simulation" })
    .selectOption("interactive");
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(page.getByTestId("simulation-status")).toContainText(
    "Analyse disponible",
    { timeout: 60000 },
  );
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath("pcb-149.png") });
});

test("PCB live comparison respects locks, previews actual layers and commits one undoable edit", async ({
  page,
}, info) => {
  test.setTimeout(90000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const read = () => info.host.call("session");
  const initial = await read();
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  const peek = page.getByRole("complementary", { name: "Aperçu PCB" });
  await expect(peek).toContainText("9/9 réseaux reliés", { timeout: 12000 });
  expect(await read()).toEqual(initial);
  await page.screenshot({ path: info.outputPath("peek.png") });
  await peek.getByRole("button", { name: "Replier l’aperçu PCB" }).click();
  await expect(peek.locator(".pcb-map")).toBeHidden();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  await expect(peek.locator(".pcb-map")).toBeHidden();
  await peek.getByRole("button", { name: "Déplier l’aperçu PCB" }).click();
  await page
    .getByTestId("part-load")
    .locator(".symbol-hitbox")
    .click({ force: true });
  await expect(page.locator(".selected-component")).toContainText("R1");
  const lock = page.getByRole("checkbox", { name: "Fixer sur le PCB" });
  await lock.click();
  await expect(lock).toBeChecked();
  await expect
    .poll(async () => (await read()).placementLocks)
    .toContain("load");
  await expect(peek).toContainText("9/9 réseaux reliés", { timeout: 12000 });
  const locked = await read();
  await peek.getByRole("button", { name: "Comparer", exact: true }).click();
  const compare = page.getByRole("dialog", { name: "Comparaison PCB" });
  await expect(compare.locator(".pcb-map")).toHaveCount(2);
  await expect(compare.locator(".pcb-antenna")).toHaveCount(2);
  // An axis-aligned SVG line has an empty bounding box along one axis.
  // Check visibility on the layer and the painted geometry of every run.
  const front = compare.locator(".pcb-side").last().locator(".map-front");
  await expect(front).toBeVisible();
  expect(
    await front.locator("polyline").evaluateAll(
      (runs) =>
        runs.length > 0 &&
        runs.every((run) => {
          const style = getComputedStyle(run);
          return (
            run.getTotalLength() > 0 &&
            style.visibility === "visible" &&
            style.stroke !== "none" &&
            parseFloat(style.strokeWidth) > 0
          );
        }),
    ),
  ).toBe(true);
  await expect(
    compare.locator(".pcb-side").first().locator(".map-front polyline"),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("comparison.png") });
  await compare
    .getByRole("button", { name: "Agrandir les deux cartes" })
    .click();
  expect(
    await compare.locator(".pcb-map").first().getAttribute("viewBox"),
  ).toBe(await compare.locator(".pcb-map").last().getAttribute("viewBox"));
  await compare
    .getByRole("combobox", { name: "Couches affichées" })
    .selectOption("B.Cu");
  await expect(compare.locator(".map-front")).toHaveCount(0);
  await compare.getByRole("button", { name: "3D", exact: true }).click();
  await expect(compare.locator(".three-canvas canvas")).toHaveCount(2, {
    timeout: 15000,
  });
  await expect(compare.locator(".pcb-diagnostic")).toHaveCount(0);
  await compare.getByRole("button", { name: "Dessus" }).click();
  await page.screenshot({ path: info.outputPath("comparison-top.png") });
  await compare.getByRole("button", { name: "Dessous" }).click();
  await compare
    .getByRole("button", { name: "Recadrer les deux cartes" })
    .click();
  await page.screenshot({ path: info.outputPath("comparison-bottom.png") });
  await compare.getByRole("button", { name: "Oblique" }).click();
  await page.screenshot({ path: info.outputPath("comparison-3d.png") });
  // Check real orbit gestures in each direction. The compasses are updated
  // after rendering and expose the document axes in the camera's coordinates.
  const axes = () =>
    compare
      .locator(".view-compass")
      .evaluateAll((compasses) =>
        compasses.map((compass) =>
          Array.from(compass.querySelectorAll("line")).flatMap((line) =>
            ["x2", "y2"].map((k) => Number(line.getAttribute(k))),
          ),
        ),
      );
  const delta = (a, b) =>
    Math.max(...a.map((value, i) => Math.abs(value - b[i])));
  for (const side of [0, 1]) {
    const start = (await axes())[side];
    const box = await compare
      .locator(".three-canvas canvas")
      .nth(side)
      .boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (side ? -85 : 85), y + 18, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const directions = await axes();
        return (
          directions.every((pose) => delta(pose, start) > 0.25) &&
          delta(...directions) < 0.02
        );
      })
      .toBe(true);
  }
  await compare.getByRole("button", { name: "2D", exact: true }).click();
  await compare.getByRole("button", { name: "Ignorer" }).click();
  expect(await read()).toEqual(locked);
  await expect(peek).toContainText("Aperçu ignoré");
  await page.keyboard.press("r");
  await expect
    .poll(async () => (await read()).project.revision)
    .toBe(locked.project.revision + 1);
  await expect(peek).toContainText("9/9 réseaux reliés", { timeout: 12000 });
  const before = await read();
  await peek.getByRole("button", { name: "Comparer", exact: true }).click();
  await compare
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect(compare).toHaveCount(0);
  const applied = await read();
  expect(applied.project.revision).toBe(before.project.revision + 1);
  expect(applied.project.schematic).toEqual(before.project.schematic);
  expect(applied.project.nets).toEqual(before.project.nets);
  expect(applied.project.components.find((c) => c.id === "load")).toEqual(
    before.project.components.find((c) => c.id === "load"),
  );
  expect(applied.airwires).toEqual([]);
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(page.locator(".board-svg .pcb-antenna")).toHaveCount(1);
  await expect(page.locator(".board-svg .component-ref.pcb-print")).toHaveCount(
    Object.keys(applied.silkscreens.main).length,
  );
  await page.getByRole("button", { name: "Connexions", exact: true }).click();
  await expect(page.locator(".ratsnest-lines polyline")).toHaveCount(0);
  await page.keyboard.press("r");
  await page.getByRole("button", { name: "Conserver la carte" }).click();
  expect(await read()).toEqual(applied);
  await page.getByRole("button", { name: "Router automatiquement" }).click();
  await expect(
    compare.getByRole("button", { name: "Appliquer cette proposition" }),
  ).toBeDisabled();
  await compare.getByRole("button", { name: "Recalculer entièrement" }).click();
  await expect(compare).toContainText("remplacera");
  await page.keyboard.press("Escape");
  expect(await read()).toEqual(applied);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await read()).project.traces.length).toBe(0);
  expect((await read()).project.components).toEqual(before.project.components);
  expect(errors).toEqual([]);
});

test("PCB live preview ignores an older reply after disconnecting and rewiring a schematic pin", async ({
  page,
}, info) => {
  const read = async () => (await info.host.call("session")).project;
  const initial = await read();
  const responses = [];
  let release;
  info.onPreview = async (result) => {
    responses.push(result);
    if (responses.length === 1)
      await new Promise((resolve) => {
        release = resolve;
      });
  };
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  const peek = page.locator(".pcb-peek");
  await page.getByRole("button", { name: "Connecter les broches" }).click();
  const pin = (part, n) =>
    page
      .getByTestId("part-" + part)
      .locator(".pcb-pin")
      .nth(n - 1)
      .locator("circle");
  try {
    await expect.poll(() => responses.length, { timeout: 12000 }).toBe(1);
    await expect(peek).toHaveAttribute("aria-busy", "true");
    await pin("load", 2).click({ modifiers: ["Alt"] });
    await expect.poll(async () => (await read()).nets.length).toBe(8);
    await expect(peek).toContainText("8/8 réseaux reliés", { timeout: 12000 });
    expect(responses.at(-1).revision).toBe(initial.revision + 1);
    expect(responses.at(-1).traces.some((t) => t.netId === "drain")).toBe(
      false,
    );
  } finally {
    release?.();
  }
  await pin("mosfet", 2).click();
  await expect(peek).toContainText("8/8 réseaux reliés");
  await pin("load", 2).click();
  await expect(peek).toContainText("9/9 réseaux reliés", { timeout: 12000 });
  const edited = await read();
  expect(edited.revision).toBe(initial.revision + 2);
  expect(responses.at(-1).revision).toBe(edited.revision);
  expect(edited.components).toEqual(initial.components);
  expect(edited.traces).toEqual(initial.traces);
  await peek.getByRole("button", { name: "Comparer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Comparaison PCB" });
  await expect(
    dialog.locator(".pcb-map").last().locator("polyline"),
  ).toHaveCount(responses.at(-1).traces.length);
  await dialog.getByRole("button", { name: "Ignorer" }).click();
  await page.keyboard.press("Control+z");
  await expect(peek).toContainText("8/8 réseaux reliés", { timeout: 12000 });
  expect((await read()).traces).toEqual(initial.traces);
});

test("PCB and schematic pan and zoom keep the cursor anchored and do not edit the project", async ({
  page,
}, info) => {
  const initial = await info.host.call("session");
  for (const name of ["PCB", "Schéma"]) {
    await page.getByRole("button", { name, exact: true }).click();
    const svg = page.locator(".board-svg");
    const original = await svg.getAttribute("viewBox");
    const box = await svg.boundingBox();
    const x = Math.floor(box.x + box.width * 0.42),
      y = Math.floor(box.y + box.height * 0.48);
    const position = () =>
      svg.evaluate(
        (svg, [x, y]) => {
          const pt = new DOMPoint(x, y).matrixTransform(
            svg.getScreenCTM().inverse(),
          );
          return [pt.x, pt.y];
        },
        [x, y],
      );
    const before = await position();
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -120);
    await expect(svg).not.toHaveAttribute("viewBox", original);
    const after = await position();
    expect(after[0]).toBeCloseTo(before[0], 3);
    expect(after[1]).toBeCloseTo(before[1], 3);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(x + 55, y + 25, { steps: 4 });
    await page.mouse.up({ button: "middle" });
    expect((await position())[0]).toBeLessThan(before[0] - 1);
    await page
      .getByRole("button", { name: "Ajuster la carte", exact: true })
      .click();
    await expect(svg).toHaveAttribute("viewBox", original);
  }
  expect(await info.host.call("session")).toEqual(initial);
});

test("PCB comparison stays usable in 2D when the graphics context cannot be created", async ({
  page,
}, info) => {
  const initial = await info.host.call("session");
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  await page
    .locator(".pcb-peek")
    .getByRole("button", { name: "Comparer", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Comparaison PCB" });
  await expect(dialog.locator(".pcb-map")).toHaveCount(2);
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (name, ...args) {
      return name.includes("webgl") ? null : original.call(this, name, ...args);
    };
  });
  await dialog.getByRole("button", { name: "3D", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("2D");
  await dialog.getByRole("button", { name: "2D", exact: true }).click();
  await expect(dialog.locator(".pcb-map")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Ignorer" }).click();
  expect(await info.host.call("session")).toEqual(initial);
});

test("PCB preview adapts to compact light and dark workspaces", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  const peek = page.locator(".pcb-peek");
  await expect(peek).toContainText("9/9 réseaux reliés", { timeout: 12000 });
  for (const [width, height, theme] of [
    [1280, 800, "dark"],
    [900, 480, "dark"],
    [640, 640, "light"],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
      document.querySelector(".application-frame").dataset.theme = theme;
    }, theme);
    await page.screenshot({ path: info.outputPath("peek-" + width + ".png") });
    await peek
      .getByRole("button", { name: "Comparer le PCB en plein écran" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Comparaison PCB" });
    await expect(dialog.locator(".pcb-map")).toHaveCount(2);
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2);
    await expect(
      dialog.getByRole("button", { name: "Appliquer cette proposition" }),
    ).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({
      path: info.outputPath("comparison-" + width + ".png"),
    });
    await page.keyboard.press("Escape");
  }
});
