import type { Annual, Level, ListView, Task, TopicRow } from "./api.ts";
import { dateIn, dateLevel, levelOf } from "./labels.ts";

/** Tasks shown together from whatever lists they are in, with no order to change. */
export const UNORDERED: ListView = {
  home: { kind: "topic" },
  rev: "",
  order: [],
  open: [],
  topics: [],
  annual: [],
  dueSoon: [],
  waiting: [],
  completed: [],
};

/** One line of a list's order: a task, a topic, or a yearly date in Next. */
export type Row =
  | { id: string; task: Task; topic?: undefined; annual?: undefined }
  | { id: string; topic: TopicRow; task?: undefined; annual?: undefined }
  | { id: string; annual: Annual; task?: undefined; topic?: undefined };

type Ordered = Pick<ListView, "order" | "open" | "topics" | "annual">;

/** The level that orders a row, which a task and a yearly date also show. */
export type LevelOf = (row: Row) => Level;

/** A place in a list's order. */
export interface Place {
  /** The row to go before, or null to go last. */
  beforeId: string | null;
  /** Set when a task must get another level to stand there. */
  level?: Level;
}

/** The levels of rows as of `now`. */
export function levelsAt(now: number, zone: string): LevelOf {
  return ({ task, topic, annual }) => (task ? levelOf(task, now, zone) : (topic?.level ?? dateLevel(annual?.next, dateIn(now, zone))));
}

export function taskRow(task: Task): Row {
  return { id: task.id, task };
}

export function rowName({ task, topic, annual }: Row): string {
  return task?.text ?? topic?.name ?? annual?.name ?? "";
}

/** A list's open tasks, topics and yearly dates, in the order the service gave them. */
export function rowsOf(list: Ordered): Row[] {
  const rows = new Map<string, Row>([
    ...list.open.map((task) => [task.id, taskRow(task)] as const),
    ...list.topics.map((topic) => [topic.id, { id: topic.id, topic }] as const),
    ...list.annual.map((annual) => [annual.id, { id: annual.id, annual }] as const),
  ]);
  return list.order.flatMap((id) => rows.get(id) ?? []);
}

/** Rows in the order they are shown, highest level first. The clock can raise one
 * before the service sends the new order. */
export function inShownOrder(rows: Row[], levelOf: LevelOf): Row[] {
  return [...rows].sort((a, b) => levelOf(b) - levelOf(a));
}

/** Where dropping a row beside another puts it, or null when it cannot go there,
 * such as beside a row of another list. Higher levels always stay above lower ones,
 * so a place allows only the levels between its neighbors'. A task gets the nearest
 * of those, unless its deadline calls for a higher one. A yearly date keeps its level.
 * A topic goes anywhere and gives way to the others: the service adjusts its level. */
export function dropPlace(id: string, list: Ordered, nextTo: string, side: "before" | "after", levelOf: LevelOf): Place | null {
  const shown = inShownOrder(rowsOf(list), levelOf);
  const from = shown.findIndex((other) => other.id === id);
  const moved = shown[from];
  const others = shown.filter((other) => other.id !== id);
  const beside = others.findIndex((other) => other.id === nextTo);
  if (!moved || beside < 0) return null;
  const at = beside + (side === "after" ? 1 : 0);
  if (at === from) return null;
  const beforeId = others[at]?.id ?? null;
  if (moved.topic) return { beforeId };
  const above = others.slice(0, at).findLast(({ topic }) => !topic);
  const below = others.slice(at).find(({ topic }) => !topic);
  const highest = above ? levelOf(above) : 2;
  const lowest = below ? levelOf(below) : 0;
  const level = Math.min(Math.max(levelOf(moved), lowest), highest) as Level;
  if (level === levelOf(moved)) return { beforeId };
  return moved.task && levelOf(taskRow({ ...moved.task, level })) === level ? { beforeId, level } : null;
}

/** Where a one-step move would put a row, or undefined when it cannot go further.
 * Only a drop changes the level of a task. */
export function stepTarget(id: string, list: Ordered, by: -1 | 1, levelOf: LevelOf): Place | undefined {
  const shown = inShownOrder(rowsOf(list), levelOf);
  const at = shown.findIndex((other) => other.id === id);
  const neighbor = shown[at + by];
  const place = at < 0 || !neighbor ? null : dropPlace(id, list, neighbor.id, by === -1 ? "before" : "after", levelOf);
  return place && place.level === undefined ? place : undefined;
}
