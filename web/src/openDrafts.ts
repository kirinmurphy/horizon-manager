import { useEffect, type RefObject } from "react";

/** Counts the dates and waits in a task's details that are typed but not saved. */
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
