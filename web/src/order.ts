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

type Ordered = Pick<ListView, "order" | "open" | "topics" | "annual" | "dueSoon">;

const LEVELS: Level[] = [0, 1, 2];

/** The level that orders a row, which a task and a yearly date also show. */
export type LevelOf = (row: Row) => Level;

/** A place in a list's order. */
export interface Place {
  /** The row to go before, or null to go last. */
  beforeId: string | null;
  /** Set when a task must get another level to stand there, and always for a topic. */
  level?: Level;
}

/** The levels of rows as of `now`. */
export function levelsAt(now: number, zone: string): LevelOf {
  // Working out the day is slow, and a drag asks for the levels of a whole list at every move.
  const today = dateIn(now, zone);
  return ({ task, topic, annual }) => (task ? levelOf(task, today) : (topic?.level ?? dateLevel(annual?.next, today)));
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
 * A topic goes anywhere, and other rows never have to fit its level. */
export function dropPlace(id: string, list: Ordered, nextTo: string, side: "before" | "after", levelOf: LevelOf): Place | null {
  // Those shown only for their date take part too, although they have no place of their own.
  const shown = inShownOrder([...rowsOf(list), ...list.dueSoon.map(taskRow)], levelOf);
  const owned = (row: Row) => list.order.includes(row.id);
  const nextOwned = (rows: Row[]) => rows.find(owned)?.id ?? null;
  const from = shown.findIndex((other) => other.id === id);
  const moved = shown[from];
  const others = shown.filter((other) => other.id !== id);
  const beside = others.findIndex((other) => other.id === nextTo);
  const neighbor = others[beside];
  if (!moved || !neighbor || !owned(moved) || !(moved.topic || owned(neighbor))) return null;
  const at = beside + (side === "after" ? 1 : 0);
  if (at === from) return null;
  const above = others.slice(0, at);
  const aboveIt = above.findLast(({ topic }) => !topic);
  const belowIt = others.slice(at).find(({ topic }) => !topic);
  const highest = aboveIt ? levelOf(aboveIt) : 2;
  const lowest = belowIt ? levelOf(belowIt) : 0;
  const current = levelOf(moved);
  if (moved.topic) {
    // One that is put first stays first, whatever becomes urgent later.
    const beforeId = nextOwned(others.slice(at));
    if (at === 0) return { beforeId, level: 2 };
    // Of one level, those shown only for their date come last.
    const fits = LEVELS.filter((level) => level >= lowest && level <= highest && !above.some((row) => !owned(row) && levelOf(row) === level));
    const level = fits.sort((a, b) => Math.abs(a - current) - Math.abs(b - current))[0];
    return level === undefined ? null : { beforeId, level };
  }
  const level = Math.min(Math.max(current, lowest), highest) as Level;
  // It shows above those of its level that are here only for their date, so it goes
  // there. Any further down, it would take the topics in between along.
  const last = above.findIndex((row) => !owned(row) && levelOf(row) === level);
  const beforeId = nextOwned(others.slice(last < 0 ? at : last));
  if (level === current) return beforeId === nextOwned(shown.slice(from + 1)) ? null : { beforeId };
  return moved.task && levelOf(taskRow({ ...moved.task, level })) === level ? { beforeId, level } : null;
}

/** Where a one-step move would put a row, or undefined when it cannot go further.
 * Only a drop changes the level of a task. */
export function stepTarget(id: string, list: Ordered, by: -1 | 1, levelOf: LevelOf): Place | undefined {
  const shown = inShownOrder([...rowsOf(list), ...list.dueSoon.map(taskRow)], levelOf);
  const at = shown.findIndex((other) => other.id === id);
  const moved = shown[at];
  if (!moved) return undefined;
  const side = by === -1 ? "before" : "after";
  if (moved.topic) {
    // It steps over several at once when it cannot stand between them.
    const ahead = by === -1 ? shown.slice(0, at).reverse() : shown.slice(at + 1);
    for (const { id: next } of ahead) {
      const place = dropPlace(id, list, next, side, levelOf);
      if (place) return place;
    }
    return undefined;
  }
  const neighbor = shown[at + by];
  const place = neighbor && dropPlace(id, list, neighbor.id, side, levelOf);
  return place && place.level === undefined ? place : undefined;
}
