import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright";
import { measureRobotOrbit } from "../helpers/viewport.mjs";
import { developmentRuntime } from "../../scripts/electron-runtime.mjs";
import { createRequire } from "node:module";

const executable = process.argv[2];
if (!executable)
  throw Error("Indiquez le chemin de l’exécutable du paquet ou --development.");
const directory = resolve(
  process.env.GEN_VIEWPORT_EVIDENCE ??
    ".tooling/release-validation/evidence/desktop-viewport",
);
const profile = await mkdtemp(join(tmpdir(), "gen-electronic-viewport-"));
let desktop;
let page;
let development;
try {
  if (executable === "--development")
    development = await developmentRuntime(
      createRequire(import.meta.url)("electron"),
    );
  desktop = await electron.launch({
    executablePath: development?.executablePath ?? resolve(executable),
    chromiumSandbox: true,
    args: [
      ...(process.env.GEN_VIEWPORT_GPU === "hardware" ? ["--enable-gpu"] : []),
      ...(development ? [resolve("apps/electron")] : []),
    ],
    env: { ...process.env, GEN_DATA_DIR: profile },
    timeout: 60_000,
  });
  page = await desktop.firstWindow();
  page.setDefaultTimeout(45_000);
  const result = await measureRobotOrbit(page, {
    directory,
    runtime: "electron",
    revision: () =>
      page.evaluate(async () => {
        const session = await window.__GEN_ELECTRONIC_NATIVE__.request(
          "session",
          {},
          Number.MAX_SAFE_INTEGER,
        );
        return session.project.revision;
      }),
  });
  console.log(JSON.stringify(result));
} catch (error) {
  if (page && !page.isClosed()) {
    console.error(await page.locator(".viewport-failure").allTextContents());
    console.error(
      await desktop.evaluate(({ app }) => app.getGPUFeatureStatus()),
    );
  }
  throw error;
} finally {
  try {
    await desktop?.close();
  } finally {
    await development?.dispose();
    await rm(profile, { recursive: true, force: true });
  }
}
