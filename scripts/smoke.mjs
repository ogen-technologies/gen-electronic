import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import transport from "../apps/electron/core-client.cjs";
import { host } from "./toolchain.mjs";

// Exercise the real protocol without touching a project or opening a window.
const profile = await mkdtemp(join(tmpdir(), "gen-electronic-setup-"));
const core = new transport.CoreClient(host, profile);
const timeout = setTimeout(() => void core.close(), 15000);
try {
  const boot = await core.request({ id: 1, method: "bootstrap", params: {} });
  if (!boot.session?.project || !boot.catalog?.length)
    throw Error(
      "Le moteur n’a pas chargé le projet de départ et le catalogue.",
    );
  console.log(
    `Atelier prêt · ${boot.catalog.length} composants. Lancez npm run dev puis ouvrez http://127.0.0.1:4371/`,
  );
} finally {
  clearTimeout(timeout);
  await core.close();
  await rm(profile, { recursive: true, force: true });
}
