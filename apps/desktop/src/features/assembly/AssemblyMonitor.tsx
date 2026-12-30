import { useWorkbench } from "../../core/store";
import { useWatchlist } from "../inspector/watchlist";
import { useMemo } from "react";
import type { ProjectSnapshot } from "../../../../../packages/contracts";
import { decimal, engineering } from "../../ui/format";
import { SelectionPicker } from "../inspector/SelectionPicker";
import { ComponentMeasurementTable } from "../inspector/SelectionMeasurements";
import { assembly, design } from "./model";
import { useAssemblyUi } from "./state";
import { machineSample, useMachineTest } from "./test-state";

export function AssemblyMonitor({ project }: { project: ProjectSnapshot }) {
  const assemblySelection = useAssemblyUi((s) => s.selection),
    boardSelection = useWorkbench((s) => s.selection);
  const editingBoard = useWorkbench((s) => s.workspace === "board");
  const selection = useMemo(
    () =>
      editingBoard
        ? assembly(project)
            .mounts.filter((m) => m.designId === assembly(project).active)
            .flatMap((m) => boardSelection.map((id) => m.id + "/" + id))
        : assemblySelection,
    [editingBoard, project, boardSelection, assemblySelection],
  );
  const options = useMemo(() => {
    const a = assembly(project);
    return [
      ...a.parts.map((v) => ({
        id: v.id,
        label: v.name,
        kind: v.joint?.kind ?? "body",
      })),
      ...a.wires.map((v) => ({ id: v.id, label: v.name, kind: "wire" })),
      ...a.mounts.flatMap((m) => [
        { id: m.id, label: m.name, kind: "board" },
        ...design(project, a, m.designId).components.map((c) => ({
          id: m.id + "/" + c.id,
          label: m.name + " · " + c.reference,
          kind: "component",
        })),
      ]),
    ];
  }, [project]);
  const watch = useWatchlist("assembly", options);
  const measured = useMemo(() => {
    const ids = new Set(watch.saved);
    return options.filter((o) => ids.has(o.id) && o.kind !== "board");
  }, [options, watch.saved]);
  const sample = useMachineTest((s) =>
    measured.length ? machineSample(s) : null,
  );
  const components = measured.filter((o) => o.kind === "component");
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
        label="Éléments suivis"
        options={options}
        selection={watch.saved}
        toggle={watch.toggle}
        clear={watch.clear}
      />
      {!!measured.length && (
        <section
          className="selection-measures"
          aria-label="Supervision du montage"
        >
          <div className="section-heading">
            <h3>Supervision</h3>
            <small>
              {sample ? engineering(sample.time, "s") : "Sans mesure"}
            </small>
          </div>
          {components.length > 0 && (
            <ComponentMeasurementTable
              rows={components.map((o) => ({
                id: o.id,
                label: o.label,
                ...sample?.electrical[o.id],
                temperature: sample?.temperatures[o.id],
              }))}
            />
          )}
          <dl>
            {measured
              .filter((o) => o.kind !== "component")
              .map((o) => {
                const joint = sample?.positions[o.id],
                  wire = sample?.wires[o.id],
                  pose = sample?.poses[o.id]?.position;
                let value = "—";
                if (o.kind === "wire" && wire)
                  value = engineering(wire.current, "A");
                else if (joint != null)
                  value = decimal(joint) + (o.kind === "slider" ? " mm" : "°");
                else if (pose)
                  value =
                    [pose.x, pose.y, pose.z]
                      .map((v) => decimal(v))
                      .join(" / ") + " mm";
                return (
                  <div key={o.id}>
                    <dt>{o.label}</dt>
                    <dd>{value}</dd>
                  </div>
                );
              })}
          </dl>
        </section>
      )}
    </>
  );
}
