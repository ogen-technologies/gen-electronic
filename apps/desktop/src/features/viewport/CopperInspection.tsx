import { useEffect, useMemo, useState } from "react";
import type {
  ProjectSnapshot,
  Trace,
  Via,
} from "../../../../../packages/contracts";
import { useWorkbench, type Tool } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { decimal } from "../../ui/format";
import { CopperMarker } from "./pcb-geometry";

type Item = { type: "trace"; data: Trace } | { type: "via"; data: Via };

function key(item: Item) {
  return item.type + "/" + item.data.id;
}

function trackLength(t: Trace) {
  let total = 0;
  for (let i = 1; i < t.points.length; i++) {
    const a = t.points[i - 1]!,
      b = t.points[i]!;
    total += Math.hypot(a.x - b.x, a.y - b.y);
  }
  return total;
}

// The selection is local to this sheet and revision. A later proposal can
// reuse track IDs without inheriting the previous deletion target.
export function useCopperInspection(
  p: ProjectSnapshot | null,
  tool: Tool,
  sheetKey: string,
  disabled: boolean,
) {
  const inspecting = !!p && tool === "copper";
  const openCopper = useWorkbench((s) => s.session?.openCopper);
  const interactive = inspecting || tool === "select";
  const [picked, setPicked] = useState<{ scope: string; id: string }>();
  const [face, setFace] = useState("all");
  const scope = sheetKey + "/" + p?.revision;
  useEffect(() => {
    if (!inspecting) {
      setPicked(undefined);
      setFace("all");
    }
  }, [inspecting]);
  const layer = inspecting ? face : "all";
  const { markers, flagged } = useMemo(() => {
    const markers = (openCopper ?? []).filter(
      (end) => layer === "all" || !end.layer || layer === end.layer,
    );
    const flagged = new Set(
      markers.map((end) => (end.via ? "via/" : "trace/") + end.id),
    );
    return { markers, flagged };
  }, [layer, openCopper]);
  const { items, names } = useMemo(() => {
    const names = new Map(p?.nets.map((n) => [n.id, n.name]));
    const items: Item[] = [];
    for (const side of ["B.Cu", "F.Cu"]) {
      if (layer !== "all" && layer !== side) continue;
      for (const data of p?.traces ?? [])
        if (data.layer === side) items.push({ type: "trace", data });
    }
    for (const data of p?.vias ?? []) items.push({ type: "via", data });
    return { items, names };
  }, [p?.nets, p?.traces, p?.vias, layer]);
  if (!p) return { geometry: null, panel: null, clear: () => {} };
  const active =
    inspecting && picked?.scope === scope
      ? items.find((item) => key(item) === picked.id)
      : undefined;
  const net = (item: Item) => names.get(item.data.netId) ?? item.data.netId;
  const description = (item: Item) =>
    item.type === "via"
      ? `${net(item)} · Via Ø ${decimal(item.data.diameter)} mm`
      : `${net(item)} · ${item.data.layer} · ${decimal(trackLength(item.data))} mm`;
  const choose = (id: string) => {
    if (!inspecting) {
      useWorkbench.setState({ selected: null, selection: [], tool: "copper" });
      setFace("all");
    }
    setPicked(id ? { scope, id } : undefined);
  };
  const remove = () => {
    if (!active || disabled) return;
    void useWorkbench
      .getState()
      .command([
        active.type === "trace"
          ? { type: "deleteTrace", id: active.data.id }
          : { type: "deleteVia", id: active.data.id },
      ]);
  };
  const panel = inspecting && (
    <div
      className="pcb-copper-tools"
      role="group"
      aria-label="Inspection du cuivre"
    >
      <div>
        <select
          aria-label="Face de cuivre"
          value={face}
          onChange={(e) => {
            setFace(e.target.value);
            setPicked(undefined);
          }}
        >
          <option value="all">Deux faces</option>
          <option value="F.Cu">Avant · F.Cu</option>
          <option value="B.Cu">Arrière · B.Cu</option>
        </select>
        <button
          aria-label="Quitter l’inspection du cuivre"
          onClick={() => useWorkbench.setState({ tool: "select" })}
        >
          <Icon name="close" size={15} />
        </button>
      </div>
      {flagged.size > 0 && (
        <button
          className="inspect-loose"
          title="Parcourir les pistes et vias marqués d’un cercle orange"
          onClick={() => {
            const ids = [...flagged];
            const current = active ? ids.indexOf(key(active)) : -1;
            choose(ids[(current + 1) % ids.length]!);
          }}
        >
          <Icon name="warning" size={14} />
          Cuivre à vérifier · {flagged.size}
          <Icon name="chevron" size={14} />
        </button>
      )}
      <select
        aria-label="Piste ou via"
        value={active ? key(active) : ""}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">
          {items.length
            ? "Sélectionner une piste ou un via"
            : "Aucun cuivre sur cette face"}
        </option>
        {items.map((item, i) => (
          <option value={key(item)} key={key(item)}>
            {flagged.has(key(item)) ? "⚠ " : ""}
            {i + 1} · {description(item)}
          </option>
        ))}
      </select>
      {active && (
        <div>
          <span role="status">
            {active.type === "via"
              ? `Perçage ${decimal(active.data.drill)} mm`
              : `Largeur ${decimal(active.data.width)} mm`}
          </span>
          <button
            className="delete-copper"
            disabled={disabled}
            aria-label={
              active.type === "via" ? "Retirer ce via" : "Retirer cette piste"
            }
            onClick={remove}
          >
            <Icon name="trash" size={14} /> Retirer
          </button>
        </div>
      )}
    </div>
  );
  const geometry = (
    <g
      className="pcb-copper"
      data-face={layer}
      pointerEvents={interactive ? undefined : "none"}
    >
      {items.map((item) => {
        const id = key(item);
        const state = !active
          ? ""
          : active === item
            ? "selected"
            : active.data.netId === item.data.netId
              ? "linked"
              : "muted";
        const props = {
          "data-copper": state,
          "data-testid": item.type + "-" + item.data.id,
          onClick: interactive ? () => choose(id) : undefined,
        };
        if (item.type === "via") {
          const v = item.data;
          return (
            <g
              {...props}
              key={id}
              className="pcb-via"
              transform={`translate(${v.position.x} ${v.position.y})`}
            >
              {inspecting && (
                <circle
                  className="copper-hit"
                  r={v.diameter / 2}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <circle r={v.diameter / 2} />
              <circle r={v.drill / 2} className="pad-hole" />
              <title>{description(item)}</title>
            </g>
          );
        }
        const t = item.data,
          points = t.points.map((pt) => pt.x + "," + pt.y).join(" ");
        return (
          <g {...props} key={id} fill="none">
            {inspecting && (
              <polyline
                className="copper-hit"
                points={points}
                vectorEffect="non-scaling-stroke"
              />
            )}
            <polyline
              className={t.layer === "F.Cu" ? "trace-front" : "trace-back"}
              points={points}
              strokeWidth={t.width}
            />
            <title>
              {description(item)} · Largeur {decimal(t.width)} mm
            </title>
          </g>
        );
      })}
      {inspecting &&
        markers.map((end, i) => (
          <CopperMarker
            key={i}
            end={end}
            net={names.get(end.netId) ?? end.netId}
            onSelect={() => choose((end.via ? "via/" : "trace/") + end.id)}
          />
        ))}
    </g>
  );
  return { panel, geometry, clear: () => setPicked(undefined) };
}
