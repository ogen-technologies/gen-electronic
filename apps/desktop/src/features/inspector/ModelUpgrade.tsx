import { useEffect, useState } from "react";
import { boardKey, call } from "../../core/api";
import { useWorkbench } from "../../core/store";
import type { ProjectSnapshot } from "../../../../../packages/contracts";
type Difference = {
  id: string;
  name: string;
  references: string[];
  before: string;
  after: string;
  parameters: string[];
  pads: number;
  blocked: string | null;
};
export function ModelUpgrade({
  project,
  disabled,
}: {
  project: ProjectSnapshot;
  disabled: boolean;
}) {
  const [report, setReport] = useState<Difference[] | null>(null),
    [chosen, setChosen] = useState<string[]>([]),
    [thermal, setThermal] = useState(false),
    [error, setError] = useState("");
  const boardId = boardKey(project);
  useEffect(() => {
    let live = true;
    setReport(null);
    setError("");
    void call<Difference[]>("previewModelUpgrade", { boardId })
      .then((v) => {
        if (live) {
          setReport(v);
          setChosen(v.filter((d) => !d.blocked).map((d) => d.id));
          setThermal(!project.board.thermalStack);
        }
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [boardId, project.id, project.revision, project.board.thermalStack]);
  if (!error && (!report || (!report.length && project.board.thermalStack)))
    return null;
  return (
    <details className="model-upgrade">
      <summary>Mise à jour des modèles</summary>
      {error && <p role="alert">{error}</p>}
      {report?.map((d) => (
        <div key={d.id}>
          <label>
            <input
              type="checkbox"
              checked={chosen.includes(d.id)}
              disabled={disabled || !!d.blocked}
              onChange={(e) =>
                setChosen(
                  e.target.checked
                    ? [...chosen, d.id]
                    : chosen.filter((id) => id !== d.id),
                )
              }
            />
            {d.name} · {d.references.join(", ")}
          </label>
          <small>
            {d.before} → {d.after}
          </small>
          <small>
            {d.pads} pastille(s) modifiée(s)
            {d.parameters.length > 0 && " · " + d.parameters.join(", ")}
          </small>
          {d.blocked && <p>{d.blocked}</p>}
        </div>
      ))}
      {!project.board.thermalStack && (
        <label>
          <input
            type="checkbox"
            checked={thermal}
            disabled={disabled}
            onChange={(e) => setThermal(e.target.checked)}
          />
          Activer le modèle thermique à deux faces
        </label>
      )}
      <button
        disabled={disabled || !report || (!chosen.length && !thermal)}
        onClick={() =>
          void useWorkbench
            .getState()
            .command([
              { type: "upgradeModels", definitionIds: chosen, thermal },
            ])
        }
      >
        Appliquer à cette carte
      </button>
    </details>
  );
}
