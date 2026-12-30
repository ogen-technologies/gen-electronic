import type { StudyResult } from "../../../../../packages/contracts";
import { memo } from "react";
import { useWorkbench } from "../../core/store";
import { download } from "../../core/download";
import { engineering, decimal } from "../../ui/format";
import { Icon } from "../../ui/Icon";
import { metrics, studyCsv } from "./model";
import { proposeStudyPoint } from "./state";

function Chart({ result }: { result: StudyResult }) {
  const valid = result.points.filter((p) => p.measured !== null);
  if (!valid.length) return null;
  const metric = result.request.metric;
  const nominal =
    metric === "final"
      ? result.nominal.finalValue
      : result.nominal[metric as "mean" | "rms" | "minimum" | "maximum"];
  const numbers = [...valid.map((p) => p.measured!), nominal];
  const minimum = Math.min(...numbers),
    maximum = Math.max(...numbers);
  const span = Math.max(
    maximum - minimum,
    Math.max(Math.abs(maximum), Math.abs(minimum)) * 0.1,
    1e-12,
  );
  const low = minimum - span * 0.12,
    high = maximum + span * 0.12;
  const y = (n: number) => 150 - ((n - low) / (high - low)) * 126;
  const plan = result.request.plan;
  const x = (i: number) => {
    if (plan.type === "sweep") {
      const n = result.points[i]?.values[0]?.value ?? plan.from;
      return (
        64 +
        540 *
          (plan.scale === "log"
            ? (Math.log(n) - Math.log(plan.from)) /
              (Math.log(plan.to) - Math.log(plan.from))
            : (n - plan.from) / (plan.to - plan.from))
      );
    }
    return 64 + (i / Math.max(1, result.points.length - 1)) * 540;
  };
  let open = false;
  const path = result.points
    .map((p, i) => {
      if (p.measured === null) {
        open = false;
        return "";
      }
      const move = !open;
      open = true;
      return `${move ? "M" : "L"}${x(i)},${y(p.measured)}`;
    })
    .join(" ");
  return (
    <svg
      className="study-chart"
      viewBox="0 0 640 185"
      role="img"
      aria-label={
        plan.type === "sweep"
          ? "Résultats du balayage de valeur"
          : "Mesures des variantes de tolérance"
      }
    >
      {[0, 0.5, 1].map((t) => (
        <g key={t}>
          <line
            x1="64"
            x2="604"
            y1={y(low + (high - low) * t)}
            y2={y(low + (high - low) * t)}
            className="study-grid"
          />
          <text x="56" y={y(low + (high - low) * t) + 4} textAnchor="end">
            {engineering(low + (high - low) * t, result.unit, 3)}
          </text>
        </g>
      ))}
      <line
        x1="64"
        x2="604"
        y1={y(nominal)}
        y2={y(nominal)}
        className="study-nominal"
      />
      {[result.request.minimum, result.request.maximum].map((n, i) =>
        n !== null && n >= low && n <= high ? (
          <line
            key={i}
            x1="64"
            x2="604"
            y1={y(n)}
            y2={y(n)}
            className="study-limit"
          />
        ) : null,
      )}
      {plan.type === "sweep" && <path d={path} className="study-trace" />}
      {result.points.map((p, i) =>
        p.measured !== null ? (
          <circle
            key={p.index}
            cx={x(i)}
            cy={y(p.measured)}
            r="3"
            className={p.accepted === false ? "outside" : "inside"}
          >
            <title>
              Variante {i + 1} : {engineering(p.measured, result.unit)}
            </title>
          </circle>
        ) : (
          <path
            key={p.index}
            d={`M${x(i) - 3} 147l6 6m-6 0 6-6`}
            className="study-failed"
          >
            <title>Variante {i + 1} : calcul en échec</title>
          </path>
        ),
      )}
      <text x="64" y="175">
        {plan.type === "sweep"
          ? engineering(plan.from, result.points[0]?.values[0]?.unit ?? "")
          : "Variante 1"}
      </text>
      <text x="604" y="175" textAnchor="end">
        {plan.type === "sweep"
          ? engineering(plan.to, result.points[0]?.values[0]?.unit ?? "")
          : `Variante ${result.points.length}`}
      </text>
    </svg>
  );
}
export const StudyResults = memo(function StudyResults({
  result,
}: {
  result: StudyResult | null;
}) {
  const p = useWorkbench((s) => s.session!.project),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending);
  if (!result)
    return (
      <div className="study-empty">
        <Icon name="wave" size={28} />
        <h3>Comparer avant de choisir</h3>
        <p>
          Balayez une valeur ou faites varier plusieurs composants selon leurs
          tolérances. Vous verrez les mesures et les variantes hors de
          l’intervalle choisi.
        </p>
        <small>
          Choisissez les paramètres, la sonde et la fenêtre temporelle, puis
          calculez les variantes.
        </small>
      </div>
    );
  const stale = result.revision !== p.revision || result.projectId !== p.id;
  const d = result.distribution;
  const metric = result.request.metric;
  const nominal =
    metric === "final"
      ? result.nominal.finalValue
      : result.nominal[metric as "mean" | "rms" | "minimum" | "maximum"];
  return (
    <div className="study-results">
      <div className="study-result-heading">
        <div>
          <h3>
            {result.request.plan.type === "sweep"
              ? "Balayage de valeur"
              : "Dispersion des tolérances"}
          </h3>
          <p>
            {result.projectName} · révision {result.revision} ·{" "}
            {metrics[metric as keyof typeof metrics]} · {result.points.length}{" "}
            variantes
          </p>
        </div>
        <div className="study-exports">
          <button
            type="button"
            className="small-button"
            onClick={() =>
              download("study.csv", studyCsv(result), "text/csv;charset=utf-8")
            }
          >
            CSV
          </button>
          <button
            type="button"
            className="small-button"
            onClick={() =>
              download(
                "study.json",
                JSON.stringify(result, null, 2),
                "application/json",
              )
            }
          >
            JSON
          </button>
        </div>
      </div>
      {stale && (
        <p className="study-error">
          Le projet a changé. Ce rapport reste consultable ; relancez l’étude
          avant de proposer une variante.
        </p>
      )}
      <p className="study-summary" role="status">
        Circuit nominal : <strong>{engineering(nominal, result.unit)}</strong>.{" "}
        {d ? (
          <>
            Étendue :{" "}
            <strong>
              {engineering(d.minimum, result.unit)} à{" "}
              {engineering(d.maximum, result.unit)}
            </strong>
            . Écart type : {engineering(d.standardDeviation, result.unit)}.{" "}
            {result.request.minimum !== null || result.request.maximum !== null
              ? `${d.accepted}/${result.points.length} variantes dans l’intervalle. `
              : ""}
            {d.failed ? `${d.failed} calcul(s) en échec.` : ""}
          </>
        ) : (
          "Aucune variante n’a pu être calculée."
        )}
      </p>
      <Chart result={result} />
      {d && result.request.plan.type === "tolerance" && (
        <p className="study-hint">
          P05–P95 de cet échantillon : {engineering(d.p05, result.unit)} à{" "}
          {engineering(d.p95, result.unit)} · médiane{" "}
          {engineering(d.median, result.unit)} · graine{" "}
          {result.request.plan.seed}. Les échecs comptent comme hors intervalle.
        </p>
      )}
      <div className="study-table-wrap">
        <table className="study-table">
          <caption>
            Mesures des variantes et aperçu des valeurs proposées
          </caption>
          <thead>
            <tr>
              <th scope="col">Variante</th>
              <th scope="col">Valeurs utilisées</th>
              <th scope="col">Mesure</th>
              <th scope="col">État</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {result.points.map((point) => {
              const identical = point.values.every(
                (v) =>
                  p.components.find((c) => c.id === v.componentId)?.values[
                    v.key
                  ] === v.value,
              );
              return (
                <tr
                  key={point.index}
                  data-testid={`study-point-${point.index}`}
                >
                  <td>{point.index + 1}</td>
                  <td>
                    {point.values.map((v) => (
                      <span
                        key={`${v.componentId}:${v.key}`}
                        title={`${v.reference}.${v.key} = ${v.value} ${v.unit}`}
                      >
                        {v.reference} · {v.key} = {engineering(v.value, v.unit)}
                      </span>
                    ))}
                  </td>
                  <td>
                    {point.measured !== null
                      ? engineering(point.measured, result.unit, 4)
                      : "—"}
                  </td>
                  <td
                    className={
                      point.error || point.accepted === false
                        ? "study-outside"
                        : ""
                    }
                  >
                    {point.error ? (
                      <details>
                        <summary>Calcul en échec</summary>
                        {point.error}
                      </details>
                    ) : point.accepted === true ? (
                      "Dans l’intervalle"
                    ) : point.accepted === false ? (
                      "Hors intervalle"
                    ) : (
                      "Calcul réussi"
                    )}
                    {point.events > 0 && (
                      <small>{point.events} événement(s)</small>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="small-button"
                      aria-label={`Prévisualiser la variante ${point.index + 1}`}
                      disabled={
                        stale || !!busy || pending || !!point.error || identical
                      }
                      onClick={() =>
                        void proposeStudyPoint(result, point.index)
                      }
                    >
                      {identical ? "Valeurs actuelles" : "Prévisualiser"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details className="study-notes">
        <summary>Conditions et limites du rapport</summary>
        <p>
          Fenêtre {decimal(result.request.windowStart, 5)}–
          {decimal(result.request.settings.duration, 5)} s · ambiante{" "}
          {result.request.settings.ambient} °C · scénario{" "}
          {result.request.settings.fault} · pas maximal{" "}
          {result.request.settings.maxTimeStep === null
            ? "automatique"
            : engineering(result.request.settings.maxTimeStep, "s")}{" "}
          · {result.steps.toLocaleString("fr-FR")} pas calculés.
        </p>
        {result.warnings.map((w, i) => (
          <p key={i}>{w}</p>
        ))}
      </details>
    </div>
  );
});
