import type { ListView, Task, TopicRow } from "./api.ts";

/** One line of a list's order: a task, or a topic. */
export type Row = { id: string; task: Task; topic?: undefined } | { id: string; topic: TopicRow; task?: undefined };

type Ordered = Pick<ListView, "order" | "open" | "topics">;
type IsHighlighted = (task: Task) => boolean;

/** A place in a list's order. */
export interface Place {
  /** The task or topic to go before, or null to go last. */
  beforeId: string | null;
  /** Set when a task must gain or lose its highlight to stand there. */
  circled?: boolean;
}

export function taskRow(task: Task): Row {
  return { id: task.id, task };
}

/** A list's open tasks and topics, in the order the service gave them. */
export function rowsOf(list: Ordered): Row[] {
  const rows = new Map<string, Row>([
    ...list.open.map((task) => [task.id, taskRow(task)] as const),
    ...list.topics.map((topic) => [topic.id, { id: topic.id, topic }] as const),
  ]);
  return list.order.flatMap((id) => rows.get(id) ?? []);
}

/** Rows in the order they are shown, highlighted tasks first. The clock can
 * highlight one before the service sends the new order. */
export function inShownOrder(rows: Row[], isHighlighted: IsHighlighted): Row[] {
  const lit = (row: Row) => Number(row.task !== undefined && isHighlighted(row.task));
  return [...rows].sort((a, b) => lit(b) - lit(a));
}

/** Where dropping a row beside another puts it, or null when it cannot go there,
 * such as beside a row of another list. Highlighted tasks always stay above the
 * rest, so crossing that line changes the highlight. A close deadline does not
 * allow that, and a topic has none. */
export function dropPlace(id: string, list: Ordered, nextTo: string, side: "before" | "after", isHighlighted: IsHighlighted): Place | null {
  const lit = ({ task }: Row) => task !== undefined && isHighlighted(task);
  const shown = inShownOrder(rowsOf(list), isHighlighted);
  const from = shown.findIndex((other) => other.id === id);
  const moved = shown[from];
  const others = shown.filter((other) => other.id !== id);
  const beside = others.findIndex((other) => other.id === nextTo);
  if (!moved || beside < 0) return null;
  const at = beside + (side === "after" ? 1 : 0);
  if (at === from) return null;
  const beforeId = others[at]?.id ?? null;
  const above = others.filter(lit).length;
  const circled = at === above ? lit(moved) : at < above;
  if (circled === lit(moved)) return { beforeId };
  return moved.task && isHighlighted({ ...moved.task, circled }) === circled ? { beforeId, circled } : null;
}

/** Where a one-step move would put a row, or undefined when it cannot go
 * further. Highlighted tasks always stay above the rest. */
export function stepTarget(id: string, list: Ordered, by: -1 | 1, isHighlighted: IsHighlighted): Place | undefined {
  const lit = ({ task }: Row) => task !== undefined && isHighlighted(task);
  const shown = inShownOrder(rowsOf(list), isHighlighted);
  const at = shown.findIndex((other) => other.id === id);
  const moved = shown[at];
  const neighbor = shown[at + by];
  if (!moved || !neighbor || lit(neighbor) !== lit(moved)) return undefined;
  return { beforeId: by === -1 ? neighbor.id : (shown[at + 2]?.id ?? null) };
}
