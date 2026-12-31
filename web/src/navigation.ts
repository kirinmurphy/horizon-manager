import { createContext, useContext, type PointerEvent } from "react";
import type { Annual, Home, ListView, Task, TopicList, TopicRow } from "./api.ts";
import type { Dragged, DropTarget } from "./useDrag.ts";

export type Overlay =
  | { kind: "task"; taskId: string }
  | { kind: "menu"; task: Task; list: ListView | null; start?: MenuStep }
  | { kind: "link"; task: Task; prereq: Task }
  | { kind: "topic"; topic: TopicRow }
  | { kind: "annual"; annual: Annual }
  | { kind: "new-topic"; list: TopicList }
  | { kind: "archive" }
  | { kind: "data" };

/** The part of a task's menu that is showing. */
export type MenuStep = "actions" | "move" | "topic" | "follow-up" | "wait-task" | "before" | "unlink";

export interface Navigation {
  open: (overlay: Overlay | null) => void;
  /** Call before waiting for the service. Opens or closes a dialog afterwards,
   * unless the owner went on to another one meanwhile. */
  opener: () => (overlay: Overlay | null) => void;
  /** Brings a list or a topic in use on screen. */
  showHome: (home: Home) => void;
  /** Opens a topic over its list. It may be too new for the board at hand. */
  showTopic: (list: TopicList, id: string) => void;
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
