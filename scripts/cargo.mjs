import { spawnSync } from "node:child_process";
import { root, rustTools } from "./toolchain.mjs";
const { cargo, env } = rustTools();
const r = spawnSync(cargo, process.argv.slice(2), {
  cwd: root,
  stdio: "inherit",
  env,
});
if (r.error)
  console.error(
    "Cargo inaccessible. Vérifiez Rust stable avec npm run doctor.",
    r.error.message,
  );
process.exit(r.status ?? 1);
