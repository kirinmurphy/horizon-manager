import { useEffect, useLayoutEffect, useRef } from "react";

type Candidate = HTMLElement | null | undefined;

const CONTROL = "summary, input:not(:disabled), button:not(:disabled)";

/** Whether focus is nowhere, or on something no longer shown or usable. The
 * browser takes a moment to drop it from there. */
function isFocusLost(): boolean {
  const { activeElement } = document;
  return !activeElement || activeElement === document.body || !activeElement.checkVisibility() || activeElement.matches(":disabled");
}

/** The heading of what is in front: the last dialog opened, else the list. */
export function topHeading(): Candidate {
  return [...document.querySelectorAll<HTMLElement>("dialog h2")].at(-1) ?? document.querySelector<HTMLElement>(".card.active h2");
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
      // A heading can take focus only with this.
      if (next && next.tabIndex < 0) next.tabIndex = -1;
      next?.focus({ preventScroll: true });
    }
  });
}

/** A task's rows, wherever the page shows them now. A task can be in two lists,
 * and all lists but one are hidden. */
export function rowControls(taskId: string, within: ParentNode = document): Candidate[] {
  return [...within.querySelectorAll(`[data-row="${CSS.escape(taskId)}"]`)].map((row) => row.querySelector<HTMLElement>("input, button"));
}

/** When a list takes another's place on screen, focus that was lost moves to the
 * new heading. */
export function useFocusOnShown(tab: string) {
  const before = useRef(tab);
  useEffect(() => {
    if (before.current === tab) return;
    before.current = tab;
    restoreFocus(() => [document.querySelector<HTMLElement>(".card.active h2")]);
  }, [tab]);
}

/** Catches keyboard focus that a control takes with it as it goes away or is
 * disabled, wherever nothing closer says where it goes. It moves to what the
 * control was in: the first control left there, or the heading of its list or dialog. */
export function useFocusRecovery() {
  useEffect(() => {
    /** What had focus at the last key, and all it was in, from the inside out. */
    let path: HTMLElement[] = [];
    const remember = () => {
      // The control can be gone before its key is let go.
      if (isFocusLost()) return;
      path = [];
      for (let at = document.activeElement; at instanceof HTMLElement && at !== document.body; at = at.parentElement) path.push(at);
    };
    // A click on nothing takes focus away on purpose.
    const forget = () => {
      path = [];
    };
    const recover = () => {
      const left = path;
      const [used] = left;
      // A message says itself where focus goes, once its Undo is done.
      if (!used || !isFocusLost() || left.some((near) => near.matches(".toast"))) return;
      restoreFocus(() => [
        used,
        ...left.filter((near) => near.isConnected).map((near) => near.querySelector<HTMLElement>("h2") ?? near.querySelector<HTMLElement>(CONTROL)),
        topHeading(),
      ]);
    };
    const changes = new MutationObserver(recover);
    changes.observe(document.body, { childList: true, subtree: true, attributeFilter: ["disabled"] });
    window.addEventListener("keydown", remember, true);
    window.addEventListener("keyup", remember, true);
    window.addEventListener("pointerdown", forget, true);
    return () => {
      changes.disconnect();
      window.removeEventListener("keydown", remember, true);
      window.removeEventListener("keyup", remember, true);
      window.removeEventListener("pointerdown", forget, true);
    };
  }, []);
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
