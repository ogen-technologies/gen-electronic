import { Icon } from "../../ui/Icon";
import { useWorkbench } from "../../core/store";
import { assembly, assemblyTree } from "./model";
import {
  enterBoard,
  selectAssemblyEntity,
  useAssemblyUi,
  showAssembly,
  inspectMountedWorld,
} from "./state";

export function ProjectTree() {
  const p = useWorkbench((s) => s.session!.project),
    a = assembly(p);
  const ui = useAssemblyUi();
  const activeMount =
    a.mounts.find((m) => m.id === ui.worldMount && m.designId === a.active) ??
    a.mounts.find((m) => m.designId === a.active);
  return (
    <div className="project-tree">
      <h3>Cartes du projet</h3>
      {[{ id: a.active, name: a.activeName }, ...a.designs].map((d) => (
        <button
          key={d.id}
          className="tree-item"
          title={d.name}
          aria-current={d.id === a.active ? "true" : undefined}
          onClick={() => void enterBoard(d.id, true)}
        >
          <Icon name="circuit" size={15} />
          <span>{d.name}</span>
          <small>PCB</small>
        </button>
      ))}
      <h3>Éléments du montage</h3>
      {assemblyTree(a).map(({ item: m, depth }) => (
        <div className="assembly-tree-row" key={m.id}>
          <button
            className="tree-item"
            title={m.name}
            style={{ paddingInlineStart: 8 + Math.min(depth, 6) * 12 }}
            aria-pressed={ui.selection.includes(m.id)}
            onClick={(e) => {
              showAssembly();
              selectAssemblyEntity(m.id, e.shiftKey || e.metaKey || e.ctrlKey);
            }}
          >
            <span>
              {m.parentId ? "↳ " : ""}
              {m.name}
            </span>
            <small>{"designId" in m ? "PCB" : "Pièce"}</small>
          </button>
          {"features" in m && (
            <button
              className="part-visibility"
              aria-label={
                (ui.hiddenParts.includes(m.id) ? "Afficher " : "Masquer ") +
                m.name
              }
              aria-pressed={!ui.hiddenParts.includes(m.id)}
              title={
                (ui.hiddenParts.includes(m.id) ? "Afficher " : "Masquer ") +
                m.name
              }
              onClick={() =>
                useAssemblyUi.setState((s) => ({
                  hiddenParts: s.hiddenParts.includes(m.id)
                    ? s.hiddenParts.filter((id) => id !== m.id)
                    : [...s.hiddenParts, m.id],
                }))
              }
            >
              <Icon name="eye" size={15} />
            </button>
          )}
        </div>
      ))}

      {a.wires.map((w) => (
        <button
          key={w.id}
          className="tree-item"
          title={w.name}
          aria-pressed={ui.selection.includes(w.id)}
          onClick={(e) => {
            showAssembly();
            selectAssemblyEntity(w.id, e.ctrlKey || e.shiftKey || e.metaKey);
          }}
        >
          <span>{w.name}</span>
          <small>Câble</small>
        </button>
      ))}
      {a.mounts.map((m) => {
        const board =
          m.designId === a.active
            ? p
            : a.designs.find((d) => d.id === m.designId);
        const world = board?.world;
        if (!world || !board) return null;
        const items = [
          ...world.objects.map((o) => ({
            id: o.id,
            name: o.name,
            device: false,
          })),
          ...board.components
            .filter((c) => Object.hasOwn(world.placements, c.id))
            .map((c) => ({ id: c.id, name: c.reference, device: true })),
        ];
        if (!items.length) return null;
        return (
          <section key={m.id} aria-label={`Environnement · ${m.name}`}>
            <h3>Environnement · {m.name}</h3>
            {items.map((item) => (
              <button
                key={`${item.device ? "device" : "object"}/${item.id}`}
                className="tree-item"
                title={item.name}
                aria-pressed={
                  activeMount?.id === m.id && ui.worldId === item.id
                }
                onClick={() =>
                  void inspectMountedWorld(
                    m.designId,
                    m.id,
                    item.id,
                    item.device,
                  )
                }
              >
                <span>{item.name}</span>
                <small>{item.device ? "Périphérique" : "Objet"}</small>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
