import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
const vite = "node_modules/vite/bin/vite.js";
if (!existsSync(vite)) {
  console.error(
    "Dépendances absentes. Exécutez npm run setup puis npm run dev.",
  );
  process.exit(1);
}
const build = spawnSync(
  process.execPath,
  ["scripts/cargo.mjs", "build", "--locked", "-p", "gen-host"],
  { stdio: "inherit" },
);
if (build.status !== 0) process.exit(build.status ?? 1);
const contracts = spawnSync(process.execPath, ["scripts/contracts.mjs"], {
  stdio: "inherit",
});
if (contracts.status !== 0) process.exit(contracts.status ?? 1);
const child = spawn(
  process.execPath,
  [
    vite,
    "--config",
    "apps/desktop/vite.config.ts",
    ...(process.argv.includes("--open") ? ["--open"] : []),
  ],
  { stdio: "inherit" },
);
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => process.exit(code ?? 0));
