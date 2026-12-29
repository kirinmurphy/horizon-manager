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

/** A task's rows, wherever the page shows them now. A week also shows the tasks
 * of its days, and a phone hides all cards but one. */
export function rowControls(taskId: string, within: ParentNode = document): Candidate[] {
  return [...within.querySelectorAll(`[data-row="${CSS.escape(taskId)}"]`)].map((row) => row.querySelector<HTMLElement>("input, button"));
}

/** When this element goes away with focus inside, focus moves to `taskId`'s row,
 * on the same card if it is there, else to a neighbor in the same list, else to the heading above. */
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
