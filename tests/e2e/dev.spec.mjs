import { test, expect } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

test("the development server opens the real workbench on loopback with an isolated profile", async ({
  page,
  request,
}) => {
  const directory = await mkdtemp(join(tmpdir(), "gen-electronic-dev-"));
  const previous = process.env.GEN_DATA_DIR;
  process.env.GEN_DATA_DIR = directory;
  let server;
  try {
    server = await createServer({
      configFile: "apps/desktop/vite.config.ts",
      server: { port: 0 },
      logLevel: "error",
    });
    await server.listen();
    const { address, port } = server.httpServer.address();
    expect(address).toBe("127.0.0.1");
    const origin = `http://${address}:${port}`;
    const refused = await request.post(origin + "/__gen/rpc", {
      data: { id: 1, method: "bootstrap", params: {} },
    });
    expect(refused.status()).toBe(403);
    await page.goto(origin);
    await expect(
      page.getByRole("button", { name: "Simuler", exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: "Schéma", exact: true }).click();
    await expect(
      page.getByText("Aperçu PCB", { exact: true }).first(),
    ).toBeVisible();
  } finally {
    if (previous === undefined) delete process.env.GEN_DATA_DIR;
    else process.env.GEN_DATA_DIR = previous;
    await server?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
