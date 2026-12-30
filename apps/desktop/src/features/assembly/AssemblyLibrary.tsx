import { change } from "./commands";
import { useState } from "react";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { assembly, design, freePlacementX, mount } from "./model";
import { enterBoard, useAssemblyUi } from "./state";
export function AssemblyLibrary() {
  const p = useWorkbench((s) => s.session!.project),
    a = assembly(p),
    [query, setQuery] = useState("");
  const designs = [a.active, ...a.designs.map((d) => d.id)]
    .map((id) => design(p, a, id))
    .filter((d) =>
      d.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    );
  return (
    <aside className="assembly-library" aria-label="Modèles de cartes">
      <header>
        <Icon name="layers" size={18} />
        <strong>Modèles de cartes</strong>
      </header>
      <input
        aria-label="Chercher un modèle de carte"
        placeholder="Chercher un modèle…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="model-list">
        {designs.map((d) => (
          <article key={d.id}>
            <strong>{d.name}</strong>
            <small>
              {d.board.width} × {d.board.height} mm · {d.components.length}{" "}
              composants
            </small>
            <div>
              <button onClick={() => void enterBoard(d.id, true)}>
                Ouvrir le PCB
              </button>
              <button
                onClick={() =>
                  void change((data, project) => {
                    const item = mount(d.id, d.name);
                    item.position.x = freePlacementX(project, data, item);
                    data.mounts.push(item);
                    useAssemblyUi.setState({
                      section: "assembly",
                      selected: item.id,
                      wiring: false,
                    });
                  })
                }
              >
                Placer
              </button>
            </div>
          </article>
        ))}
        {!designs.length && <p>Aucun modèle correspondant.</p>}
      </div>
    </aside>
  );
}
