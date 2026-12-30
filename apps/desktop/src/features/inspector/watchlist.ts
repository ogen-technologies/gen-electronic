import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { useWorkbench } from "../../core/store";
import type { SelectionOption } from "./SelectionPicker";

const useLists = create<{ lists: Record<string, string[]> }>(() => ({
  lists: {},
}));
const empty: string[] = [];
useWorkbench.subscribe((next, prev) => {
  if (next.documentEpoch !== prev.documentEpoch)
    useLists.setState({ lists: {} });
});
export function useWatchlist(scope: string, options: SelectionOption[]) {
  const saved = useLists((s) => s.lists[scope] ?? empty);
  const allowed = useMemo(() => new Set(options.map((o) => o.id)), [options]);
  const write = (change: (ids: string[]) => string[]) =>
    useLists.setState((s) => ({
      lists: {
        ...s.lists,
        [scope]: change(s.lists[scope] ?? empty).filter((id) =>
          allowed.has(id),
        ),
      },
    }));
  useEffect(() => {
    if (saved.some((id) => !allowed.has(id))) write((ids) => ids);
  }, [allowed, saved]);
  return {
    saved,
    toggle: (id: string) =>
      write((ids) =>
        ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
      ),
    add: (ids: string[]) =>
      write((current) => [...new Set([...current, ...ids])]),
    clear: () => write(() => []),
  };
}
