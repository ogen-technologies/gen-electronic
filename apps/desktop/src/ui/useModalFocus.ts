import { useEffect, type RefObject } from "react";

function reachable(root: HTMLElement) {
  return [
    ...root.querySelectorAll<HTMLElement>(
      "button:not([disabled]),input:not([disabled]):not([type=hidden]),textarea:not([disabled]),select:not([disabled]),summary,a[href],[tabindex]",
    ),
  ].filter((element) => {
    if (element.tabIndex < 0 || element.closest("[hidden],[inert]"))
      return false;
    for (
      let parent = element.parentElement;
      parent && parent !== root;
      parent = parent.parentElement
    ) {
      if (
        parent instanceof HTMLDetailsElement &&
        !parent.open &&
        !parent.querySelector(":scope > summary")?.contains(element)
      )
        return false;
    }
    return (
      element.checkVisibility({ visibilityProperty: true }) &&
      element.getClientRects().length > 0
    );
  });
}

/** Inert siblings, not ancestors; preserve the separate native window controls. */
export function useModalFocus(
  ref: RefObject<HTMLDivElement | null>,
  dismiss: () => void,
) {
  useEffect(() => {
    const modal = ref.current;
    if (!modal) return;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const inerted = new Map<HTMLElement, boolean>();
    const isolate = (element: HTMLElement) => {
      if (!inerted.has(element)) inerted.set(element, element.inert);
      element.inert = true;
    };
    let branch: HTMLElement | null = modal.closest(".modal-backdrop");
    while (branch && branch !== document.body) {
      const parent: HTMLElement | null = branch.parentElement;
      if (!parent) break;
      for (const child of parent.children) {
        if (!(child instanceof HTMLElement) || child === branch) continue;
        if (child.classList.contains("app-header")) {
          for (const action of child.children)
            if (
              action instanceof HTMLElement &&
              !action.classList.contains("window-controls")
            )
              isolate(action);
        } else isolate(child);
      }
      branch = parent;
    }
    const entry = modal.querySelector<HTMLInputElement>(
      "input[data-initial-focus]",
    );
    if (entry) {
      entry.focus();
      entry.select();
    } else {
      modal.querySelector<HTMLElement>("h2")?.focus();
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
        return;
      }
      if (event.key !== "Tab") return;
      const targets = reachable(modal);
      const first = targets[0],
        last = targets.at(-1);
      if (!first) {
        event.preventDefault();
        modal.focus();
        return;
      }
      const index = targets.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (index < 0 || index === targets.length - 1)
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      inerted.forEach((value, element) => {
        element.inert = value;
      });
      const collapsed = previous?.closest("details:not([open])");
      const target =
        collapsed?.querySelector<HTMLElement>("summary") ?? previous;
      if (target?.isConnected) target.focus();
    };
  }, [ref, dismiss]);
}
