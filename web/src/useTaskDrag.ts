import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CardRef, CardView, Task } from "./api.ts";
import { cardKey, parseCard } from "./labels.ts";

const START_PX = 6;
const SCROLL_EDGE_PX = 70;

export type DropTarget =
  | { kind: "order"; nextTo: string; side: "before" | "after" }
  | { kind: "link"; taskId: string }
  | { kind: "card"; key: string };

interface Dragging {
  task: Task;
  card: CardView;
  target: DropTarget | null;
}

interface Drops {
  /** `beforeId` is null when the task goes last. */
  onOrder: (task: Task, card: CardView, beforeId: string | null) => void;
  onLink: (task: Task, prereqId: string) => void;
  onCard: (task: Task, card: CardRef) => void;
}

/** Dragging with a mouse, pen or finger. Rows carry data-task-id, and
 * data-ordered when their place can change; cards carry data-card-key. */
export function useTaskDrag(drops: Drops) {
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const latest = useRef(drops);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = drops;
  });
  useEffect(() => () => stop.current?.(), []);

  const start = (event: ReactPointerEvent, task: Task, card: CardView) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const { pointerId, clientX, clientY, pointerType } = event;
    let current: Dragging | null = null;

    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!current && Math.hypot(e.clientX - clientX, e.clientY - clientY) < START_PX) return;
      e.preventDefault();
      if (e.clientY < SCROLL_EDGE_PX) window.scrollBy(0, -12);
      if (e.clientY > window.innerHeight - SCROLL_EDGE_PX) window.scrollBy(0, 12);
      const target = targetAt(e.clientX, e.clientY, task, card, pointerType === "mouse");
      if (current && JSON.stringify(current.target) === JSON.stringify(target)) return;
      current = { task, card, target };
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
      if (e.key === "Escape") finish();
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

  return { dragging, start };
}

function targetAt(x: number, y: number, task: Task, from: CardView, canLink: boolean): DropTarget | null {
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
    if (reorders) return { kind: "order", nextTo: rowId, side: depth < 0.5 ? "before" : "after" };
  }
  return key && key !== home && key !== own ? { kind: "card", key } : null;
}

function drop({ task, card, target }: Dragging, drops: Drops) {
  switch (target?.kind) {
    case "order": {
      const others = card.open.filter((other) => other.id !== task.id);
      const at = others.findIndex((other) => other.id === target.nextTo) + (target.side === "after" ? 1 : 0);
      if (at !== card.open.findIndex((other) => other.id === task.id)) {
        drops.onOrder(task, card, others[at]?.id ?? null);
      }
      return;
    }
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
