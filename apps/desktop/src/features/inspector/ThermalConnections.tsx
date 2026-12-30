import { useEffect, useState } from "react";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
export function ThermalConnections({
  componentId,
  disabled = false,
}: {
  componentId: string;
  disabled?: boolean;
}) {
  const project = useWorkbench((s) => s.session!.project),
    pending = useWorkbench((s) => s.pending);
  const [target, setTarget] = useState(""),
    [resistance, setResistance] = useState("10");
  useEffect(() => {
    setTarget("");
  }, [componentId]);
  const links = project.thermalLinks.filter(
    (l) => l.from === componentId || l.to === componentId,
  );
  const candidates = project.components.filter(
    (c) =>
      c.id !== componentId &&
      project.definitions.find((d) => d.id === c.definitionId)?.thermal &&
      !links.some((l) => l.from === c.id || l.to === c.id),
  );
  const r = Number(resistance);
  return (
    <div className="thermal-connections">
      <h4>Échanges entre composants</h4>
      {links.map((link) => {
        const other = project.components.find(
          (c) => c.id === (link.from === componentId ? link.to : link.from),
        );
        return (
          <div className="property-row" key={link.id}>
            <span>
              {other?.reference} · {link.resistance} K/W
            </span>
            <button
              disabled={disabled || pending}
              aria-label={`Supprimer l’échange thermique avec ${other?.reference}`}
              onClick={() =>
                void useWorkbench
                  .getState()
                  .command([{ type: "deleteThermalLink", id: link.id }])
              }
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        );
      })}
      <select
        disabled={disabled || pending}
        aria-label="Composant lié thermiquement"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">Choisir un composant…</option>
        {candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {c.reference} ·{" "}
            {project.definitions.find((d) => d.id === c.definitionId)?.name}
          </option>
        ))}
      </select>
      <div className="thermal-link-input">
        <label>
          Résistance d’échange
          <input
            disabled={disabled || pending}
            aria-label="Résistance d’échange thermique"
            type="number"
            min="0.01"
            max="1000000"
            step="0.1"
            value={resistance}
            onChange={(e) => setResistance(e.target.value)}
          />
        </label>
        <small>K/W</small>
        <button
          className="small-button"
          disabled={
            disabled ||
            !target ||
            !candidates.some((c) => c.id === target) ||
            !Number.isFinite(r) ||
            r < 0.01 ||
            r > 1e6 ||
            pending
          }
          onClick={async () => {
            await useWorkbench.getState().command([
              {
                type: "addThermalLink",
                from: componentId,
                to: target,
                resistance: r,
              },
            ]);
            setTarget("");
          }}
        >
          <Icon name="plus" size={13} />
          Lier
        </button>
      </div>
      <p>
        Renseignez une résistance d’échange mesurée ou estimée. La proximité
        géométrique ne définit pas à elle seule ce transfert thermique.
      </p>
    </div>
  );
}
