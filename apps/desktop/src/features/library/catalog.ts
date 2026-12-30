import type { ComponentDefinition } from "../../core/api";

export function normalizeCatalogText(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[ωΩ]/g, "ohm")
    .replace(/[µμ]/g, "u")
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(/(\d)\s+(?=[kmunp]?(?:ohm|f|h|v|a|w)\b)/g, "$1");
}

export function indexCatalog(catalog: ComponentDefinition[]) {
  return catalog.map((part) => ({
    part,
    text: normalizeCatalogText(
      `${part.id} ${part.name} ${part.category} ${part.description} ${part.packageName} ${part.pins.map((p) => p.name).join(" ")} ${part.kind.startsWith("switch") ? "interrupteur commutateur switch" : part.kind === "battery" ? "pile batterie accumulateur battery" : ""}`,
    ),
  }));
}

export function filterCatalog(
  index: ReturnType<typeof indexCatalog>,
  query: string,
  category: string,
) {
  const words = normalizeCatalogText(query).trim().split(/\s+/).filter(Boolean);
  return index
    .filter(
      ({ part, text }) =>
        (category === "Tous" || part.category === category) &&
        words.every((word) => text.includes(word)),
    )
    .map(({ part }) => part);
}
