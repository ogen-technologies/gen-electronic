import { useMachineTest } from "./test-state";
import { change } from "./commands";
import { useState } from "react";
import type {
  AssemblyPart,
  BoardMount,
} from "../../../../../packages/contracts";
import { usePresentedProject, useWorkbench } from "../../core/store";
import { NumberField } from "../../ui/NumberField";
import { labFrozen, useLaboratory } from "../simulation/state";
import {
  assembly,
  assemblyTree,
  freePlacementX,
  design,
  placeNewDesign,
  uid,
} from "./model";
import { enterBoard, useAssemblyUi } from "./state";
import { DrawPart } from "./DrawPart";
import { WireEditor } from "./WireEditor";
import "./assembly.css";
export function AssemblyPanel() {
  const p = usePresentedProject(),
    a = assembly(p),
    ui = useAssemblyUi();

  const pending = useWorkbench((s) => !!s.busy || s.pending);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const machineBusy = useMachineTest((s) => s.job !== null);
  const locked = pending || frozen || machineBusy;
  const properties = ui.section === "assembly" || ui.section === "environment";
  const selected =
    a.mounts.find((m) => m.id === ui.selected) ??
    a.parts.find((m) => m.id === ui.selected);
  const wire = a.wires.find((w) => w.id === ui.selected);
  const subtree = new Set(
    selected
      ? [selected.id, ...assemblyTree(a, selected.id).map((v) => v.item.id)]
      : [],
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const edit = (fn: (v: BoardMount | AssemblyPart) => void) =>
    change((data) => {
      const v = [...data.mounts, ...data.parts].find(
        (m) => m.id === ui.selected,
      );
      if (v) fn(v);
    });
  const remove = () =>
    change((data) => {
      if (!ui.selected) return;
      const ids = new Set([
        ui.selected,
        ...assemblyTree(data, ui.selected).map((v) => v.item.id),
      ]);
      data.wires = data.wires.filter(
        (w) => !ids.has(w.from.instanceId) && !ids.has(w.to.instanceId),
      );
      data.parts = data.parts.filter((v) => !ids.has(v.id));
      data.mounts = data.mounts.filter((v) => !ids.has(v.id));
      for (const part of data.parts)
        if (part.joint)
          for (const field of ["drive", "sensor"] as const)
            if (ids.has(part.joint[field]?.instanceId ?? ""))
              part.joint[field] = null;
      setRemoving(null);
      useAssemblyUi.setState({ selected: null });
    });
  return (
    <aside
      className="assembly-inspector panel"
      aria-label="Inspecteur du montage"
    >
      <div className="assembly-scroll">
        {ui.selection.length > 1 && (
          <p>{ui.selection.length} éléments sélectionnés</p>
        )}
        {wire && properties && (
          <section>
            <h3>{wire.name}</h3>
            <dl className="wire-properties">
              <dt>Départ</dt>
              <dd>
                {wire.from.instanceId} · {wire.from.componentId}/
                {wire.from.pinId}
              </dd>
              <dt>Arrivée</dt>
              <dd>
                {wire.to.instanceId} · {wire.to.componentId}/{wire.to.pinId}
              </dd>
              <dt>Longueur</dt>
              <dd>{wire.lengthMm} mm</dd>
              <dt>Section</dt>
              <dd>{wire.sectionMm2} mm²</dd>
            </dl>
          </section>
        )}
        {!selected && !wire && ui.selection.length === 0 && properties && (
          <p className="pane-empty">
            Sélectionnez une carte, une pièce ou un câble dans le montage pour
            consulter ses propriétés.
          </p>
        )}
        <fieldset disabled={locked}>
          {properties && (
            <>
              {selected && ui.selection.length === 1 && (
                <div key={selected.id}>
                  <h3>{selected.name}</h3>
                  <label>
                    Nom de l’exemplaire
                    <input
                      defaultValue={selected.name}
                      onBlur={(e) => {
                        const text = e.target.value.trim();
                        if (text && text !== selected.name)
                          void edit((m) => {
                            m.name = text;
                          });
                      }}
                    />
                  </label>
                  <label>
                    Support
                    <select
                      value={selected.parentId ?? ""}
                      onChange={(e) =>
                        void edit((m) => {
                          m.parentId = e.target.value || null;
                        })
                      }
                    >
                      <option value="">Bâti de la machine</option>
                      {a.parts
                        .filter((v) => !subtree.has(v.id))
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  {(["position", "rotation"] as const).map((field) => (
                    <details key={field} open={field === "position"}>
                      <summary>
                        {field === "position" ? "Position" : "Orientation"}
                      </summary>
                      {(["x", "y", "z"] as const).map((axis) => (
                        <NumberField
                          key={axis}
                          label={field + " " + axis.toUpperCase()}
                          value={selected[field][axis]}
                          unit={field === "position" ? "mm" : "°"}
                          onCommit={(n) =>
                            void edit((m) => {
                              m[field][axis] = n;
                            })
                          }
                        />
                      ))}
                    </details>
                  ))}
                  {"designId" in selected && (
                    <>
                      <button
                        onClick={() => enterBoard(selected.designId, true)}
                      >
                        Modifier cette carte
                      </button>
                      <button
                        onClick={() =>
                          void change((data, project) => {
                            data.mounts.push({
                              ...selected,
                              id: uid(),
                              name: selected.name + " · copie",
                              position: {
                                ...selected.position,
                                x: freePlacementX(project, data, selected),
                              },
                            });
                          })
                        }
                      >
                        Placer un autre exemplaire
                      </button>
                      <button
                        onClick={() =>
                          void change((data, project) => {
                            const original = design(
                              project,
                              data,
                              selected.designId,
                            );
                            placeNewDesign(project, data, {
                              ...original,
                              id: uid(),
                              name: original.name + " · copie",
                            });
                          })
                        }
                      >
                        Créer une carte indépendante
                      </button>
                      <details>
                        <summary>Programme de cet exemplaire</summary>
                        <textarea
                          aria-label="Programme de l’exemplaire"
                          key={selected.program?.source}
                          defaultValue={
                            selected.program?.source ??
                            design(p, a, selected.designId).firmware.source
                          }
                          onBlur={(e) => {
                            const source = e.target.value;
                            if (
                              source !==
                              (
                                selected.program ??
                                design(p, a, selected.designId).firmware
                              ).source
                            )
                              void edit((m) => {
                                if ("program" in m)
                                  m.program = {
                                    ...design(p, a, m.designId).firmware,
                                    source,
                                  };
                              });
                          }}
                        />
                        {selected.program && (
                          <button
                            onClick={() =>
                              void edit((m) => {
                                if ("designId" in m) m.program = null;
                              })
                            }
                          >
                            Utiliser le programme du modèle
                          </button>
                        )}
                      </details>
                    </>
                  )}
                  {a.mounts.some((v) => !subtree.has(v.id)) && (
                    <button onClick={() => setRemoving(selected.id)}>
                      Retirer du montage
                    </button>
                  )}
                  {removing === selected.id && (
                    <div role="alert">
                      Retirer {selected.name}, ses enfants et leurs
                      conducteurs ?
                      <button onClick={() => void remove()}>
                        Confirmer le retrait
                      </button>
                      <button onClick={() => setRemoving(null)}>
                        Conserver
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {ui.section === "draw" && <DrawPart p={p} a={a} />}
          {ui.section === "wire" && <WireEditor p={p} a={a} />}
        </fieldset>
      </div>
    </aside>
  );
}
