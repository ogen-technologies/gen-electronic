import type { WorldObject } from "../../../../../packages/contracts";
import { download } from "../../core/download";
import { printableStl } from "./solids";

export function SolidTools({
  object,
  objects,
  locked,
  onGroup,
  onDuplicate,
  extruding,
  toggleExtrusion,
}: {
  object: WorldObject;
  objects: WorldObject[];
  locked: boolean;
  onGroup: (group: string | null) => void;
  onDuplicate: () => void;
  extruding: boolean;
  toggleExtrusion: () => void;
}) {
  return (
    <>
      <button
        className="secondary"
        aria-pressed={extruding}
        disabled={locked}
        onClick={toggleExtrusion}
      >
        Pousser / tirer
      </button>
      <label className="world-field">
        Groupe d’impression
        <input
          key={object.id + ":" + object.group}
          list="solid-groups"
          defaultValue={object.group ?? ""}
          maxLength={48}
          placeholder="Nom du groupe"
          disabled={locked}
          onBlur={(e) => {
            const group = e.target.value.trim() || null;
            if (group !== object.group) onGroup(group);
          }}
        />
        <datalist id="solid-groups">
          {Array.from(
            new Set(objects.flatMap((o) => (o.group ? [o.group] : []))),
          ).map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>
      <button
        className="secondary"
        disabled={locked}
        onClick={() => {
          const members = objects.filter(
            (o) =>
              o.id === object.id || (object.group && o.group === object.group),
          );
          download("modele.stl", printableStl(members), "model/stl");
        }}
      >
        {object.group ? "Exporter le groupe STL" : "Exporter la forme STL"}
      </button>
      <button className="secondary" disabled={locked} onClick={onDuplicate}>
        Dupliquer la forme
      </button>
    </>
  );
}
