import type {
  ProjectSnapshot,
  StudyRequest,
  StudyResult,
  Probe,
  ParameterSpec,
} from "../../../../../packages/contracts";

export interface StudyDraft {
  mode: "sweep" | "tolerance";
  componentId: string;
  key: string;
  from: string;
  to: string;
  scale: "linear" | "log";
  tolerances: Array<{ componentId: string; key: string; percent: string }>;
  points: string;
  seed: string;
  probe: Probe;
  metric: string;
  duration: string;
  windowStart: string;
  maxTimeStep: string;
  minimum: string;
  maximum: string;
}
export const quantities = {
  current: "Courant",
  voltage: "Tension",
  power: "Dissipation",
  temperature: "Température",
  angularVelocity: "Rotation",
};
export const metrics = {
  final: "Valeur finale",
  mean: "Moyenne temporelle",
  rms: "Valeur efficace RMS",
  maximum: "Maximum",
  minimum: "Minimum",
};
export function parameters(p: ProjectSnapshot, id: string): ParameterSpec[] {
  const component = p.components.find((c) => c.id === id);
  return (
    p.definitions
      .find((d) => d.id === component?.definitionId)
      ?.parameters.filter(
        (s) => !["polarity", "closed"].includes(s.key) && s.max > s.min,
      ) ?? []
  );
}
export function defaultRange(nominal: number, spec: ParameterSpec | undefined) {
  const delta =
    Math.abs(nominal) * 0.2 ||
    Math.min(1, ((spec?.max ?? 2) - (spec?.min ?? 0)) * 0.1);
  return {
    from: String(Math.max(spec?.min ?? 0, nominal - delta)),
    to: String(Math.min(spec?.max ?? 2, nominal + delta)),
  };
}
export function initialDraft(
  p: ProjectSnapshot,
  selected: string | null,
): StudyDraft {
  const source =
    p.components.find((c) => c.id === selected && parameters(p, c.id).length) ??
    p.components.find((c) => c.id === "load" && parameters(p, c.id).length) ??
    p.components.find((c) => parameters(p, c.id).length);
  const specs = parameters(p, source?.id ?? "");
  const spec =
    specs.find((s) =>
      ["resistance", "capacitance", "voltage", "ctr"].includes(s.key),
    ) ?? specs[0];
  const nominal = source?.values[spec?.key ?? ""] ?? spec?.initial ?? 1;
  const id = source?.id ?? "";
  const measurable = (id: string) => {
    const c = p.components.find((c) => c.id === id);
    const d = p.definitions.find((d) => d.id === c?.definitionId);
    return (
      d &&
      d.electricalModel !== "geometry" &&
      !["mcu", "connector"].includes(d.kind)
    );
  };
  const measured = measurable(id)
    ? id
    : (p.components.find((c) => measurable(c.id))?.id ?? "");
  return {
    mode: "sweep",
    componentId: id,
    key: spec?.key ?? "",
    ...defaultRange(nominal, spec),
    scale: "linear",
    tolerances: spec ? [{ componentId: id, key: spec.key, percent: "5" }] : [],
    points: "12",
    seed: "42",
    probe: { type: "component", componentId: measured, quantity: "current" },
    metric: "final",
    duration: String(p.simulationSettings.duration),
    windowStart: "0",
    maxTimeStep: p.simulationSettings.maxTimeStep?.toString() ?? "",
    minimum: "",
    maximum: "",
  };
}
export function numeric(value: string, label: string): number {
  const n = Number(value.trim().replace(",", "."));
  if (!value.trim() || !Number.isFinite(n))
    throw Error(
      `${label} : saisissez un nombre fini, par exemple 0,01 ou 1e-6.`,
    );
  return n;
}
export function studyRequest(
  p: ProjectSnapshot,
  draft: StudyDraft,
): StudyRequest {
  const points = numeric(draft.points, "Nombre de variantes");
  if (!Number.isInteger(points) || points < 2 || points > 64)
    throw Error("Choisissez un nombre entier de 2 à 64 variantes.");
  const seed = draft.mode === "tolerance" ? numeric(draft.seed, "Graine") : 0;
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295)
    throw Error("La graine doit être un entier de 0 à 4294967295.");
  return {
    expectedRevision: p.revision,
    points,
    plan:
      draft.mode === "sweep"
        ? {
            type: "sweep",
            componentId: draft.componentId,
            key: draft.key,
            from: numeric(draft.from, "Début du balayage"),
            to: numeric(draft.to, "Fin du balayage"),
            scale: draft.scale,
          }
        : {
            type: "tolerance",
            seed,
            parameters: draft.tolerances.map((v) => ({
              ...v,
              percent: numeric(v.percent, "Tolérance"),
            })),
          },
    probe: draft.probe,
    metric: draft.metric,
    windowStart: numeric(draft.windowStart, "Début de mesure"),
    minimum: draft.minimum.trim()
      ? numeric(draft.minimum, "Seuil minimum")
      : null,
    maximum: draft.maximum.trim()
      ? numeric(draft.maximum, "Seuil maximum")
      : null,
    settings: {
      ...p.simulationSettings,
      mode: "interactive",
      duration: numeric(draft.duration, "Durée par variante"),
      maxTimeStep: draft.maxTimeStep.trim()
        ? numeric(draft.maxTimeStep, "Pas maximal")
        : null,
    },
  };
}
function csv(value: string | number | null): string {
  if (typeof value === "number") return String(value);
  let text = value ?? "";
  if (/^[=+@-]/.test(text.trimStart())) text = "'" + text;
  return `"${text.replaceAll('"', '""')}"`;
}
export function studyCsv(result: StudyResult): string {
  const varied = result.points[0]?.values ?? [];
  const header = [
    "variant",
    ...varied.map((v) => `${v.reference}.${v.key} (${v.unit})`),
    `measurement (${result.unit})`,
    "minimum",
    "maximum",
    "mean",
    "rms",
    "final",
    "accepted",
    "events",
    "error",
  ];
  const rows = result.points.map((p) =>
    [
      p.index + 1,
      ...p.values.map((v) => v.value),
      p.measured,
      p.statistics?.minimum ?? null,
      p.statistics?.maximum ?? null,
      p.statistics?.mean ?? null,
      p.statistics?.rms ?? null,
      p.statistics?.finalValue ?? null,
      p.accepted == null ? "" : p.accepted ? "yes" : "no",
      p.events,
      p.error,
    ]
      .map(csv)
      .join(","),
  );
  return "\uFEFF" + [header.map(csv).join(","), ...rows].join("\r\n") + "\r\n";
}
