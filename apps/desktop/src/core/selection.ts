import { useWorkbench } from "./store";
export async function duplicateSelection() {
  const state = useWorkbench.getState();
  if (!state.session || !state.selection.length || state.pending || state.busy)
    return;
  const ids = new Set(state.session.project.components.map((c) => c.id));
  await state.command([
    { type: "duplicateSelection", ids: state.selection, dx: 10, dy: 10 },
  ]);
  const added =
    useWorkbench
      .getState()
      .session?.project.components.filter((c) => !ids.has(c.id))
      .map((c) => c.id) ?? [];
  if (added.length)
    useWorkbench.setState({ selection: added, selected: added.at(-1)! });
}
export function deleteSelection() {
  const s = useWorkbench.getState();
  if (s.selection.length)
    void s.command([{ type: "deleteSelection", ids: s.selection }]);
}
export function rotateSelection() {
  const s = useWorkbench.getState();
  if (s.selection.length)
    void s.command([
      {
        type: "rotateSelection",
        ids: s.selection,
        schematic: s.view === "schematic",
      },
    ]);
}
