import { context } from "./shared.mjs";
import { passives } from "./passives.mjs";
import { batteries } from "./batteries.mjs";
import { switches } from "./switches.mjs";
import { semiconductors } from "./semiconductors.mjs";
import { connectors } from "./connectors.mjs";
import { modules } from "./modules.mjs";
import { mechatronics } from "./mechatronics.mjs";

export function enrichCatalog(catalog) {
  const ctx = context(catalog);
  for (const extend of [
    passives,
    batteries,
    switches,
    semiconductors,
    connectors,
    modules,
    mechatronics,
  ])
    extend(ctx);
  return catalog;
}
