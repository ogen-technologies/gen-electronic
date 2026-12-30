import { change } from "./commands";
import { useState } from "react";
import type {
  MachineAssembly,
  ProjectSnapshot,
  Terminal,
} from "../../../../../packages/contracts";
import { design, pathLength, pathPoints, uid } from "./model";
import { useAssemblyUi } from "./state";
import { NumberField } from "../../ui/NumberField";
export function terminalChoices(p: ProjectSnapshot, a: MachineAssembly) {
  return a.mounts.flatMap((m) => {
    const d = design(p, a, m.designId);
    const definitions = new Map(d.definitions.map((def) => [def.id, def]));
    return d.components.flatMap((c) => {
      const def = definitions.get(c.definitionId)!;
      return def.pins.map((pin) => ({
        t: { instanceId: m.id, componentId: c.id, pinId: pin.id },
        kind: def.kind,
        pinName: pin.name,
        label: m.name + " / " + c.reference + " · " + pin.name,
      }));
    });
  });
}
export function WireEditor({
  p,
  a,
}: {
  p: ProjectSnapshot;
  a: MachineAssembly;
}) {
  const ui = useAssemblyUi(),
    opts = terminalChoices(p, a),
    [name, setName] = useState(""),
    [section, setSection] = useState(0.5);
  const wire = a.wires.find((w) => w.id === ui.selected);
  const [filter, setFilter] = useState("");
  const pick = (t: Terminal, i: number) => {
    const endpoints = [...ui.endpoints];
    endpoints[i] = t;
    useAssemblyUi.setState({ endpoints });
  };
  return (
    <>
      <h3>Conducteurs</h3>
      {a.wires.map((w) => (
        <button
          className="tree-item"
          key={w.id}
          aria-pressed={wire === w}
          onClick={() => useAssemblyUi.setState({ selected: w.id })}
        >
          {w.name}
          <small>{w.lengthMm} mm</small>
        </button>
      ))}
      <h3>Relier deux bornes</h3>
      <p>Cliquez sur les broches dans la scène ou choisissez-les ci-dessous.</p>
      <input
        aria-label="Filtrer les bornes"
        placeholder="Carte, référence ou broche"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {[0, 1].map((i) => (
        <label key={i}>
          {i ? "Arrivée" : "Départ"}
          <select
            value={ui.endpoints[i] ? JSON.stringify(ui.endpoints[i]) : ""}
            onChange={(e) => {
              if (e.target.value) pick(JSON.parse(e.target.value), i);
            }}
          >
            <option value="">Choisir une borne</option>
            {opts
              .filter(
                (v) =>
                  v.label.toLowerCase().includes(filter.toLowerCase()) ||
                  JSON.stringify(v.t) === JSON.stringify(ui.endpoints[i]),
              )
              .map((v) => (
                <option key={JSON.stringify(v.t)} value={JSON.stringify(v.t)}>
                  {v.label}
                </option>
              ))}
          </select>
        </label>
      ))}
      <label>
        Repère du fil
        <input
          value={name}
          placeholder={"W" + (a.wires.length + 1)}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <NumberField
        label="Section"
        min={0.001}
        max={1000}
        unit="mm²"
        value={section}
        onCommit={setSection}
      />
      <button
        disabled={!ui.endpoints[0] || !ui.endpoints[1]}
        onClick={() =>
          void change((data, proj) => {
            const w = {
              id: uid(),
              name: name || "W" + (data.wires.length + 1),
              from: ui.endpoints[0]!,
              to: ui.endpoints[1]!,
              via: [],
              sectionMm2: section,
              lengthMm: 1,
            };
            w.lengthMm = Math.max(
              1,
              Math.ceil(pathLength(pathPoints(proj, data, w))),
            );
            data.wires.push(w);
            useAssemblyUi.setState({ endpoints: [], selected: w.id });
            setName("");
          })
        }
      >
        Créer le conducteur
      </button>
      {wire && (
        <div key={wire.id}>
          <h3>{wire.name}</h3>
          {[wire.from, wire.to].map((t) => (
            <p key={JSON.stringify(t)}>
              {
                opts.find((v) => JSON.stringify(v.t) === JSON.stringify(t))
                  ?.label
              }
            </p>
          ))}
          <NumberField
            label="Longueur de coupe"
            value={wire.lengthMm}
            min={0.1}
            unit="mm"
            onCommit={(n) =>
              void change((data) => {
                data.wires.find((w) => w.id === wire.id)!.lengthMm = n;
              })
            }
          />
          <p>
            {pathLength(pathPoints(p, a, wire)) > wire.lengthMm
              ? "Câble trop court · "
              : ""}
            Trajet {pathLength(pathPoints(p, a, wire)).toFixed(1)} mm · Cuivre à
            20 °C · {((0.0175 * wire.lengthMm) / wire.sectionMm2).toFixed(1)} mΩ
          </p>
          <button
            onClick={() =>
              void change((data) => {
                const pts = pathPoints(p, data, wire),
                  q = pts.at(-2)!.clone().lerp(pts.at(-1)!, 0.5);
                data.wires
                  .find((w) => w.id === wire.id)!
                  .via.push({ x: q.x, y: q.y, z: q.z + 10 });
              })
            }
          >
            Ajouter un passage
          </button>
          {wire.via.map((v, i) => (
            <details key={i}>
              <summary>Passage {i + 1}</summary>
              {(["x", "y", "z"] as const).map((k) => (
                <NumberField
                  key={k}
                  label={k.toUpperCase()}
                  unit="mm"
                  value={v[k]}
                  onCommit={(n) =>
                    void change((data) => {
                      data.wires.find((w) => w.id === wire.id)!.via[i]![k] = n;
                    })
                  }
                />
              ))}
            </details>
          ))}
          <button
            onClick={() =>
              void change((data) => {
                data.wires = data.wires.filter((w) => w.id !== wire.id);
              })
            }
          >
            Débrancher le conducteur
          </button>
        </div>
      )}
    </>
  );
}
