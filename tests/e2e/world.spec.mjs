import { openExamples } from "../helpers/new-project.mjs";
import { test, expect } from "@playwright/test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { resolve, join, extname, sep } from "node:path";
import { tmpdir } from "node:os";
import { Host } from "../helpers/host.mjs";
const bundle = resolve(process.env.GEN_E2E_BUNDLE ?? "dist");
test("physical scene edits opaque blocks, stimulates the circuit live and renders displays", async ({
  page,
}, info) => {
  const directory = await mkdtemp(join(tmpdir(), "gen-world-e2e-")),
    host = new Host(directory);
  let sessionId;
  try {
    await host.call("bootstrap");
    await host.call("generate", {
      name: "Barrière optique",
      template: "opticalLab",
      inputVoltage: 5,
      loadCurrent: 0.1,
      boardWidth: 200,
      boardHeight: 140,
    });
    await page.exposeFunction("nativeRpc", async (_name, args) => {
      const r = await host.call(args.method, args.params);
      if (args.method === "simulationStart") sessionId = r.sessionId;
      return r;
    });
    await page.addInitScript(() => {
      window.__TAURI__ = {
        core: { invoke: (name, args) => window.nativeRpc(name, args) },
      };
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://gen-electronic.test") return route.abort();
      const path = resolve(
        bundle,
        url.pathname === "/"
          ? "index.html"
          : decodeURIComponent(url.pathname.slice(1)),
      );
      if (!path.startsWith(bundle + sep)) return route.abort();
      try {
        await route.fulfill({
          body: await readFile(path),
          contentType:
            {
              ".html": "text/html",
              ".js": "text/javascript",
              ".css": "text/css",
              ".svg": "image/svg+xml",
            }[extname(path)] ?? "application/octet-stream",
        });
      } catch {
        await route.fulfill({ status: 404, body: "Missing asset" });
      }
    });
    await page.goto("https://gen-electronic.test");
    await page.getByRole("button", { name: "Montage", exact: true }).click();
    await page
      .getByRole("button", { name: "Environnement", exact: true })
      .click();
    await expect(
      page.getByTestId("three-viewport").locator("canvas"),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Afficheurs" }).click();
    await expect(
      page.locator(".bottom-panel .world-screens canvas"),
    ).toHaveCount(1);
    const panel = page.getByRole("complementary", {
      name: "Propriétés de la scène",
    });
    await panel
      .getByRole("combobox", { name: "Objet sélectionné" })
      .selectOption("obstacle");
    const z = panel.getByRole("textbox", { name: "Position Z", exact: true });
    await expect(z).toHaveValue("1");
    await page.getByRole("button", { name: "Simuler", exact: true }).click();
    await expect
      .poll(async () =>
        sessionId
          ? (await host.call("simulationRead", { sessionId })).sample.nodes
              .barrier
          : 99,
      )
      .toBeLessThan(0.01);
    await z.fill("0");
    await z.press("Tab");
    await expect
      .poll(
        async () =>
          (await host.call("simulationRead", { sessionId })).sample.nodes
            .barrier,
      )
      .toBeGreaterThan(3.2);
    await expect(z).toHaveValue("0");
    // Keep virtual time stable while taking responsive screenshots. Otherwise
    // a short experiment can finish and be closed by a later project edit.
    await page
      .getByRole("button", { name: "Mettre en pause", exact: true })
      .click();
    const revision = (await host.call("session")).project.revision;
    await page
      .getByRole("button", { name: "Enregistrer la recette", exact: true })
      .click();
    await expect
      .poll(async () => (await host.call("session")).project.revision)
      .toBeGreaterThan(revision);
    await expect(z).toHaveValue("0");
    await expect(
      panel.getByRole("textbox", { name: "Dimension X" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Ajouter un objet" }),
    ).toBeDisabled();
    await page.screenshot({ path: info.outputPath("scene-1600.png") });
    for (const width of [1280, 640]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: info.outputPath(`scene-${width}.png`) });
      if (width > 640)
        await expect(page.locator(".world-toolbar")).toBeVisible();
      if (width === 640) {
        await page
          .getByRole("button", { name: "Ouvrir les propriétés", exact: true })
          .click();
        await expect(panel).toBeVisible();
        await page.screenshot({
          path: info.outputPath("scene-640-properties.png"),
        });
        await page
          .getByRole("button", { name: "Replier les propriétés", exact: true })
          .click();
      }
    }
    await host.call("simulationControl", {
      sessionId,
      control: { type: "stop" },
    });
    await page.setViewportSize({ width: 1600, height: 1000 });
    await expect(page.locator("#toggle-inspector")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(
      page.getByRole("button", { name: "Ajouter un objet" }),
    ).toBeEnabled();
    await page
      .getByRole("combobox", { name: "Type d’objet physique" })
      .selectOption("tank");
    await page.getByRole("button", { name: "Ajouter un objet" }).click();
    await expect
      .poll(
        async () => (await host.call("session")).project.world.objects.length,
      )
      .toBe(3);
    await expect(
      page.getByRole("textbox", { name: "Capacité utile" }),
    ).toHaveValue("40");
    await expect(page.locator(".world-render-error")).toHaveCount(0);
    const count = (await host.call("session")).project.components.length;
    await page.getByRole("button", { name: "Carte", exact: true }).click();
    await page.getByRole("button", { name: "PCB", exact: true }).click();
    await page.getByTestId("part-receiver").click();
    await page.getByRole("button", { name: "Montage", exact: true }).click();
    await page.keyboard.press("Delete");
    await page.getByRole("button", { name: "Carte", exact: true }).click();
    await page.getByRole("button", { name: "PCB", exact: true }).click();
    await expect(page.getByTestId("part-receiver")).toBeVisible();
    expect((await host.call("session")).project.components.length).toBe(count);
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await openExamples(page);
    await page.getByRole("button", { name: /Recharge solaire/ }).click();
    await page
      .getByRole("button", { name: "Créer sans enregistrer", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Scène physique" }),
    ).toBeVisible();
    expect(
      (await host.call("session")).project.simulationSettings.duration,
    ).toBe(3600);
    const opticalSession = sessionId;
    await page.getByRole("button", { name: "Simuler", exact: true }).click();
    await expect.poll(() => sessionId).not.toBe(opticalSession);
    await expect
      .poll(
        async () =>
          (await host.call("simulationRead", { sessionId })).sample.readings
            .battery?.stateOfCharge ?? 0,
      )
      .toBeGreaterThan(0.3);
    const sun = panel.getByRole("textbox", {
      name: "Ensoleillement",
      exact: true,
    });
    await sun.fill("0");
    await sun.press("Tab");
    await expect
      .poll(async () =>
        Math.abs(
          (await host.call("simulationRead", { sessionId })).sample.readings
            .charger.current,
        ),
      )
      .toBeLessThan(1e-8);
    await page.screenshot({ path: info.outputPath("solar-charging.png") });
  } finally {
    await host.close();
    await rm(directory, { recursive: true, force: true });
  }
});
