import { createContext, useContext, type PointerEvent } from "react";
import type { Annual, Home, ListKind, ListView, Task, TopicRow } from "./api.ts";
import type { Dragged, DropTarget } from "./useDrag.ts";

export type Overlay =
  /** `list` is the one it was opened from, where it can be put in order. */
  | { kind: "task"; taskId: string; list?: ListView; move?: boolean }
  | { kind: "link"; task: Task; prereq: Task }
  | { kind: "topic"; topic: TopicRow }
  | { kind: "annual"; annual: Annual }
  | { kind: "new-topic"; list: ListKind }
  | { kind: "archive" }
  | { kind: "data" };

export interface Navigation {
  open: (overlay: Overlay | null) => void;
  /** Call before waiting for the service. Opens or closes a dialog afterwards,
   * unless the owner went on to another one meanwhile. */
  opener: () => (overlay: Overlay | null) => void;
  /** Brings a list or a topic in use on screen. */
  showHome: (home: Home) => void;
  /** Opens a topic over its list, ready to add a task to it when `adding`. It may be
   * too new for the board at hand. */
  showTopic: (list: ListKind, id: string, adding?: boolean) => void;
  /** Opens a topic over whatever list is on screen. */
  popTopic: (id: string) => void;
  /** Opens a task with all it is linked to, over whatever list is on screen. */
  popLinked: (taskId: string) => void;
  /** What is being dragged, by the ID of its row. */
  drag: { id: string; target: DropTarget | null } | null;
  /** Shows messages in a dialog while it is on top: it covers everything else.
   * Returns how to stop. */
  addLayer: (layer: HTMLElement) => () => void;
  startDrag: (event: PointerEvent, dragged: Dragged) => void;
}

const NavigationContext = createContext<Navigation | null>(null);
export const NavigationProvider = NavigationContext.Provider;

export function useNavigation(): Navigation {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error("useNavigation needs a NavigationProvider");
  return navigation;
}
