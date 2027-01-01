import { useEffect, useLayoutEffect, useRef } from "react";

type Candidate = HTMLElement | null | undefined;

const CONTROL = "summary, input:not(:disabled), button:not(:disabled)";

/** Whether focus is nowhere, or on something no longer shown or usable. The
 * browser takes a moment to drop it from there. */
function isFocusLost(): boolean {
  const { activeElement } = document;
  return !activeElement || activeElement === document.body || !activeElement.checkVisibility() || activeElement.matches(":disabled");
}

/** The last dialog opened, which covers all else. */
export function topDialog(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("dialog")].at(-1);
}

/** The tab of the list on screen, which names it. */
export function openTab(): Candidate {
  return document.querySelector<HTMLElement>(".tabs [aria-current]");
}

/** The name of what is in front: the heading of that dialog, else the open tab. */
export function topName(): Candidate {
  return topDialog()?.querySelector<HTMLElement>("h2") ?? openTab();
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
    const top = topDialog();
    for (const next of candidates()) {
      if (!isFocusLost()) return;
      // WebKit would give focus to what a dialog covers.
      if (top && next && !top.contains(next)) continue;
      // A heading can take focus only with this.
      if (next && next.tabIndex < 0) next.tabIndex = -1;
      next?.focus({ preventScroll: true });
    }
  });
}

/** A task's rows, wherever the page shows them now. A task can be in two lists,
 * and all lists but one are hidden. */
export function rowControls(taskId: string, within: ParentNode = document): Candidate[] {
  return [...within.querySelectorAll(`[data-row="${CSS.escape(taskId)}"]`)].map((row) => row.querySelector<HTMLElement>("input:not(:disabled), button"));
}

/** When a list takes another's place on screen, focus that was lost moves to its tab. */
export function useFocusOnShown(tab: string) {
  const before = useRef(tab);
  useEffect(() => {
    if (before.current === tab) return;
    before.current = tab;
    restoreFocus(() => [openTab()]);
  }, [tab]);
}

/** What names a list or dialog, or nothing for a part of one. */
function nameOf(place: HTMLElement): Candidate {
  return place.matches(".card") ? openTab() : place.querySelector<HTMLElement>("h2");
}

/** Catches keyboard focus that a control takes with it as it goes away or is
 * disabled, wherever nothing closer says where it goes. It moves to what the
 * control was in: the first control left there, or the name of its list or dialog. */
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
    // So does what leaves a control that is still there, such as Done on a phone's keyboard.
    const left = ({ target }: FocusEvent) => {
      // By then, a control that is going away is gone.
      queueMicrotask(() => {
        const stays = target instanceof HTMLElement && target.isConnected && target.checkVisibility() && !target.matches(":disabled");
        if (stays && isFocusLost()) forget();
      });
    };
    const recover = () => {
      const around = path;
      const [used] = around;
      // Once an Undo is done, its message says where focus goes.
      if (!used || !isFocusLost() || around.some((near) => near.matches("[data-answering]"))) return;
      restoreFocus(() => [
        used,
        // The first control of the whole page is nowhere near.
        ...around.filter((near) => near.isConnected && near.id !== "root").map((near) => nameOf(near) ?? near.querySelector<HTMLElement>(CONTROL)),
        topName(),
      ]);
    };
    const changes = new MutationObserver(recover);
    changes.observe(document.body, { childList: true, subtree: true, attributeFilter: ["disabled"] });
    window.addEventListener("keydown", remember, true);
    window.addEventListener("keyup", remember, true);
    window.addEventListener("pointerdown", forget, true);
    window.addEventListener("focusout", left, true);
    return () => {
      changes.disconnect();
      window.removeEventListener("keydown", remember, true);
      window.removeEventListener("keyup", remember, true);
      window.removeEventListener("pointerdown", forget, true);
      window.removeEventListener("focusout", left, true);
    };
  }, []);
}

/** When this element goes away with focus inside, focus moves to `taskId`'s row,
 * in the same list if it is there, else to a neighbor in the same list, else to what is left of the links of an open
 * task, else to what names that list or dialog. */
export function useKeptFocus<T extends HTMLElement>(taskId?: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      const neighbors = [element.nextElementSibling, element.previousElementSibling];
      const around = element.closest<HTMLElement>(".card, dialog");
      const links = element.closest<HTMLElement>(".links");
      restoreFocus(() => [
        ...(taskId ? [...rowControls(taskId, around ?? document), ...rowControls(taskId)] : neighbors.map((near) => near?.querySelector<HTMLElement>(CONTROL))),
        links?.isConnected ? links.querySelector<HTMLElement>(CONTROL) : null,
        around && nameOf(around),
      ]);
    };
  }, [taskId]);
  return ref;
}
