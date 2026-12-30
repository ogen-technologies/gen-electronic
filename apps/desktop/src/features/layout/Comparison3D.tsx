import { useLayoutEffect, useRef, useState } from "react";
import type {
  Airwire,
  Point,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
import { BoardScene } from "../viewport/scene";
import { usePreferences } from "../../core/preferences";

type Props = {
  before: ProjectSnapshot;
  after: ProjectSnapshot;
  beforeLinks: Airwire[];
  afterLinks: Airwire[];
  beforeMarkings?: Record<string, Point>;
  afterMarkings: Record<string, Point>;
  selected?: string;
  onSelect: (id?: string) => void;
  view: { mode: "top" | "bottom" | "iso" | "fit" };
  showWires: boolean;
};

// Use the same meshes, pad origins and board thickness as the main viewport.
// No simulation sample or edit callback is attached to either scene.
export default function Comparison3D({
  before,
  after,
  beforeLinks,
  afterLinks,
  beforeMarkings,
  afterMarkings,
  selected,
  onSelect,
  view,
  showWires,
}: Props) {
  const left = useRef<HTMLDivElement>(null),
    right = useRef<HTMLDivElement>(null);
  const pair = useRef<BoardScene[]>([]);
  const [failure, setFailure] = useState("");
  const performance = usePreferences((s) => s.performance);
  const detailed = usePreferences((s) => s.detailed3D);
  const quality = usePreferences((s) => s.quality);
  useLayoutEffect(() => {
    let unlink: (() => void) | undefined;
    const scenes = pair.current;
    try {
      for (const node of [left.current!, right.current!]) {
        const scene = new BoardScene(node, {
          select: (id) => onSelect(id ?? undefined),
          target: () => {},
          commit: async () => false,
          failure: setFailure,
          recovered: () => setFailure(""),
        });
        scenes.push(scene);
        scene.setTransformOptions("translate", false, true, false);
      }
      unlink = scenes[0]!.linkCamera(scenes[1]!);
    } catch (error) {
      setFailure(String(error));
    }
    return () => {
      unlink?.();
      for (const scene of scenes) scene.dispose();
      scenes.length = 0;
    };
  }, [onSelect]);
  useLayoutEffect(() => {
    const [a, b] = pair.current;
    if (!a || !b) return;
    try {
      a.setProject(before, beforeLinks, beforeMarkings);
      b.setProject(after, afterLinks, afterMarkings);
    } catch (error) {
      setFailure(String(error));
    }
  }, [before, after, beforeLinks, afterLinks, beforeMarkings, afterMarkings]);
  useLayoutEffect(() => {
    for (const scene of pair.current)
      scene.setQuality(performance ? "fast" : detailed ? "high" : quality);
  }, [quality, detailed, performance]);
  useLayoutEffect(() => {
    for (const scene of pair.current) scene.setRatsnest(showWires);
  }, [showWires]);
  useLayoutEffect(() => {
    for (const scene of pair.current) scene.select(selected ? [selected] : []);
  }, [selected]);
  useLayoutEffect(() => {
    const [a, b] = pair.current;
    if (!a || !b) return;
    a.view(view.mode);
    b.restoreCamera(a.captureCamera());
  }, [view]);
  return (
    <>
      <div className="pcb-side">
        <div
          className="three-canvas"
          ref={left}
          aria-label="Carte actuelle en 3D"
        />
        <span className="pcb-side-label">Carte actuelle</span>
      </div>
      <div className="pcb-side">
        <div
          className="three-canvas"
          ref={right}
          aria-label="Proposition en 3D"
        />
        <span className="pcb-side-label">Proposition</span>
      </div>
      {failure && (
        <div className="pcb-diagnostic" role="alert">
          Rendu 3D indisponible. Utilisez la comparaison 2D. {failure}
        </div>
      )}
    </>
  );
}
