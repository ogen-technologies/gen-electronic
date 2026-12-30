import { create } from "zustand";
import type {
  AssemblyPart,
  SketchFeature,
  Vector3,
} from "../../../../../packages/contracts";
import { message, useWorkbench } from "../../core/store";
import { labFrozen, useLaboratory } from "../simulation/state";
import { change } from "./commands";
import { meshPart } from "./mesh";
import { freePlacementX, origin, uid } from "./model";
import { selectAssemblyEntity, useAssemblyUi } from "./state";
import { useMachineTest } from "./test-state";
import { volume } from "./part-geometry";

export type DrawingTool = "select" | "box" | "cylinder" | "push" | "cut";
export const usePartDrawing = create<{
  tool: DrawingTool;
  feature: number | null;
  diameterCut: boolean;
  working: boolean;
}>(() => ({
  tool: "select",
  feature: null,
  diameterCut: false,
  working: false,
}));

useAssemblyUi.subscribe((state, before) => {
  if (state.section !== before.section || state.selected !== before.selected)
    usePartDrawing.setState({ tool: "select", feature: null });
});
useWorkbench.subscribe((state, before) => {
  if (
    state.documentEpoch !== before.documentEpoch ||
    state.workspace !== before.workspace
  )
    usePartDrawing.setState({ tool: "select", feature: null });
});

type GeometryEdit = {
  part?: AssemblyPart;
  features: SketchFeature[];
  placement?: Vector3;
  source?: { name: string; data: string };
  throughCut?: boolean;
};

const frozen = () =>
  labFrozen(useLaboratory.getState().frame) ||
  useMachineTest.getState().job !== null;

/** Validate the exact solid before the single Rust transaction. */
export async function saveGeometry({
  part,
  features,
  placement,
  source,
  throughCut,
}: GeometryEdit) {
  const workbench = useWorkbench.getState();
  const p = workbench.session?.project;
  if (
    !p ||
    workbench.pending ||
    workbench.busy ||
    frozen() ||
    usePartDrawing.getState().working
  )
    return false;
  const { documentEpoch } = workbench;
  const id = part?.id ?? uid();
  usePartDrawing.setState({ working: true });
  useWorkbench.setState({ error: null });
  try {
    const step = part?.stepSource ?? source?.data ?? null;
    const mesh = await meshPart(features, step);
    if (part && throughCut) {
      const previous = volume(await meshPart(part.features, step));
      if (previous - volume(mesh) <= Math.max(0.000001, previous * 1e-8))
        throw Error("Placez le contour de découpe sur la matière de la pièce.");
    }
    const current = useWorkbench.getState();
    if (
      current.documentEpoch !== documentEpoch ||
      current.session?.project !== p ||
      frozen()
    )
      throw Error("Le montage a changé. Reprenez l’opération.");
    const applied = await change((data, latest) => {
      if (latest.revision !== p.revision || frozen())
        throw Error("Le montage a changé. Reprenez l’opération.");
      if (part) {
        const item = data.parts.find((candidate) => candidate.id === id);
        if (!item) throw Error("Cette pièce a été retirée.");
        item.features = features;
        return;
      }
      const created: AssemblyPart = {
        id,
        name: source?.name || "Pièce " + (data.parts.length + 1),
        stepSource: step,
        parentId: null,
        features,
        position: placement ?? origin(),
        rotation: origin(),
        joint: null,
      };
      if (!placement) {
        let left = Infinity;
        for (let i = 0; i < mesh.length; i += 3)
          left = Math.min(left, mesh[i]!);
        created.position.x = freePlacementX(latest, data, created, left);
      }
      data.parts.push(created);
    });
    if (
      applied &&
      !part &&
      useWorkbench.getState().documentEpoch === documentEpoch
    )
      selectAssemblyEntity(id);
    return applied;
  } catch (error) {
    if (useWorkbench.getState().documentEpoch === documentEpoch)
      useWorkbench.setState({ error: message(error) });
    return false;
  } finally {
    usePartDrawing.setState({ working: false });
  }
}

export function editFeature(
  part: AssemblyPart,
  index: number,
  feature: SketchFeature,
) {
  return saveGeometry({
    part,
    features: part.features.map((item, i) => (i === index ? feature : item)),
  });
}
