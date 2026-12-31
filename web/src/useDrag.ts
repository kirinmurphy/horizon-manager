import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Annual, Home, ListKind, ListView, Task, TopicRow } from "./api.ts";
import { isIn, LIST_NAMES, parseHome } from "./labels.ts";
import { dropPlace, type LevelOf, type Place, type Row } from "./order.ts";

const START_PX = 6;
const SCROLL_EDGE_PX = 70;
/** The widest the moving copy of a row gets, so that it leaves its surroundings in view. */
const CARRIED_PX = 340;
const MARGIN_PX = 8;
const ROWS = "[data-task-id], [data-topic-id], [data-annual-id]";

/** What is dragged, and the list or topic it is dragged from. */
export interface Dragged {
  row: Row;
  list: ListView;
}

export type DropTarget =
  | { kind: "order"; nextTo: string; side: "before" | "after"; place: Place }
  | { kind: "link"; taskId: string }
  | { kind: "home"; key: string };

interface Dragging {
  dragged: Dragged;
  target: DropTarget | null;
  /** The width of the moving copy of the row. */
  width: number;
}

interface Drops {
  levelOf: LevelOf;
  onOrder: (task: Task, list: ListView, place: Place) => void;
  onLink: (task: Task, prereqId: string) => void;
  onHome: (task: Task, home: Home) => void;
  onTopicOrder: (topic: TopicRow, list: ListView, place: Place) => void;
  onTopicList: (topic: TopicRow, list: ListKind) => void;
  onAnnualOrder: (annual: Annual, list: ListView, place: Place) => void;
}

/** Dragging with a mouse, pen or finger. Task rows carry data-task-id, topic rows
 * data-topic-id, yearly dates data-annual-id, and all of them data-ordered when their
 * place can change. What a task or topic can be dropped into carries data-drop-key. */
export function useDrag(drops: Drops) {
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

  const start = (event: ReactPointerEvent, dragged: Dragged) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const { pointerId, clientX, clientY, pointerType } = event;
    let current: Dragging | null = null;
    const pressed = event.target as HTMLElement;
    const row = pressed.closest(ROWS)?.getBoundingClientRect();
    // An open topic scrolls by itself, over a page that must stay where it is.
    const scroller = pressed.closest("dialog") ?? window;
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
      if (e.clientY < SCROLL_EDGE_PX) scroller.scrollBy(0, -12);
      if (e.clientY > window.innerHeight - SCROLL_EDGE_PX) scroller.scrollBy(0, 12);
      const target = targetAt(e.clientX, e.clientY, dragged, pointerType === "mouse", latest.current.levelOf);
      if (current && JSON.stringify(current.target) === JSON.stringify(target)) return;
      current = { dragged, target, width };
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
      if (current) {
        // Only the drag ends, not the dialog it is in.
        e.preventDefault();
        window.addEventListener("pointerup", swallowClick, { capture: true, once: true });
      }
      finish();
    };

    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", finish);
    // Before anything that Escape would close.
    window.addEventListener("keydown", key, true);
    stop.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
    };
  };

  return { dragging, start, carriedRef };
}

function targetAt(x: number, y: number, { row, list }: Dragged, canLink: boolean, levelOf: LevelOf): DropTarget | null {
  const element = document.elementFromPoint(x, y);
  const over = element?.closest<HTMLElement>(ROWS);
  const { taskId, topicId, annualId, ordered } = over?.dataset ?? {};
  const overId = taskId ?? topicId ?? annualId;
  if (overId === row.id) return null;
  const key = element?.closest<HTMLElement>("[data-drop-key]")?.dataset.dropKey;
  const into: DropTarget | null = key && canGoInto(row, key) ? { kind: "home", key } : null;
  if (!over || !overId) return into;

  // The middle of a row takes a task in, or makes it wait. Beside the row is a place in the order.
  const depth = depthIn(over, y);
  if (row.task && depth > 0.25 && depth < 0.75) {
    if (topicId) return into;
    if (canLink && taskId) return { kind: "link", taskId };
  }
  const side = depth < 0.5 ? "before" : "after";
  const place = dropPlace(row.id, list, overId, side, levelOf);
  if (!place && (ordered === undefined || !list.order.includes(row.id))) return into;
  return place && { kind: "order", nextTo: overId, side, place };
}

function canGoInto(row: Row, key: string): boolean {
  if (row.task) return !isIn(row.task, parseHome(key));
  if (row.annual) return false;
  return key in LIST_NAMES && key !== row.topic.list;
}

/** How far down a row a point is, from 0 to 1. */
function depthIn(row: HTMLElement, y: number): number {
  const box = row.getBoundingClientRect();
  return (y - box.top) / box.height;
}

function drop({ dragged: { row, list }, target }: Dragging, drops: Drops) {
  if (!target) return;
  if (row.annual) {
    if (target.kind === "order") drops.onAnnualOrder(row.annual, list, target.place);
    return;
  }
  if (row.topic) {
    if (target.kind === "order") drops.onTopicOrder(row.topic, list, target.place);
    else if (target.kind === "home") drops.onTopicList(row.topic, target.key as ListKind);
    return;
  }
  if (target.kind === "order") drops.onOrder(row.task, list, target.place);
  else if (target.kind === "link") drops.onLink(row.task, target.taskId);
  else drops.onHome(row.task, parseHome(target.key));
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
