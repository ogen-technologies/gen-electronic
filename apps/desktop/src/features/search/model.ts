import type {
  ComponentDefinition,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
import { engineering } from "../../ui/format.ts";
export type SearchKind = "action" | "view" | "project" | "catalog";
export interface SearchItem {
  id: string;
  kind: SearchKind;
  label: string;
  detail: string;
  icon: string;
  keywords: string;
  shortcut?: string;
  disabled?: string;
  search?: string;
}
export const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[-_]/g, " ")
    .replace(/[ωΩ]/g, "ohm")
    .replace(/[µμ]/g, "u")
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(/(\d)\s+(?=[kmunp]?(?:ohm|f|h|v|a|w)\b)/g, "$1");
export function circuitEntries(
  project: ProjectSnapshot,
  catalog: ComponentDefinition[],
): SearchItem[] {
  const definitions = new Map(project.definitions.map((d) => [d.id, d]));
  return [
    ...project.components.map((c) => {
      const d = definitions.get(c.definitionId);
      const values =
        d?.parameters
          .map((p) => engineering(c.values[p.key] ?? p.initial, p.unit))
          .join(" ") ?? "";
      return {
        id: c.id,
        kind: "project" as const,
        label: `${c.reference} · ${d?.name ?? c.definitionId}`,
        detail: `${d?.packageName ?? ""} · ${values}`,
        icon: "chip",
        keywords: `${c.reference} ${c.id} ${c.definitionId} ${d?.name} ${d?.category} ${d?.packageName} ${values}`,
      };
    }),
    ...catalog.map((d) => ({
      id: d.id,
      kind: "catalog" as const,
      label: d.name,
      detail: `${d.category} · ${d.packageName}`,
      icon: "plus",
      keywords: `${d.id} ${d.name} ${d.category} ${d.kind} ${d.packageName} ${d.description.slice(0, 240)}`,
    })),
  ].map((item) => ({
    ...item,
    search: normalize(`${item.label} ${item.keywords}`),
  }));
}
function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (i < a.length || j < b.length ? 1 : 0) <= 1;
}
export function searchItems(
  items: SearchItem[],
  query: string,
  filter: SearchKind | "all" = "all",
): SearchItem[] {
  const prefix = query.trim()[0];
  const inferred =
    prefix === ">"
      ? "action"
      : prefix === "@"
        ? "project"
        : prefix === "+"
          ? "catalog"
          : filter;
  const q = normalize(query.trim().replace(/^[>@+]\s*/, ""));
  const words = q.split(/[\s/]+/).filter(Boolean);
  const priority = { action: 0, view: 1, project: 2, catalog: 3 };
  return items
    .filter(
      (item) =>
        inferred === "all" ||
        item.kind === inferred ||
        (inferred === "action" && item.kind === "view"),
    )
    .map((item, order) => {
      const label = normalize(item.label),
        text = item.search ?? normalize(`${item.label} ${item.keywords}`);
      if (!words.length)
        return {
          item,
          order,
          score: 10 - priority[item.kind] - (item.disabled ? 0.5 : 0),
        };
      let score = 0;
      for (const word of words) {
        if (label === word) score += 1000;
        else if (label.startsWith(word)) score += 220;
        else if (label.includes(word)) score += 120;
        else if (text.includes(word)) score += 45;
        else if (
          word.length >= 4 &&
          word.length <= 24 &&
          text
            .split(/[^a-z0-9.]+/)
            .some((candidate) => oneEdit(word, candidate))
        )
          score += 8;
        else return { item, order, score: -1 };
      }
      if (label === q) score += 2000;
      if (item.kind === "project" && label.split(" · ")[0] === q) score += 1600;
      return {
        item,
        order,
        score:
          score - priority[item.kind] + (item.kind === "project" ? 100 : 0),
      };
    })
    .filter((r) => r.score >= 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (words.length
          ? a.item.label.localeCompare(b.item.label, "fr")
          : a.order - b.order),
    )
    .slice(0, 60)
    .map((r) => r.item);
}
export function recentSearches(): string[] {
  try {
    const raw = JSON.parse(
      localStorage.getItem("gen-electronic.search.v1") ?? "[]",
    );
    return Array.isArray(raw)
      ? raw.filter((s) => typeof s === "string" && s.length <= 160).slice(0, 6)
      : [];
  } catch {
    return [];
  }
}
export function rememberSearch(query: string) {
  const text = query.trim();
  if (!text) return;
  try {
    localStorage.setItem(
      "gen-electronic.search.v1",
      JSON.stringify(
        [text, ...recentSearches().filter((q) => q !== text)].slice(0, 6),
      ),
    );
  } catch {
    /* A read-only profile keeps search usable. */
  }
}
