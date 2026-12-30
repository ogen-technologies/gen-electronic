import { useMemo } from "react";
import { usePreferences } from "../../core/preferences";
import { useWorkbench } from "../../core/store";
import { boardKey } from "../../core/api";
import { Icon } from "../../ui/Icon";
import { BoardMap } from "./BoardMap";
import { openLayout, proposedProject, usePcb } from "./state";

export function LayoutPeek() {
  const s = useWorkbench((w) => w.session!);
  const pending = useWorkbench((w) => w.pending);
  const busy = useWorkbench((w) => !!w.busy);
  const { status, result, error } = usePcb();
  const collapsed = usePreferences((s) => s.pcbPreviewCollapsed);
  const { project: p } = s;
  const valid =
    result?.revision === p.revision &&
    result.boardId === boardKey(p) &&
    !pending
      ? result
      : null;
  const candidate = useMemo(
    () => (valid ? proposedProject(p, valid) : p),
    [p, valid],
  );
  const waiting = pending || status === "running" || status === "waiting";
  const total = p.nets.length;
  const missing =
    valid?.after.unroutedNets.length ??
    new Set(s.airwires.map((e) => e.netId)).size;
  const inspectCopper = !!(valid?.openCopper ?? s.openCopper)?.length;
  const count =
    valid?.after.errors ??
    s.diagnostics.filter((d) => d.severity === "error").length;
  const caption = waiting
    ? "Calcul en cours…"
    : status === "error"
      ? "Calcul interrompu"
      : status === "ignored"
        ? "Aperçu ignoré"
        : status === "applied"
          ? "Carte actualisée"
          : count
            ? `${count} erreur${count > 1 ? "s" : ""}`
            : inspectCopper && !missing
              ? "Cuivre à vérifier"
              : total
                ? `${total - missing}/${total} ${total === 1 ? "réseau relié" : "réseaux reliés"}`
                : "Aucun réseau";
  return (
    <aside
      className="pcb-peek"
      data-folded={collapsed}
      aria-label="Aperçu PCB"
      aria-busy={waiting}
    >
      <div className="peek-top">
        <button
          aria-expanded={!collapsed}
          aria-controls="pcb-peek-map"
          onClick={() =>
            usePreferences.getState().set({ pcbPreviewCollapsed: !collapsed })
          }
          aria-label={
            collapsed ? "Déplier l’aperçu PCB" : "Replier l’aperçu PCB"
          }
        >
          <Icon name={collapsed ? "chevron" : "down"} size={14} />
          Aperçu PCB
        </button>
        <button
          className="peek-compare"
          title="Comparer en plein écran"
          aria-label="Comparer le PCB en plein écran"
          disabled={pending || busy}
          onClick={() => openLayout()}
        >
          <Icon name="fit" size={16} />
        </button>
      </div>
      <div hidden={collapsed} id="pcb-peek-map">
        <button
          className="peek-map"
          aria-label="Examiner l’implantation"
          onClick={() => openLayout()}
          disabled={pending || busy}
        >
          <BoardMap
            mini
            project={candidate}
            airwires={valid?.airwires ?? s.airwires}
            label={valid ? "Carte proposée" : "Carte actuelle"}
          />
        </button>
        <div className="peek-caption" role="status" title={error ?? caption}>
          {waiting ? (
            <span className="loader" />
          ) : (
            <Icon
              name={
                count || error || missing || inspectCopper
                  ? "warning"
                  : total
                    ? "check"
                    : "layers"
              }
              size={14}
              className={
                count || error
                  ? "pcb-alert"
                  : missing || inspectCopper
                    ? "pcb-warn"
                    : "pcb-ok"
              }
            />
          )}
          <span>{caption}</span>
        </div>
        <button
          className="peek-open"
          disabled={pending || busy}
          onClick={() => openLayout()}
        >
          {status === "ignored" || status === "error"
            ? "Recalculer"
            : "Comparer"}
          <Icon name="arrow" size={14} />
        </button>
      </div>
    </aside>
  );
}
