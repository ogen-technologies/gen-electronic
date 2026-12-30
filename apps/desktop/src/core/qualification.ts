import type {
  EvidenceStatus,
  ModelEvidence,
} from "../../../../packages/contracts";

export const domains = {
  electrical: "Électrique",
  thermal: "Thermique",
  mechanical: "Mécanique",
  footprint: "Empreinte",
};

export function evidenceLabel(status?: EvidenceStatus) {
  if (status?.outsideRange) return "Estimé · hors qualification";
  if (status?.level === "measured") return "Mesuré";
  if (status?.level === "datasheet") return "Documenté";
  return "Estimé";
}

export function evidenceDetails(e: ModelEvidence) {
  const n = (v: number) =>
    v.toLocaleString("fr-FR", { maximumSignificantDigits: 6 });
  const error =
    e.maximumError == null
      ? ""
      : ` · écart maximal ${n(e.maximumError)} ${e.unit}`;
  return `${e.reference} · ${e.conditions} · ${n(e.range.minimum)} à ${n(e.range.maximum)} ${e.unit}${error}`;
}
