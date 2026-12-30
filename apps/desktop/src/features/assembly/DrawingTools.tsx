import { useEffect, useLayoutEffect, useState } from "react";
import type { AssemblyPart } from "../../../../../packages/contracts";
import { message, usePresentedProject, useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { labFrozen, useLaboratory } from "../simulation/state";
import type { BoardScene } from "../viewport/scene";
import { meshPart } from "./mesh";
import { usePartDrawing, saveGeometry } from "./part-design";
import { activeFeature, makeFootprint, meshHeight } from "./part-geometry";
import { useAssemblyUi } from "./state";
import { useMachineTest } from "./test-state";
import "./drawing.css";

const initialHeight = 24;
const commands = [
  ["select", "pointer", "Sélectionner"],
  ["box", "square", "Pavé"],
  ["cylinder", "circle", "Cylindre"],
  ["push", "extrude", "Pousser / tirer"],
  ["cut", "cut", "Découper"],
] as const;

export function DrawingTools({ scene }: { scene: BoardScene | null }) {
  const project = usePresentedProject();
  const selected = useAssemblyUi((s) => s.selected);
  const hidden = useAssemblyUi((s) => s.hiddenParts);
  const { tool, feature, diameterCut, working } = usePartDrawing();
  const pending = useWorkbench((s) => s.pending || !!s.busy);
  const lab = useLaboratory((s) => labFrozen(s.frame));
  const machine = useMachineTest((s) => s.job !== null);
  const locked = working || pending || lab || machine;
  const part = project.assembly?.parts.find(
    (p) => p.id === selected && !hidden.includes(p.id),
  );
  const index = activeFeature(part, feature);
  const [cutHeight, setCutHeight] = useState<{
    part: AssemblyPart;
    bottom: number;
    top: number;
  } | null>(null);
  const currentHeight = cutHeight?.part === part ? cutHeight : null;

  useEffect(() => {
    if (!part || tool !== "cut") return;
    let current = true;
    void meshPart(part.features, part.stepSource)
      .then((mesh) => {
        if (current) setCutHeight({ part, ...meshHeight(mesh) });
      })
      .catch((error) => {
        if (current) {
          useWorkbench.setState({ error: message(error) });
          usePartDrawing.setState({ tool: "select" });
        }
      });
    return () => {
      current = false;
    };
  }, [part, tool]);

  useLayoutEffect(() => {
    const active = locked ? "select" : tool;
    const cutting = active === "cut" && part && currentHeight;
    if (active === "box" || active === "cylinder" || cutting) {
      const bottom = cutting ? cutting.bottom - 0.25 : 0;
      const top = cutting ? cutting.top + 0.25 : initialHeight;
      const circular = active === "cylinder" || (!!cutting && diameterCut);
      scene?.setPartTools(active, index, {
        kind: circular ? "cylinder" : "box",
        part: cutting ? part : undefined,
        top: cutting ? top : 0,
        height: top - bottom,
        commit: ({ size, position }) => {
          const center = { x: position.x * 1000, y: -position.z * 1000 };
          const shape = makeFootprint(
            size.x * 1000,
            size.z * 1000,
            top - bottom,
            cutting ? center : { x: 0, y: 0 },
            bottom,
            circular,
            !!cutting,
          );
          void saveGeometry(
            cutting
              ? {
                  part,
                  features: [...part.features, shape],
                  throughCut: true,
                }
              : {
                  features: [shape],
                  placement: { ...center, z: 0 },
                },
          ).then((applied) => {
            if (applied) usePartDrawing.setState({ tool: "select" });
          });
        },
      });
    } else scene?.setPartTools(tool, index, undefined, !locked);
  }, [scene, tool, index, locked, part, currentHeight, diameterCut]);
  useLayoutEffect(() => () => scene?.setPartTools("select", -1), [scene]);

  useEffect(() => {
    if (tool === "select") return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !useWorkbench.getState().dialog) {
        usePartDrawing.setState({ tool: "select" });
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [tool]);

  const instructions = working
    ? "Calcul du solide…"
    : tool === "push"
      ? "Glissez la flèche sur la face de l’extrusion."
      : tool === "cut"
        ? currentHeight
          ? "Glissez le contour sur la pièce pour la traverser."
          : "Lecture du solide…"
        : tool === "select"
          ? ""
          : "Glissez sur le plan pour tracer l’empreinte.";
  return (
    <div className="drawing-tools">
      <div
        className="drawing-actions"
        role="toolbar"
        aria-label="Outils de dessin"
      >
        <button
          className="drawing-create"
          disabled={locked}
          title="Créer un cube de 24 mm"
          onClick={() => {
            usePartDrawing.setState({ tool: "select" });
            void saveGeometry({
              features: [
                makeFootprint(
                  initialHeight,
                  initialHeight,
                  initialHeight,
                  { x: 0, y: 0 },
                  0,
                  false,
                ),
              ],
            });
          }}
        >
          <Icon name="cube" size={16} />
          Cube
        </button>
        {commands.map(([key, icon, label]) => (
          <button
            key={key}
            aria-pressed={tool === key}
            disabled={
              key !== "select" &&
              (locked ||
                !scene ||
                (key === "cut" && !part) ||
                (key === "push" && index < 0))
            }
            title={
              key === "cut"
                ? "Sélectionner une pièce pour y découper un contour"
                : undefined
            }
            onClick={() => usePartDrawing.setState({ tool: key })}
          >
            <Icon name={icon} size={16} />
            {label}
          </button>
        ))}
        {tool === "cut" && (
          <select
            aria-label="Profil de découpe"
            value={diameterCut ? "circle" : "box"}
            disabled={locked}
            onChange={(e) =>
              usePartDrawing.setState({
                diameterCut: e.target.value === "circle",
              })
            }
          >
            <option value="box">Rectangle</option>
            <option value="circle">Cercle</option>
          </select>
        )}
      </div>
      {instructions && (
        <div className="drawing-instruction" role="status">
          {instructions}
        </div>
      )}
    </div>
  );
}
