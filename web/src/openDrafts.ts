import { useEffect, type RefObject } from "react";

/** Counts the forms in a task's panel that hold something typed and not saved. */
export type OpenDrafts = RefObject<number>;

/** Counts a draft for as long as it is open. */
export function useOpenDraft(isOpen: boolean, openDrafts?: OpenDrafts) {
  useEffect(() => {
    if (!isOpen || !openDrafts) return;
    openDrafts.current++;
    return () => {
      openDrafts.current--;
    };
  }, [isOpen, openDrafts]);
}
