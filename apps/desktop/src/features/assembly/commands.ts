import type {
  MachineAssembly,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
import { useWorkbench } from "../../core/store";
import { assembly } from "./document";
export function change(fn: (a: MachineAssembly, p: ProjectSnapshot) => void) {
  const state = useWorkbench.getState(),
    epoch = state.documentEpoch,
    active = state.session?.project.assembly?.active;
  return state.command((p) => {
    if (
      useWorkbench.getState().documentEpoch !== epoch ||
      p.assembly?.active !== active
    )
      throw Error("Le contexte de carte a changé.");
    const a = structuredClone(assembly(p));
    fn(a, p);
    return [{ type: "setAssembly", assembly: a }];
  });
}
