import { useMemo, type FormEvent, type ReactNode } from "react";
import type { Probe } from "../../../../../packages/contracts";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { engineering } from "../../ui/format";
import {
  initialDraft,
  defaultRange,
  quantities,
  metrics,
  type StudyDraft,
} from "./model";
import { executeStudy, useStudy } from "./state";
import { StudyResults } from "./StudyResults";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="study-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function StudyPanel() {
  const p = useWorkbench((s) => s.session!.project),
    selected = useWorkbench((s) => s.selected),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending);
  const stored = useStudy((s) => s.draft),
    result = useStudy((s) => s.result),
    error = useStudy((s) => s.error);
  const draft = useMemo(
    () => stored ?? initialDraft(p, selected),
    [stored, p, selected],
  );
  const index = useMemo(() => {
    const definitions = new Map(p.definitions.map((d) => [d.id, d]));
    const components = new Map(p.components.map((c) => [c.id, c]));
    const specs = new Map(
      p.components.map((c) => [
        c.id,
        definitions
          .get(c.definitionId)
          ?.parameters.filter(
            (s) => !["polarity", "closed"].includes(s.key) && s.max > s.min,
          ) ?? [],
      ]),
    );
    const available = p.components.filter((c) => specs.get(c.id)?.length);
    const measured = p.components.filter((c) => {
      const d = definitions.get(c.definitionId);
      return (
        d &&
        d.electricalModel !== "geometry" &&
        !["mcu", "connector"].includes(d.kind)
      );
    });
    return { definitions, components, specs, available, measured };
  }, [p]);
  const update = (patch: Partial<StudyDraft>) =>
    useStudy.setState({ draft: { ...draft, ...patch }, error: null });
  const source = index.components.get(draft.componentId);
  const specs = index.specs.get(source?.id ?? "") ?? [];
  const spec = specs.find((s) => s.key === draft.key);
  const available = index.available;
  const measuredParts = index.measured;
  const measuring = draft.probe;
  const chosen =
    measuring.type === "component"
      ? index.components.get(measuring.componentId)
      : null;
  const chosenDefinition = index.definitions.get(chosen?.definitionId ?? "");
  const choose = (componentId: string, key?: string) => {
    const c = index.components.get(componentId),
      specs = index.specs.get(componentId) ?? [];
    const s = specs.find((s) => s.key === key) ?? specs[0];
    const base = c?.values[s?.key ?? ""] ?? s?.initial ?? 1;
    update({ componentId, key: s?.key ?? "", ...defaultRange(base, s) });
  };
  const changeProbe = (kind: string) => {
    const ground =
      p.nets.find((n) => ["GND", "0"].includes(n.name)) ?? p.nets[0];
    const probe: Probe =
      kind === "voltage"
        ? {
            type: "voltage",
            positive: p.nets.find((n) => n.id !== ground?.id)?.id ?? "",
            negative: ground?.id ?? "",
          }
        : {
            type: "component",
            componentId:
              measuredParts.find((c) => c.id === selected)?.id ??
              measuredParts[0]?.id ??
              "",
            quantity: "current",
          };
    update({ probe });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void executeStudy(p, draft);
  };
  const input = (
    key:
      | "from"
      | "to"
      | "points"
      | "seed"
      | "duration"
      | "windowStart"
      | "maxTimeStep"
      | "minimum"
      | "maximum",
    label: string,
    optional = false,
  ) => (
    <Field label={label}>
      <input
        aria-label={label}
        value={draft[key]}
        inputMode="decimal"
        required={!optional}
        maxLength={40}
        placeholder={optional ? "Automatique / sans limite" : undefined}
        onChange={(e) => update({ [key]: e.target.value })}
      />
    </Field>
  );
  return (
    <div className="study-workspace">
      <form className="study-config" onSubmit={submit}>
        <fieldset disabled={!!busy || pending}>
          <legend>Comparer les composants</legend>
          <Field label="Type d’étude">
            <select
              aria-label="Type d’étude"
              value={draft.mode}
              onChange={(e) =>
                update({ mode: e.target.value as StudyDraft["mode"] })
              }
            >
              <option value="sweep">Balayage de valeur</option>
              <option value="tolerance">Tolérances Monte-Carlo</option>
            </select>
          </Field>
          <Field label="Composant à faire varier">
            <select
              aria-label="Composant à faire varier"
              value={source?.id ?? ""}
              required
              onChange={(e) => choose(e.target.value)}
            >
              <option value="" disabled>
                Choisir un composant
              </option>
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.reference} · {index.definitions.get(c.definitionId)?.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Paramètre à faire varier">
            <select
              aria-label="Paramètre à faire varier"
              value={spec?.key ?? ""}
              required
              onChange={(e) => choose(draft.componentId, e.target.value)}
            >
              <option value="" disabled>
                Choisir un paramètre
              </option>
              {specs.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                  {s.unit ? ` · ${s.unit}` : ""}
                </option>
              ))}
            </select>
          </Field>
          {spec && (
            <p className="study-hint">
              Actuel :{" "}
              {engineering(source?.values[spec.key] ?? spec.initial, spec.unit)}{" "}
              · plage {engineering(spec.min, spec.unit)} à{" "}
              {engineering(spec.max, spec.unit)}.
            </p>
          )}
          {draft.mode === "sweep" ? (
            <>
              <div className="study-columns">
                {input("from", "Début du balayage")}
                {input("to", "Fin du balayage")}
              </div>
              <Field label="Échelle">
                <select
                  aria-label="Échelle"
                  value={draft.scale}
                  onChange={(e) =>
                    update({ scale: e.target.value as StudyDraft["scale"] })
                  }
                >
                  <option value="linear">Linéaire</option>
                  <option value="log">Logarithmique</option>
                </select>
              </Field>
            </>
          ) : (
            <>
              <ul className="tolerance-list">
                {draft.tolerances.map((t, i) => (
                  <li key={`${t.componentId}:${t.key}`}>
                    <label>
                      <span>
                        {index.components.get(t.componentId)?.reference ??
                          t.componentId}{" "}
                        ·{" "}
                        {(index.specs.get(t.componentId) ?? []).find(
                          (s) => s.key === t.key,
                        )?.label ?? t.key}
                        <small>± %</small>
                      </span>
                      <input
                        aria-label={`Tolérance ${i + 1}`}
                        value={t.percent}
                        required
                        inputMode="decimal"
                        maxLength={20}
                        onChange={(e) =>
                          update({
                            tolerances: draft.tolerances.map((t, j) =>
                              j === i ? { ...t, percent: e.target.value } : t,
                            ),
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Retirer la tolérance ${i + 1}`}
                      onClick={() =>
                        update({
                          tolerances: draft.tolerances.filter(
                            (_, j) => j !== i,
                          ),
                        })
                      }
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="small-button"
                disabled={
                  !spec ||
                  draft.tolerances.length >= 12 ||
                  draft.tolerances.some(
                    (t) =>
                      t.componentId === draft.componentId &&
                      t.key === draft.key,
                  )
                }
                onClick={() =>
                  update({
                    tolerances: [
                      ...draft.tolerances,
                      {
                        componentId: draft.componentId,
                        key: draft.key,
                        percent: "5",
                      },
                    ],
                  })
                }
              >
                <Icon name="plus" size={13} />
                Ajouter ce paramètre
              </button>
              <p className="study-hint">
                Variations uniformes indépendantes autour des valeurs actuelles.
              </p>
              {input("seed", "Graine reproductible")}
            </>
          )}
          {input("points", "Nombre de variantes")}
        </fieldset>
        <fieldset disabled={!!busy || pending}>
          <legend>Mesurer le résultat</legend>
          <Field label="Sonde de l’étude">
            <select
              aria-label="Sonde de l’étude"
              value={measuring.type}
              onChange={(e) => changeProbe(e.target.value)}
            >
              <option value="component">Composant</option>
              <option value="voltage">Tension entre deux réseaux</option>
            </select>
          </Field>
          {measuring.type === "component" ? (
            <>
              <Field label="Composant mesuré">
                <select
                  aria-label="Composant mesuré"
                  value={chosen?.id ?? ""}
                  required
                  onChange={(e) =>
                    update({
                      probe: {
                        type: "component",
                        componentId: e.target.value,
                        quantity: "current",
                      },
                    })
                  }
                >
                  <option value="" disabled>
                    Choisir une mesure
                  </option>
                  {measuredParts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.reference} ·{" "}
                      {index.definitions.get(c.definitionId)?.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Grandeur de l’étude">
                <select
                  aria-label="Grandeur de l’étude"
                  value={measuring.quantity}
                  onChange={(e) =>
                    update({
                      probe: { ...measuring, quantity: e.target.value },
                    })
                  }
                >
                  {Object.entries(quantities).map(([value, label]) => (
                    <option
                      key={value}
                      value={value}
                      disabled={
                        (value === "temperature" &&
                          !chosenDefinition?.thermal) ||
                        (value === "angularVelocity" &&
                          chosenDefinition?.kind !== "motor")
                      }
                    >
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          ) : (
            <div className="study-columns">
              {(["positive", "negative"] as const).map((key) => (
                <Field
                  key={key}
                  label={
                    key === "positive"
                      ? "Réseau positif"
                      : "Réseau de référence"
                  }
                >
                  <select
                    required
                    aria-label={
                      key === "positive"
                        ? "Réseau positif"
                        : "Réseau de référence"
                    }
                    value={measuring[key]}
                    onChange={(e) =>
                      update({ probe: { ...measuring, [key]: e.target.value } })
                    }
                  >
                    {p.nets.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
          )}
          <Field label="Indicateur">
            <select
              aria-label="Indicateur"
              value={draft.metric}
              onChange={(e) => update({ metric: e.target.value })}
            >
              {Object.entries(metrics).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <div className="study-columns">
            {input("minimum", "Seuil minimum", true)}
            {input("maximum", "Seuil maximum", true)}
          </div>
          <p className="study-hint">
            Seuils facultatifs dans l’unité de la sonde : A, V, W, °C ou rad/s.
          </p>
        </fieldset>
        <fieldset disabled={!!busy || pending}>
          <legend>Conditions de l’expérience</legend>
          <div className="study-columns">
            {input("duration", "Durée par variante · s")}
            {input("windowStart", "Début de mesure · s")}
          </div>
          {input("maxTimeStep", "Pas maximal par variante · s", true)}
          <p className="study-hint">
            Ambiante et scénario du projet. Le moteur interactif est utilisé
            pour chaque variante ; le document reste inchangé.
          </p>
        </fieldset>
        {error && (
          <p className="study-error" role="alert">
            {error}
          </p>
        )}
        <div className="study-run">
          <button
            type="submit"
            className="primary-button"
            disabled={!!busy || pending || !spec}
          >
            <Icon name="play" size={13} />
            {busy?.label === "Étude des variantes"
              ? "Calcul des variantes…"
              : "Calculer les variantes"}
          </button>
          {busy?.label === "Étude des variantes" && (
            <button
              type="button"
              className="small-button"
              onClick={() => void useWorkbench.getState().cancel()}
            >
              Annuler le calcul
            </button>
          )}
        </div>
      </form>
      <StudyResults result={result} />
    </div>
  );
}
