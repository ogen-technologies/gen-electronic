import { usePanes } from "../../apps/desktop/src/core/panes";
export { usePanes };
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import App from "../../apps/desktop/src/App";
import { ApplicationFrame } from "../../apps/desktop/src/ui/ApplicationFrame";
import { useWorkbench } from "../../apps/desktop/src/core/store";
import { useStudy } from "../../apps/desktop/src/features/studies/state";
import { usePreferences } from "../../apps/desktop/src/core/preferences";
import { useLaboratory } from "../../apps/desktop/src/features/simulation/state";
import { useAssistant } from "../../apps/desktop/src/features/assistant/state";
export { useAssistant };
export { conversationContext } from "../../apps/desktop/src/features/assistant/state";
import { RichText } from "../../apps/desktop/src/ui/RichText";
export function renderRichText(text: string) {
  return renderToString(createElement(RichText, { text }));
}
export { useWorkbench };
export { useStudy };
export { usePreferences } from "../../apps/desktop/src/core/preferences";
export { useLaboratory } from "../../apps/desktop/src/features/simulation/state";
export {
  executeStudy,
  proposeStudyPoint,
} from "../../apps/desktop/src/features/studies/state";
export {
  initialDraft,
  studyRequest,
  studyCsv,
} from "../../apps/desktop/src/features/studies/model";
export {
  duplicateSelection,
  rotateSelection,
  deleteSelection,
} from "../../apps/desktop/src/core/selection";
export function renderWorkbench() {
  // SSR uses the same authoritative state as an already bootstrapped client.
  const stores = [
    useWorkbench,
    useStudy, usePanes,
    usePreferences,
    useLaboratory,
    useAssistant,
  ];
  const snapshots = stores.map((store) => {
    const initial = store.getInitialState();
    const saved = { ...initial };
    Object.assign(initial, store.getState());
    return { initial, saved };
  });
  try {
    return renderToString(
      createElement(ApplicationFrame, null, createElement(App)),
    );
  } finally {
    for (const { initial, saved } of snapshots) Object.assign(initial, saved);
  }
}
