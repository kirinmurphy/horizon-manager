import { createContext, useContext, type PointerEvent } from "react";
import type { CardRef, CardView, Task } from "./api.ts";
import type { DropTarget } from "./useTaskDrag.ts";

export type Overlay =
  | { kind: "task"; taskId: string }
  | { kind: "menu"; task: Task; card: CardView | null; start?: MenuStep }
  | { kind: "link"; task: Task; prereq: Task }
  | { kind: "review"; card: CardRef }
  | { kind: "people" }
  | { kind: "data" };

/** The part of a task's menu that is showing. */
export type MenuStep = "actions" | "move" | "move-date" | "follow-up" | "wait-task" | "wait-other";

export interface Navigation {
  open: (overlay: Overlay | null) => void;
  /** Call before waiting for the service. Opens or closes a dialog afterwards,
   * unless the owner went on to another one meanwhile. */
  opener: () => (overlay: Overlay | null) => void;
  /** Brings a card on screen, in the tab of its kind. */
  showCard: (card: CardRef) => void;
  drag: { taskId: string; target: DropTarget | null } | null;
  /** Shows messages in a dialog while it is on top: it covers everything else.
   * Returns how to stop. */
  addLayer: (layer: HTMLElement) => () => void;
  startDrag: (event: PointerEvent, task: Task, card: CardView) => void;
}

const NavigationContext = createContext<Navigation | null>(null);
export const NavigationProvider = NavigationContext.Provider;

export function useNavigation(): Navigation {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error("useNavigation needs a NavigationProvider");
  return navigation;
}
