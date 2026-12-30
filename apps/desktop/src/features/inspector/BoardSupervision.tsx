import { useWatchlist } from "../inspector/watchlist";
import { useMemo } from "react";
import { useWorkbench } from "../../core/store";
import { SelectionPicker } from "./SelectionPicker";
import { SelectionMeasurements } from "./SelectionMeasurements";

export function BoardSupervision() {
  const p = useWorkbench((s) => s.session!.project);
  const selection = useWorkbench((s) => s.selection);
  const choices = useMemo(() => {
    const names = new Map(p.definitions.map((d) => [d.id, d.name]));
    return p.components.map((c) => ({
      id: c.id,
      label: c.reference + " · " + names.get(c.definitionId),
    }));
  }, [p.components, p.definitions]);
  const watch = useWatchlist(
    "board/" + (p.assembly?.active ?? "main"),
    choices,
  );
  const monitored = useMemo(() => {
    const ids = new Set(watch.saved);
    return p.components.filter((c) => ids.has(c.id));
  }, [p.components, watch.saved]);
  return (
    <>
      <button
        className="secondary-button pin-selection"
        disabled={!selection.some((id) => !watch.saved.includes(id))}
        onClick={() => watch.add(selection)}
      >
        Épingler la sélection
      </button>
      <SelectionPicker
        label="Composants suivis"
        options={choices}
        selection={watch.saved}
        toggle={watch.toggle}
        clear={watch.clear}
      />
      {monitored.length > 0 && <SelectionMeasurements components={monitored} />}
    </>
  );
}
