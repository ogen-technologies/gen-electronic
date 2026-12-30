import { useEffect, useMemo, useState } from "react";
import type { PcbLayoutMode } from "../../../../../packages/contracts";
import { useWorkbench } from "../../core/store";
import { boardKey } from "../../core/api";
import { labFrozen, useLaboratory } from "../simulation/state";
import { decimal } from "../../ui/format";
import { Icon } from "../../ui/Icon";
import { Modal } from "../../ui/Modal";
import { BoardMap } from "./BoardMap";
import { useNavigation2D } from "../viewport/navigation2d";
import {
  applyLayout,
  ignoreLayout,
  proposedProject,
  recalculate,
  usePcb,
} from "./state";

export function LayoutDialog() {
  const session = useWorkbench((s) => s.session!);
  const p = session.project;
  const busy = useWorkbench((s) => s.pending || !!s.busy);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const { mode, copper, result, error, status } = usePcb();
  const proposal =
    result?.revision === p.revision && result.boardId === boardKey(p)
      ? result
      : null;
  const after = useMemo(
    () => (proposal ? proposedProject(p, proposal) : null),
    [p, proposal],
  );
  const [dimension, setDimension] = useState<"2d" | "3d">("2d");
  // Start loading the shared renderer when the comparison opens. Only
  // create its two WebGL contexts when the user asks for 3D.
  const [Comparison3D, setRenderer] =
    useState<typeof import("./Comparison3D").default>();
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let active = true;
    import("./Comparison3D").then(
      (module) => {
        if (active) setRenderer(() => module.default);
      },
      () => {
        if (active) setLoadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const [layer, setLayer] = useState<"all" | "F.Cu" | "B.Cu">("all");
  const [showWires, setWires] = useState(true);
  const nav = useNavigation2D(p.board.width, p.board.height, boardKey(p), true);
  const { view } = nav;
  const [camera, setCamera] = useState<{
    mode: "iso" | "top" | "bottom" | "fit";
  }>({ mode: "iso" });
  const [selected, select] = useState<string>();
  const old = proposal?.before,
    next = proposal?.after;
  const values =
    old && next
      ? mode === "placement"
        ? [
            [
              "Liaisons directes",
              `${decimal(old.airwireLengthMm)} mm`,
              `${decimal(next.airwireLengthMm)} mm`,
            ],
            ["À relier", old.missingConnections, next.missingConnections],
            ["Erreurs", old.errors, next.errors],
          ]
        : [
            [
              "Réseaux reliés",
              `${p.nets.length - old.unroutedNets.length}/${p.nets.length}`,
              `${p.nets.length - next.unroutedNets.length}/${p.nets.length}`,
            ],
            [
              "Pistes",
              `${decimal(old.lengthMm || 0)} mm`,
              `${decimal(next.lengthMm || 0)} mm`,
            ],
            ["Vias", old.vias, next.vias],
            ["Coudes", old.bends, next.bends],
            ["Erreurs", old.errors, next.errors],
          ]
      : [];
  const hasCopper = p.traces.length > 0 || p.vias.length > 0;
  const fixed = new Set(session.placementLocks);
  if (copper === "preserve")
    for (const id of session.copperAnchors) fixed.add(id);
  const anchors = p.components
    .filter((c) => fixed.has(c.id))
    .map((c) => c.reference);
  const title = p.assembly?.activeName ?? p.name;
  return (
    <Modal title="Comparaison PCB" className="pcb-comparison">
      <div className="pcb-options">
        <select
          aria-label="Optimisation du PCB"
          value={mode}
          disabled={busy}
          onChange={(event) =>
            recalculate(event.target.value as PcbLayoutMode, "preserve")
          }
        >
          <option value="combined">Placement et routage</option>
          <option value="placement">Placement seul</option>
          <option value="routing">Routage seul</option>
        </select>
        <span className="pcb-subtitle" title={title}>
          {title} · {decimal(p.board.width)} × {decimal(p.board.height)} mm
        </span>
        {mode !== "routing" && anchors.length > 0 && (
          <span
            className="pcb-fixed"
            title={`Empreintes fixes · ${anchors.join(", ")}`}
          >
            <Icon name="lock" size={14} />
            {anchors.length} fixe{anchors.length > 1 ? "s" : ""}
          </span>
        )}
        {hasCopper && (
          <span
            className={
              copper === "preserve" ? "pcb-policy" : "pcb-policy pcb-warn"
            }
          >
            {copper === "preserve" ? "Cuivre conservé" : "Cuivre remplacé"}
          </span>
        )}
        <div
          className="pcb-dimension"
          role="group"
          aria-label="Vue de comparaison"
        >
          <button
            aria-pressed={dimension === "2d"}
            onClick={() => setDimension("2d")}
          >
            <Icon name="layers" size={15} />
            2D
          </button>
          <button
            aria-pressed={dimension === "3d"}
            onClick={() => setDimension("3d")}
          >
            <Icon name="cube" size={15} />
            3D
          </button>
        </div>
      </div>
      {proposal && after ? (
        <>
          <div className="pcb-pair">
            {dimension === "2d" ? (
              ([p, after] as const).map((project, i) => (
                <div
                  className="pcb-side flat"
                  key={i}
                  data-zoomed={view.zoom > 1}
                  onWheel={nav.wheel}
                  onPointerDown={nav.start}
                  onPointerMove={nav.move}
                  onPointerUp={nav.end}
                  onPointerLeave={nav.leave}
                  onPointerCancel={nav.end}
                  onLostPointerCapture={nav.end}
                >
                  <BoardMap
                    project={project}
                    silkscreen={
                      i ? proposal.silkscreen : session.silkscreens[boardKey(p)]
                    }
                    airwires={i ? proposal.airwires : session.airwires}
                    openCopper={i ? proposal.openCopper : session.openCopper}
                    label={i ? "Proposition en 2D" : "Carte actuelle en 2D"}
                    selected={selected}
                    onSelect={select}
                    view={view}
                    layer={layer}
                    showWires={showWires}
                  />
                  <span className="pcb-side-label">
                    {i ? "Proposition" : "Carte actuelle"}
                  </span>
                </div>
              ))
            ) : Comparison3D ? (
              <Comparison3D
                before={p}
                after={after}
                beforeLinks={session.airwires}
                afterLinks={proposal.airwires}
                beforeMarkings={session.silkscreens[boardKey(p)]}
                afterMarkings={proposal.silkscreen}
                selected={selected}
                onSelect={select}
                view={camera}
                showWires={showWires}
              />
            ) : loadFailed ? (
              <div role="alert" className="pcb-diagnostic">
                Chargement 3D impossible. La comparaison 2D reste accessible.
              </div>
            ) : (
              <div className="pcb-loading" role="status">
                Construction des deux cartes…
              </div>
            )}
          </div>
          <div className="pcb-navigation">
            {dimension === "2d" ? (
              <>
                <select
                  aria-label="Couches affichées"
                  value={layer}
                  onChange={(e) => setLayer(e.target.value as typeof layer)}
                >
                  <option value="all">Deux faces</option>
                  <option value="F.Cu">Avant · F.Cu</option>
                  <option value="B.Cu">Arrière · B.Cu</option>
                </select>
                <div className="map-key">
                  <i className="front" />
                  Avant
                  <i className="back" />
                  Arrière
                </div>
              </>
            ) : (
              <>
                <button onClick={() => setCamera({ mode: "iso" })}>
                  Oblique
                </button>
                <button onClick={() => setCamera({ mode: "top" })}>
                  Dessus
                </button>
                <button onClick={() => setCamera({ mode: "bottom" })}>
                  Dessous
                </button>
              </>
            )}
            <button
              className="pcb-wires"
              aria-pressed={showWires}
              onClick={() => setWires(!showWires)}
            >
              <Icon name="link" size={15} />À relier
            </button>
            <span className="pcb-spacer" />
            {dimension === "2d" && (
              <>
                <button
                  aria-label="Réduire les deux cartes"
                  disabled={view.zoom <= nav.minimum}
                  onClick={() => nav.zoomTo(view.zoom / 1.4)}
                >
                  −
                </button>
                <span>{Math.round(view.zoom * 100)} %</span>
                <button
                  aria-label="Agrandir les deux cartes"
                  disabled={view.zoom >= nav.maximum}
                  onClick={() => nav.zoomTo(view.zoom * 1.4)}
                >
                  +
                </button>
              </>
            )}
            <button
              aria-label="Recadrer les deux cartes"
              onClick={() =>
                dimension === "2d" ? nav.reset() : setCamera({ mode: "fit" })
              }
            >
              <Icon name="fit" size={16} />
            </button>
          </div>
          <div className="pcb-results">
            <dl>
              {values.map(([label, from, to]) => (
                <div key={label}>
                  <dt
                    title={
                      label === "Liaisons directes"
                        ? "Somme des distances à vol d’oiseau entre les pastilles qui restent à relier."
                        : undefined
                    }
                  >
                    {label}
                  </dt>
                  <dd>
                    {from}
                    <Icon name="arrow" size={13} />
                    <strong>{to}</strong>
                  </dd>
                </div>
              ))}
            </dl>
            {proposal.poses.length > 0 && (
              <select
                aria-label="Déplacements proposés"
                value={selected ?? ""}
                onChange={(e) => select(e.target.value || undefined)}
              >
                <option value="">
                  {proposal.poses.length} empreinte
                  {proposal.poses.length > 1 ? "s" : ""} modifiée
                  {proposal.poses.length > 1 ? "s" : ""}
                </option>
                {proposal.poses.map((pose) => {
                  const c = p.components.find((c) => c.id === pose.id)!;
                  const delta = Math.hypot(
                    c.position.x - pose.position.x,
                    c.position.y - pose.position.y,
                  );
                  return (
                    <option key={pose.id} value={pose.id}>
                      {c.reference} · {decimal(delta)} mm ·{" "}
                      {decimal(pose.rotation)}°
                    </option>
                  );
                })}
              </select>
            )}
          </div>
          {(!!proposal.warnings.length ||
            !!proposal.after.errors ||
            !!proposal.after.unroutedNets.length) && (
            <div className="pcb-feedback" role="status">
              {proposal.warnings.map((text) => (
                <p key={text}>{text}</p>
              ))}
              {!!proposal.after.unroutedNets.length && (
                <p>
                  Réseaux à router ·{" "}
                  {proposal.after.unroutedNets
                    .map((id) => p.nets.find((n) => n.id === id)?.name)
                    .join(", ")}
                </p>
              )}
              {proposal.diagnostics
                .filter((d) => d.severity === "error")
                .map((d, i) => (
                  <p key={i} className="pcb-alert">
                    {d.message}
                  </p>
                ))}
            </div>
          )}
        </>
      ) : (
        <div className="pcb-loading" role="status">
          {status === "error" ? (
            <>
              <Icon name="warning" />
              <p>{error}</p>
              <button
                className="secondary-button"
                onClick={() => recalculate(mode, copper)}
              >
                Réessayer
              </button>
            </>
          ) : (
            <>
              <span className="loader" />
              Calcul des pistes et des dégagements…
            </>
          )}
        </div>
      )}
      <div className="modal-footer">
        {hasCopper ? (
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() =>
              recalculate(
                mode === "placement" ? "combined" : mode,
                copper === "preserve" ? "reroute" : "preserve",
              )
            }
          >
            <Icon name={copper === "preserve" ? "refresh" : "lock"} size={15} />
            {copper === "preserve"
              ? "Recalculer entièrement"
              : "Conserver le cuivre"}
          </button>
        ) : (
          <span className="pcb-safety">
            La carte reste inchangée jusqu’à validation.
          </span>
        )}
        <span className="pcb-spacer" />
        <button
          className="secondary-button"
          disabled={busy}
          onClick={ignoreLayout}
        >
          Ignorer
        </button>
        <button
          className="primary-button"
          disabled={!proposal?.applicable || busy || frozen}
          onClick={() => void applyLayout()}
        >
          <Icon name="check" size={16} />
          Appliquer cette proposition
        </button>
      </div>
    </Modal>
  );
}
