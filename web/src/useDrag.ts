import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Home, ListView, Task, TopicList, TopicRow } from "./api.ts";
import { isIn, parseHome } from "./labels.ts";
import { dropPlace, dropTopicPlace, type Place } from "./order.ts";

const START_PX = 6;
const SCROLL_EDGE_PX = 70;
/** The widest the moving copy of a row gets, so that it leaves its surroundings in view. */
const CARRIED_PX = 340;
const MARGIN_PX = 8;

/** What is dragged, and the list or topic it is dragged from. */
export type Dragged = { kind: "task"; task: Task; list: ListView } | { kind: "topic"; topic: TopicRow; list: ListView };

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
  isHighlighted: (task: Task) => boolean;
  onOrder: (task: Task, list: ListView, place: Place) => void;
  onLink: (task: Task, prereqId: string) => void;
  onHome: (task: Task, home: Home) => void;
  onTopicOrder: (topic: TopicRow, list: ListView, place: Place) => void;
  onTopicList: (topic: TopicRow, list: TopicList) => void;
}

/** Dragging with a mouse, pen or finger. Task rows carry data-task-id, and
 * data-ordered when their place can change. Topic rows carry data-topic-id. What
 * a task or topic can be dropped into carries data-drop-key. */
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
    const row = (event.target as HTMLElement).closest("[data-task-id], [data-topic-id]")?.getBoundingClientRect();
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
      const target = targetAt(e.clientX, e.clientY, dragged, pointerType === "mouse", latest.current.isHighlighted);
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

function targetAt(x: number, y: number, dragged: Dragged, canLink: boolean, isHighlighted: Drops["isHighlighted"]): DropTarget | null {
  const element = document.elementFromPoint(x, y);
  const key = element?.closest<HTMLElement>("[data-drop-key]")?.dataset.dropKey;
  if (dragged.kind === "topic") {
    const { topic, list } = dragged;
    const row = element?.closest<HTMLElement>("[data-topic-id]");
    const rowId = row?.dataset.topicId;
    if (rowId === topic.id) return null;
    if (row && rowId) {
      const side = depthIn(row, y) < 0.5 ? "before" : "after";
      const place = dropTopicPlace(topic, list.topics, rowId, side);
      return place && { kind: "order", nextTo: rowId, side, place };
    }
    return (key === "soon" || key === "eventually") && key !== topic.list ? { kind: "home", key } : null;
  }
  const { task, list } = dragged;
  const row = element?.closest<HTMLElement>("[data-task-id]");
  const rowId = row?.dataset.taskId;
  if (rowId === task.id) return null;
  if (row && rowId) {
    const depth = depthIn(row, y);
    if (canLink && depth > 0.25 && depth < 0.75) return { kind: "link", taskId: rowId };
    if (row.dataset.ordered === undefined || !list.open.some((other) => other.id === task.id)) return null;
    const side = depth < 0.5 ? "before" : "after";
    const place = dropPlace(task, list, rowId, side, isHighlighted);
    return place && { kind: "order", nextTo: rowId, side, place };
  }
  return key && !isIn(task, parseHome(key)) ? { kind: "home", key } : null;
}

/** How far down a row a point is, from 0 to 1. */
function depthIn(row: HTMLElement, y: number): number {
  const box = row.getBoundingClientRect();
  return (y - box.top) / box.height;
}

function drop({ dragged, target }: Dragging, drops: Drops) {
  if (!target) return;
  if (dragged.kind === "topic") {
    const { topic, list } = dragged;
    if (target.kind === "order") drops.onTopicOrder(topic, list, target.place);
    else if (target.kind === "home") drops.onTopicList(topic, target.key as TopicList);
    return;
  }
  const { task, list } = dragged;
  if (target.kind === "order") drops.onOrder(task, list, target.place);
  else if (target.kind === "link") drops.onLink(task, target.taskId);
  else drops.onHome(task, parseHome(target.key));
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
