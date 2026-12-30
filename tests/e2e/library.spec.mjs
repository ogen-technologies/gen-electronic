import { test, expect } from "@playwright/test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join, resolve, extname, sep } from "node:path";
import { tmpdir } from "node:os";
import { Host } from "../helpers/host.mjs";

const bundle = resolve(process.env.GEN_E2E_BUNDLE ?? "dist");
test.beforeEach(async ({ page }, info) => {
  info.directory = await mkdtemp(join(tmpdir(), "gen-electronic-library-e2e-"));
  const host = new Host(info.directory);
  info.host = host;
  await page.exposeFunction("nativeRpc", (_name, args) =>
    host.call(args.method, args.params),
  );
  await page.addInitScript(() => {
    window.__TAURI__ = {
      core: { invoke: (name, args) => window.nativeRpc(name, args) },
    };
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://gen-electronic.test") return route.abort();
    const file = resolve(
      bundle,
      url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname.slice(1)),
    );
    if (!file.startsWith(bundle + sep)) return route.abort();
    const mime = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".svg": "image/svg+xml",
    };
    try {
      await route.fulfill({
        body: await readFile(file),
        contentType: mime[extname(file)] ?? "application/octet-stream",
      });
    } catch {
      await route.fulfill({ status: 404, body: "Missing asset" });
    }
  });
  await page.goto("https://gen-electronic.test");
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".three-canvas canvas")).toBeVisible();
});
test.afterEach(async ({}, info) => {
  try {
    await info.host?.close();
  } finally {
    if (info.directory)
      await rm(info.directory, { recursive: true, force: true });
  }
});

test("library searches component units and inserts a battery with its rating", async ({
  page,
}, info) => {
  await expect(page.locator(".catalog-row")).toHaveCount(100);
  await page
    .getByRole("button", { name: /Afficher 100 autres références/ })
    .click();
  await expect(page.locator(".catalog-row")).toHaveCount(200);
  const search = page.getByRole("textbox", {
    name: "Rechercher un composant",
  });
  await search.fill("10 kΩ 0805");
  await expect(
    page.getByRole("button", {
      name: "Ajouter Résistance 10 kΩ · 0805 · 0.125 W",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Catégorie de composants" })
    .selectOption({ label: "Piles primaires" });
  await search.fill("cr2032");
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await page
    .getByRole("button", {
      name: "Ajouter Pile CR2032 lithium · 3 V",
      exact: true,
    })
    .click();
  await expect(page.locator(".selected-component")).toContainText("CR2032");
  await expect(
    page.getByRole("textbox", {
      name: "Capacité nominale (1 Ah = 3600 C)",
      exact: true,
    }),
  ).toHaveValue("810");
  await expect(page.getByRole("textbox", { name: /Rechargeable/ })).toHaveCount(
    0,
  );
  await expect(page.locator(".viewport-failure")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("battery-library.png") });
  expect(
    (await info.host.call("session")).diagnostics.filter(
      (d) => d.severity === "error",
    ),
  ).toEqual([]);
  expect(
    (await info.host.call("session")).project.components.find(
      (c) => c.definitionId === "battery-cr2032",
    ).reference,
  ).toMatch(/^BT/);
});
test("switch contact state is undoable and its controls fit a narrow window", async ({
  page,
}, info) => {
  const host = info.host,
    search = page.getByRole("textbox", { name: "Rechercher un composant" });
  await page
    .getByRole("combobox", { name: "Catégorie de composants" })
    .selectOption("Tous");
  await search.fill("switch-toggle-dpdt-center-off");
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await page.locator(".catalog-row .add-part").click();
  const position = page.getByRole("combobox", {
    name: "Position (0 NF / 1 NO / 2 ouvert)",
    exact: true,
  });
  await expect(position).toHaveValue("0");
  await expect(page.locator(".viewport-failure")).toHaveCount(0);
  await position.selectOption("2");
  await expect
    .poll(
      async () =>
        (await host.call("session")).project.components.at(-1).values.position,
    )
    .toBe(2);
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(position).toHaveValue("0");
  await page.screenshot({ path: info.outputPath("switch-library.png") });
  await page.setViewportSize({ width: 900, height: 800 });
  const inspectorToggle = page.locator("#toggle-inspector");
  if ((await inspectorToggle.getAttribute("aria-expanded")) === "false")
    await inspectorToggle.click();
  await expect(position).toBeVisible();
  await expect(
    page.getByRole("textbox", {
      name: "Résistance du contact ouvert",
      exact: true,
    }),
  ).toHaveValue("1e+12");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("switch-library-narrow.png"),
  });
  const project = (await host.call("session")).project;
  const sw = project.components.find(
    (c) => c.definitionId === "switch-toggle-dpdt-center-off",
  );
  expect(sw.reference).toMatch(/^SW/);
});
test("a simulated battery discharge reaches the inspector", async ({
  page,
}, info) => {
  const host = info.host;
  const boot = await host.call("bootstrap");
  const generated = await host.call("generate", {
    name: "CR2032 en décharge",
    template: "resistorLab",
    inputVoltage: 3,
    loadCurrent: 0.01,
    boardWidth: 120,
    boardHeight: 90,
  });
  const circuit = structuredClone(generated.project);
  const definition = boot.catalog.find((d) => d.id === "battery-cr2032");
  const supply = circuit.components.find((c) => c.id === "source");
  supply.definitionId = definition.id;
  supply.reference = "BT1";
  supply.values = Object.fromEntries(
    definition.parameters.map((p) => [p.key, p.initial]),
  );
  supply.values.stateOfCharge = 0.5;
  circuit.definitions = [
    ...circuit.definitions.filter((d) => d.id !== "supply-dc"),
    definition,
  ];
  await host.call("import", circuit);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.reload();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByTestId("part-source").click();
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(
    page.getByText("Charge restante", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".reading-grid")).toContainText("%");
  await page.screenshot({ path: info.outputPath("battery-discharge.png") });
});
