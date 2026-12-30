import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { developmentRuntime } from "./electron-runtime.mjs";
import { run } from "./pinned-download.mjs";
import { root } from "./toolchain.mjs";

const smoke = process.argv.includes("--smoke-test");
const npm = (script) =>
  run(process.execPath, [process.env.npm_execpath, "run", script]);

try {
  if (!["linux", "win32"].includes(process.platform) || process.arch !== "x64")
    throw Error(
      "Le bureau cible Ubuntu et Windows x64. Utilisez npm run dev pour le navigateur.",
    );
  if (!existsSync(join(root, "node_modules/electron/package.json")))
    throw Error("Dépendances absentes. Exécutez npm run setup puis npm start.");
  if (process.platform === "linux" && !process.argv.includes("--light")) {
    npm("build:engines");
  } else if (!process.env.GEN_NATIVE_DIR) {
    console.log(
      "Démarrage avec les moteurs déjà disponibles. Voir docs/demarrage.md pour les outils optionnels.",
    );
  }
  npm("build");
  npm("build:core");
  const runtime = createRequire(import.meta.url)("electron");
  const development = await developmentRuntime(runtime);
  let profile;
  try {
    if (smoke && !process.env.GEN_DATA_DIR)
      profile = await mkdtemp(join(tmpdir(), "gen-electronic-smoke-"));
    const child = spawn(
      development.executablePath,
      [join(root, "apps/electron"), ...(smoke ? ["--smoke-test"] : [])],
      {
        cwd: root,
        stdio: "inherit",
        env: profile ? { ...process.env, GEN_DATA_DIR: profile } : process.env,
      },
    );
    process.once("SIGINT", () => child.kill("SIGINT"));
    process.once("SIGTERM", () => child.kill("SIGTERM"));
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 1;
  } finally {
    await development.dispose();
    if (profile) await rm(profile, { recursive: true, force: true });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
