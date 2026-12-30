import type { KeyboardEvent } from "react";

export function navigateTabs(event: KeyboardEvent<HTMLElement>) {
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]:not(:disabled)',
    ),
  );
  if (!buttons.length) return;
  const current = Math.max(
    0,
    buttons.indexOf(document.activeElement as HTMLButtonElement),
  );
  const next =
    event.key === "ArrowRight"
      ? (current + 1) % buttons.length
      : event.key === "ArrowLeft"
        ? (current + buttons.length - 1) % buttons.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : null;
  if (next !== null) {
    event.preventDefault();
    buttons[next]?.focus();
    buttons[next]?.click();
  }
}
