import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CardRef, CardView, Task } from "./api.ts";
import { cardKey, parseCard } from "./labels.ts";
import { dropPlace, type Place } from "./useTaskActions.ts";

const START_PX = 6;
const SCROLL_EDGE_PX = 70;
/** The widest the moving copy of a row gets, so that it leaves its surroundings in view. */
const CARRIED_PX = 340;
const MARGIN_PX = 8;

export type DropTarget =
  | { kind: "order"; nextTo: string; side: "before" | "after"; place: Place }
  | { kind: "link"; taskId: string }
  | { kind: "card"; key: string };

interface Dragging {
  task: Task;
  card: CardView;
  target: DropTarget | null;
  /** The width of the moving copy of the row. */
  width: number;
}

interface Drops {
  isHighlighted: (task: Task) => boolean;
  onOrder: (task: Task, card: CardView, place: Place) => void;
  onLink: (task: Task, prereqId: string) => void;
  onCard: (task: Task, card: CardRef) => void;
}

/** Dragging with a mouse, pen or finger. Rows carry data-task-id, and
 * data-ordered when their place can change; cards carry data-card-key. */
export function useTaskDrag(drops: Drops) {
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const latest = useRef(drops);
  const stop = useRef<(() => void) | null>(null);
  // The copy follows every movement, so it is placed without rendering again.
  const at = useRef({ x: 0, y: 0 });
  const copy = useRef<HTMLElement | null>(null);
  const follow = () => {
    if (copy.current) copy.current.style.translate = `${at.current.x}px ${at.current.y}px`;
  };
  const carriedRef = useCallback((element: HTMLElement | null) => {
    copy.current = element;
    follow();
  }, []);
  useEffect(() => {
    latest.current = drops;
  });
  useEffect(() => () => stop.current?.(), []);

  const start = (event: ReactPointerEvent, task: Task, card: CardView) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const { pointerId, clientX, clientY, pointerType } = event;
    let current: Dragging | null = null;
    const row = (event.target as HTMLElement).closest("[data-task-id]")?.getBoundingClientRect();
    const width = Math.min(row?.width ?? CARRIED_PX, CARRIED_PX);
    // Where in the copy the pointer holds it.
    const hold = { x: Math.min(clientX - (row?.left ?? clientX), width), y: clientY - (row?.top ?? clientY) };

    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!current && Math.hypot(e.clientX - clientX, e.clientY - clientY) < START_PX) return;
      e.preventDefault();
      // A finger holds a row by its end, so its text would leave a narrow screen.
      const right = window.innerWidth - width - MARGIN_PX;
      at.current = { x: Math.max(MARGIN_PX, Math.min(e.clientX - hold.x, right)), y: e.clientY - hold.y };
      follow();
      if (e.clientY < SCROLL_EDGE_PX) window.scrollBy(0, -12);
      if (e.clientY > window.innerHeight - SCROLL_EDGE_PX) window.scrollBy(0, 12);
      const target = targetAt(e.clientX, e.clientY, task, card, pointerType === "mouse", latest.current.isHighlighted);
      if (current && JSON.stringify(current.target) === JSON.stringify(target)) return;
      current = { task, card, target, width };
      setDragging(current);
    };
    const finish = () => {
      stop.current?.();
      setDragging(null);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const dropped = current;
      finish();
      if (!dropped) return;
      swallowClick();
      drop(dropped, latest.current);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (current) window.addEventListener("pointerup", swallowClick, { capture: true, once: true });
      finish();
    };

    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("keydown", key);
    stop.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("keydown", key);
      stop.current = null;
    };
  };

  return { dragging, start, carriedRef };
}

function targetAt(x: number, y: number, task: Task, from: CardView, canLink: boolean, isHighlighted: Drops["isHighlighted"]): DropTarget | null {
  const element = document.elementFromPoint(x, y);
  const row = element?.closest<HTMLElement>("[data-task-id]");
  const key = element?.closest<HTMLElement>("[data-card-key]")?.dataset.cardKey;
  const rowId = row?.dataset.taskId;
  const home = cardKey(from.card);
  // A week also shows tasks that belong to its days, which it cannot order.
  const own = cardKey(task.card);
  if (row && rowId === task.id) return null;
  if (row && rowId) {
    const box = row.getBoundingClientRect();
    const depth = (y - box.top) / box.height;
    if (canLink && depth > 0.25 && depth < 0.75) return { kind: "link", taskId: rowId };
    const reorders = key === home && own === home && row.dataset.ordered !== undefined && task.status === "open";
    if (reorders) {
      const side = depth < 0.5 ? "before" : "after";
      const place = dropPlace(task, from, rowId, side, isHighlighted);
      return place && { kind: "order", nextTo: rowId, side, place };
    }
  }
  return key && key !== home && key !== own ? { kind: "card", key } : null;
}

function drop({ task, card, target }: Dragging, drops: Drops) {
  switch (target?.kind) {
    case "order":
      drops.onOrder(task, card, target.place);
      return;
    case "link":
      drops.onLink(task, target.taskId);
      return;
    case "card":
      drops.onCard(task, parseCard(target.key));
  }
}

/** Ending a mouse drag on the row it began on also clicks it. */
function swallowClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.addEventListener("pointerdown", () => window.removeEventListener("click", swallow, { capture: true }), {
    capture: true,
    once: true,
  });
}
