import type { ListView, Task, TopicRow } from "./api.ts";

/** A place in a list's order. */
export interface Place {
  /** The task or topic to go before, or null to go last. */
  beforeId: string | null;
  /** Set when a task must gain or lose its highlight to stand there. */
  circled?: boolean;
}

/** A list's open tasks in the order they are shown. The clock can highlight one
 * before the service sends the new order. */
export function inShownOrder(tasks: Task[], isHighlighted: (task: Task) => boolean): Task[] {
  return [...tasks].sort((a, b) => Number(isHighlighted(b)) - Number(isHighlighted(a)));
}

/** Where dropping a task beside another puts it, or null when it cannot go
 * there, such as beside a row of another list. Highlighted work always stays above the rest, so crossing that line
 * changes the highlight, which a close deadline does not allow. */
export function dropPlace(
  task: Task,
  list: Pick<ListView, "open">,
  nextTo: string,
  side: "before" | "after",
  isHighlighted: (task: Task) => boolean,
): Place | null {
  const shown = inShownOrder(list.open, isHighlighted);
  const others = shown.filter((other) => other.id !== task.id);
  const beside = others.findIndex((other) => other.id === nextTo);
  if (beside < 0) return null;
  const at = beside + (side === "after" ? 1 : 0);
  if (at === shown.findIndex((other) => other.id === task.id)) return null;
  const beforeId = others[at]?.id ?? null;
  const above = others.filter(isHighlighted).length;
  const circled = at === above ? isHighlighted(task) : at < above;
  if (circled === isHighlighted(task)) return { beforeId };
  return isHighlighted({ ...task, circled }) === circled ? { beforeId, circled } : null;
}

/** Where a one-step move would put a task, or undefined when it cannot go
 * further. Highlighted work always stays above the rest. */
export function stepTarget(
  task: Task,
  list: Pick<ListView, "open">,
  by: -1 | 1,
  isHighlighted: (task: Task) => boolean,
): Place | undefined {
  const shown = inShownOrder(list.open, isHighlighted);
  const neighbor = shown[shown.findIndex((other) => other.id === task.id) + by];
  if (!neighbor || isHighlighted(neighbor) !== isHighlighted(task)) return undefined;
  return stepIn(shown, task.id, by);
}

/** Where dropping a topic beside another puts it, or null when it is
 * there or the other is not in this list. */
export function dropTopicPlace(topic: TopicRow, topics: TopicRow[], nextTo: string, side: "before" | "after"): Place | null {
  const others = topics.filter((other) => other.id !== topic.id);
  const beside = others.findIndex((other) => other.id === nextTo);
  if (beside < 0) return null;
  const at = beside + (side === "after" ? 1 : 0);
  return at === topics.findIndex((other) => other.id === topic.id) ? null : { beforeId: others[at]?.id ?? null };
}

/** One step up or down in an order, or undefined at its end. */
export function stepIn(shown: { id: string }[], id: string, by: -1 | 1): Place | undefined {
  const at = shown.findIndex((other) => other.id === id);
  const neighbor = shown[at + by];
  if (at < 0 || !neighbor) return undefined;
  return { beforeId: by === -1 ? neighbor.id : (shown[at + 2]?.id ?? null) };
}
