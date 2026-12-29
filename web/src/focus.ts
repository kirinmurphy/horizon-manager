import { useLayoutEffect, useRef } from "react";

type Candidate = HTMLElement | null | undefined;

const CONTROL = "summary, input:not(:disabled), button:not(:disabled)";

/** Gives keyboard focus to the first of these that can take it, if the page
 * just lost it. Focus that is somewhere useful stays there. */
export function restoreFocus(candidates: () => Candidate[]) {
  // Replacements exist only once the current update is fully in the page.
  requestAnimationFrame(() => {
    for (const next of candidates()) {
      if (document.activeElement !== document.body) return;
      if (next && !next.matches(CONTROL)) next.tabIndex = -1;
      next?.focus({ preventScroll: true });
    }
  });
}

/** A task's row, wherever the page shows it now. */
export function rowControl(taskId: string): Candidate {
  return document.querySelector<HTMLElement>(`[data-row="${CSS.escape(taskId)}"] :is(input, button)`);
}

/** When this element goes away with focus inside, focus moves to `taskId`'s row,
 * else to a neighbor in the same list, else to the heading above. */
export function useKeptFocus<T extends HTMLElement>(taskId?: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      const neighbors = [element.nextElementSibling, element.previousElementSibling];
      const heading = element.closest(".card, dialog")?.querySelector<HTMLElement>("h2");
      restoreFocus(() => [
        ...(taskId ? [rowControl(taskId)] : neighbors.map((near) => near?.querySelector<HTMLElement>(CONTROL))),
        heading,
      ]);
    };
  }, [taskId]);
  return ref;
}
