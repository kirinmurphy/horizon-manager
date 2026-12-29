import type { Blocker, CardKind, CardRef, Delay, HistoryEvent, Task } from "./api.ts";

const DAY_MS = 86_400_000;

// Dates are calendar days, so they are handled in UTC to keep the device's own
// time zone out of them.
function parse(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function addDays(date: string, days: number): string {
  return new Date(parse(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function mondayOf(date: string): string {
  return addDays(date, -((parse(date).getUTCDay() + 6) % 7));
}

/** The date of the next Friday after `date`. */
export function nextFriday(date: string): string {
  return addDays(date, ((5 - parse(date).getUTCDay() + 6) % 7) + 1);
}

function format(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...options }).format(parse(date));
}

export function dateLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  const year = date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" as const };
  return format(date, { weekday: "short", month: "short", day: "numeric", ...year });
}

export function monthDay(month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return format(`2000-${pad(month)}-${pad(day)}`, { month: "long", day: "numeric" });
}

export function cardKey(card: CardRef): string {
  return card.kind === "someday" ? "someday" : `${card.kind}:${card.period}`;
}

/** The card of one kind that covers `date`. */
export function cardOn(kind: CardKind, date: string): CardRef {
  switch (kind) {
    case "someday":
      return { kind };
    case "day":
      return { kind, period: date };
    case "week":
      return { kind, period: mondayOf(date) };
    case "month":
      return { kind, period: `${date.slice(0, 7)}-01` };
  }
}

export function parseCard(key: string): CardRef {
  const [kind, period] = key.split(":");
  return { kind: kind as CardRef["kind"], period };
}

export function cardLabel(card: CardRef, today: string): string {
  const period = card.period ?? "";
  switch (card.kind) {
    case "someday":
      return "Someday";
    case "day":
      return dateLabel(period, today);
    case "week": {
      const current = mondayOf(today);
      if (period === current) return "This Week";
      if (period === addDays(current, 7)) return "Next Week";
      if (period === addDays(current, -7)) return "Last Week";
      return `Week of ${format(period, { month: "short", day: "numeric" })}`;
    }
    case "month":
      if (period.slice(0, 7) === today.slice(0, 7)) return "This Month";
      return format(period, { month: "long", year: "numeric" });
  }
}

/** The dates a card covers, shown under its name. */
export function cardDates(card: CardRef): string {
  const period = card.period ?? "";
  switch (card.kind) {
    case "someday":
      return "No date";
    case "day":
      return format(period, { weekday: "long", month: "long", day: "numeric" });
    case "week":
      return `${format(period, { month: "short", day: "numeric" })} – ${format(addDays(period, 6), { month: "short", day: "numeric" })}`;
    case "month":
      return format(period, { month: "long", year: "numeric" });
  }
}

/** The card one period earlier or later. */
export function stepCard(card: CardRef, by: 1 | -1): CardRef {
  const period = card.period ?? "";
  if (card.kind === "day") return { ...card, period: addDays(period, by) };
  if (card.kind === "week") return { ...card, period: addDays(period, 7 * by) };
  const date = parse(period);
  date.setUTCMonth(date.getUTCMonth() + by);
  return { ...card, period: date.toISOString().slice(0, 10) };
}

export function deadlineLabel(task: Task, today: string): string {
  const when = [dateLabel(task.deadline ?? "", today), task.deadlineTime].filter(Boolean).join(" ");
  switch (task.deadlineState) {
    case "overdue":
      return `Overdue: ${when}`;
    case "today":
      return task.deadlineTime ? `Due today ${task.deadlineTime}` : "Due today";
    case "conflict":
      return task.card.kind === "someday" ? `Due ${when}, with no day planned` : `Planned after its deadline: ${when}`;
    default:
      return `Due ${when}`;
  }
}

export function delayLabel(delay: Delay | undefined): string {
  if (!delay || delay.kind === "" || delay.n === 0) return "";
  if (delay.kind === "days" && delay.n === 1) return "the next day";
  const unit = delay.kind === "days" ? "day" : "hour";
  return `${delay.n} ${unit}${delay.n === 1 ? "" : "s"} later`;
}

export function instantLabel(instant: string, zone: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(
    new Date(instant),
  );
}

export function blockerLabel(blocker: Blocker, zone: string): string {
  if (blocker.kind === "external") return `Waiting for ${blocker.text}`;
  if (blocker.releaseAt) return `Ready ${instantLabel(blocker.releaseAt, zone)}, after ${blocker.text}`;
  const delay = delayLabel(blocker.delay);
  return `Waits for ${blocker.text}${delay && `, then ${delay}`}`;
}

const ACTIONS: Record<string, string> = {
  created: "Created",
  imported: "Imported from the earlier planner",
  edited: "Edited",
  deadline_changed: "Changed the deadline",
  completed: "Completed",
  completion_undone: "Undid the completion",
  reopened: "Reopened",
  moved: "Moved",
  deferred: "Deferred",
  deadline_moved: "Moved because of its deadline",
  carried_over: "Carried forward",
  reordered: "Reordered",
  marked: "Changed marks",
  review_prompted: "Asked whether this is still a priority",
  review_seen: "Saw the review question",
  reviewed: "Reviewed",
  linked: "Linked to a prerequisite",
  unlinked: "Removed a prerequisite link",
  delay_changed: "Changed a delay",
  delay_expired: "A delay ended",
  prerequisite_removed: "A prerequisite was removed",
  blocked: "Started waiting",
  unlocked: "Became available",
  kept_unscheduled: "Kept without a date",
  condition_added: "Started waiting on something outside Horizon",
  condition_resolved: "Marked an outside condition as met",
  condition_reopened: "Marked an outside condition as not met",
  checkin_due: "Check-in reminder",
  checkin_changed: "Changed a check-in",
  removed: "Removed",
  restored: "Restored",
};

export function historyLabel(event: HistoryEvent, today: string): string {
  let text = ACTIONS[event.action] ?? event.action;
  const from = event.from && cardLabel(parseCard(event.from), today);
  const to = event.to && cardLabel(parseCard(event.to), today);
  if (from && to && from !== to) text += ` from ${from} to ${to}`;
  else if (to) text += ` on ${to}`;
  if (event.action === "reviewed") text += `: ${String(event.data?.outcome)}`;
  if (event.action === "deadline_changed") {
    text += ` from ${String(event.data?.from || "none")} to ${String(event.data?.to || "none")}`;
  }
  return text;
}
