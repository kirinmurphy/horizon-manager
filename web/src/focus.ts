import { useEffect, useLayoutEffect, useRef } from "react";

type Candidate = HTMLElement | null | undefined;

const CONTROL = "summary, input:not(:disabled), button:not(:disabled)";

/** Whether focus is nowhere, or on something no longer shown. The browser takes
 * a moment to drop it from there. */
function isFocusLost(): boolean {
  const { activeElement } = document;
  return !activeElement || activeElement === document.body || !activeElement.checkVisibility();
}

/** How many keys and pointers have been pressed. */
let presses = 0;
/** That count when focus was last to be restored. */
let restoredAt = 0;
for (const type of ["keydown", "pointerdown"]) {
  globalThis.addEventListener?.(type, () => presses++, { capture: true, passive: true });
}

/** Gives keyboard focus to the first of these that can take it, if the page
 * just lost it. Focus that is somewhere useful stays there. */
export function restoreFocus(candidates: () => Candidate[]) {
  const askedAt = (restoredAt = presses);
  // Replacements exist only once the current update is fully in the page.
  requestAnimationFrame(() => {
    // On a busy computer, what the owner did next can have asked too. Its answer counts.
    if (askedAt < restoredAt) return;
    for (const next of candidates()) {
      if (!isFocusLost()) return;
      if (next && !next.matches(CONTROL)) next.tabIndex = -1;
      next?.focus({ preventScroll: true });
    }
  });
}

/** A task's rows, wherever the page shows them now. A task can be in two lists,
 * and all lists but one are hidden. */
export function rowControls(taskId: string, within: ParentNode = document): Candidate[] {
  return [...within.querySelectorAll(`[data-row="${CSS.escape(taskId)}"]`)].map((row) => row.querySelector<HTMLElement>("input, button"));
}

/** When a list or an open topic takes another's place on screen, focus that was
 * lost moves to the row of the topic just left, else to the new heading. */
export function useFocusOnShown(tab: string, topicId: string | null) {
  const before = useRef({ tab, topicId });
  useEffect(() => {
    const left = before.current;
    before.current = { tab, topicId };
    if (left.tab === tab && left.topicId === topicId) return;
    const row = left.tab === tab && !topicId && left.topicId ? rowControls(left.topicId) : [];
    restoreFocus(() => [...row, document.querySelector<HTMLElement>(".card.active h2")]);
  }, [tab, topicId]);
}

/** When this element goes away with focus inside, focus moves to `taskId`'s row,
 * in the same list if it is there, else to a neighbor in the same list, else to the heading above. */
export function useKeptFocus<T extends HTMLElement>(taskId?: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      const neighbors = [element.nextElementSibling, element.previousElementSibling];
      const around = element.closest(".card, dialog");
      const heading = around?.querySelector<HTMLElement>("h2");
      restoreFocus(() => [
        ...(taskId ? [...rowControls(taskId, around ?? document), ...rowControls(taskId)] : neighbors.map((near) => near?.querySelector<HTMLElement>(CONTROL))),
        heading,
      ]);
    };
  }, [taskId]);
  return ref;
}
