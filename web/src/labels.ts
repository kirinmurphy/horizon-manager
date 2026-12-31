import type { Blocker, Board, Delay, Home, HistoryEvent, Level, ListKind, RunningVersion, Task, TopicRow } from "./api.ts";

const DAY_MS = 86_400_000;

// Dates are calendar days, so they are handled in UTC to keep the device's own
// time zone out of them.
function parse(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function addDays(date: string, days: number): string {
  return new Date(parse(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function format(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...options }).format(parse(date));
}

function daysFrom(today: string, date: string): number {
  return (parse(date).getTime() - parse(today).getTime()) / DAY_MS;
}

/** A year, for a date so far away that its month does not tell which one. */
function farYear(days: number): Intl.DateTimeFormatOptions {
  return Math.abs(days) < 365 ? {} : { year: "numeric" };
}

export function dateLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  return format(date, { weekday: "short", month: "short", day: "numeric", ...farYear(daysFrom(today, date)) });
}

export function monthDay(month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return format(`2000-${pad(month)}-${pad(day)}`, { month: "long", day: "numeric" });
}

export function monthName(month: number): string {
  return format(`2000-${String(month).padStart(2, "0")}-01`, { month: "short" });
}

export const LIST_NAMES: Record<ListKind, string> = { now: "Next", soon: "Soon", eventually: "Eventually" };

/** Names a home in the page, as history does. */
export function homeKey(home: Home): string {
  return home.kind === "topic" ? `topic:${home.topicId}` : home.kind;
}

export function parseHome(key: string): Home {
  const [kind, topicId] = key.split(":");
  return { kind: kind as Home["kind"], topicId };
}

/** Whether a task is shown in a list because the owner put it there. */
export function isIn(task: Task, home: Home): boolean {
  return homeKey(task.home) === homeKey(home) || (home.kind === "now" && task.inNow === true);
}

/** A list or a topic in use, by name. */
export function homeName(home: Home, board: Board): string {
  if (home.kind !== "topic") return LIST_NAMES[home.kind];
  return topicsOf(board).find((topic) => topic.id === home.topicId)?.name ?? "a topic";
}

export function topicsOf(board: Board): TopicRow[] {
  return board.lists.flatMap((list) => list.topics);
}

/** Whether a task is still to be done, now or once its waits are over. */
export function isActive({ status }: Task): boolean {
  return status === "open" || status === "waiting";
}

/** The links that hold a task up. */
export function inTheWay(task: Task): Blocker[] {
  return task.blockers?.filter((blocker) => !blocker.satisfied) ?? [];
}

/** The list or topic a task lives in. */
export function homeLabel(task: Task): string {
  return task.home.kind === "topic" ? (task.topic ?? "a topic") : LIST_NAMES[task.home.kind];
}

export interface Due {
  /** The deadline as time from now, such as "Due in 6h". */
  text: string;
  /** The deadline itself. */
  exact: string;
  /** Hours away, or past. */
  near: boolean;
  /** Past. */
  urgent: boolean;
}

const MINUTE_MS = 60_000;
const NEAR_MS = 12 * 60 * MINUTE_MS;

/** Describes a task's deadline as of `now`. It is worked out here, not by the
 * service, so that it stays right while the page is open and unable to refresh. */
export function dueOf(task: Task, now: number, zone: string): Due | null {
  if (!task.deadline) return null;
  const today = dateIn(now, zone);
  const days = daysFrom(today, task.deadline);
  const left = task.dueAt === undefined ? null : Date.parse(task.dueAt) - now;
  const exact = [`Deadline ${format(task.deadline, { weekday: "short", month: "short", day: "numeric", ...farYear(days) })}`, task.deadlineTime]
    .filter(Boolean)
    .join(" ");
  // The minute a deadline names is still in time.
  if (days < 0 || (left !== null && left <= -MINUTE_MS)) {
    const text = left !== null && left > -NEAR_MS ? `Overdue by ${duration(-left)}` : `Overdue since ${dayName(task.deadline, days)}`;
    return { text, exact, near: true, urgent: true };
  }
  const soon = left !== null && (days === 0 || left < NEAR_MS);
  const when = !soon ? dayName(task.deadline, days) : left < MINUTE_MS ? "now" : `in ${duration(left)}`;
  return { text: `Due ${when}`, exact, near: soon || days === 0, urgent: false };
}

/** A date worked out from a task that waits. The short form leaves out which one. */
export function neededLabel(task: Task, today: string): { text: string; short: string; urgent: boolean } | null {
  if (!task.needed) return null;
  const { date, forText, waitDays } = task.needed;
  const urgent = date < today;
  const short = `${urgent ? "Overdue since" : "Due"} ${dayLabel(date, today)}`;
  const text = waitDays && !urgent ? `${short}, ${span({ kind: "days", n: waitDays })} before ${forText}` : `${short} for ${forText}`;
  return { text, short, urgent };
}

export const LEVEL_NAMES: Record<Level, string> = { 0: "None", 1: "Priority", 2: "Urgent" };

/** The level that a date calls for. */
export function dateLevel(date: string | undefined, today: string): Level {
  if (!date) return 0;
  const days = daysFrom(today, date);
  return days <= 0 ? 2 : days === 1 ? 1 : 0;
}

/** The level a task is shown with: the owner's, or its deadline's when that is
 * higher. The service orders lists by the same rule. */
export function levelOf(task: Pick<Task, "level" | "deadline">, now: number, zone: string): Level {
  return Math.max(task.level, dateLevel(task.deadline, dateIn(now, zone))) as Level;
}

/** Whole hours once there are two or more, never more than is left. */
function duration(ms: number): string {
  const minutes = Math.ceil(ms / MINUTE_MS);
  if (minutes < 60) return `${minutes}m`;
  if (minutes >= 120) return `${Math.floor(minutes / 60)}h`;
  return minutes === 60 ? "1h" : `1h ${minutes - 60}m`;
}

/** A date within a sentence, such as "tomorrow", "Friday" or "Mar 10". */
export function dayLabel(date: string, today: string): string {
  return dayName(date, daysFrom(today, date));
}

/** A date within a sentence, by its weekday when that is less than a week away. */
function dayName(date: string, days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  if (Math.abs(days) < 7) return format(date, { weekday: "long" });
  return format(date, { month: "short", day: "numeric", ...farYear(days) });
}

/** The calendar day of an instant in a time zone. */
export function dateIn(instant: number, zone: string): string {
  // Swedish writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" }).format(instant);
}

/** A length of time in words, in weeks when it is whole weeks. */
function span({ kind, n }: Delay): string {
  const [count, unit] = kind === "hours" ? [n, "hour"] : n % 7 === 0 ? [n / 7, "week"] : [n, "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function delayLabel(delay: Delay | undefined): string {
  return delay?.n ? span(delay) : "";
}

export function instantLabel(instant: string, zone: string): string {
  const at = new Date(instant);
  const year = farYear((at.getTime() - Date.now()) / DAY_MS);
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...year, timeZone: zone }).format(at);
}

/** Names a build, with the day it was merged. The day is written out, never as
 * "today" or a weekday. */
export function versionLabel({ version, mergedAt, development }: RunningVersion, now: number, zone: string): string {
  if (development || !mergedAt) return `Development build of ${version}`;
  const day = dateIn(Date.parse(mergedAt), zone);
  return `Version ${version} · ${format(day, { month: "long", day: "numeric", ...farYear(daysFrom(dateIn(now, zone), day)) })}`;
}

export function blockerLabel(blocker: Blocker, zone: string): string {
  if (blocker.asks) return `Did “${blocker.text}” come through?`;
  if (blocker.asksAt) return `Waits after ${blocker.text}. Horizon asks ${instantLabel(blocker.asksAt, zone)}`;
  const delay = delayLabel(blocker.delay);
  return delay ? `Can start ${delay} after ${blocker.text}` : `Waits for ${blocker.text}`;
}

/** Every action that history can hold, with those of earlier versions. */
const ACTIONS: Record<string, string> = {
  created: "Created",
  imported: "Imported from the earlier planner",
  edited: "Edited",
  deadline_changed: "Changed the deadline",
  completed: "Completed",
  completion_undone: "Undid the completion",
  reopened: "Reopened",
  converted: "Moved from its card to the new lists:",
  moved: "Moved",
  joined_topic: "Joined the tasks it is linked to:",
  put_in_now: "Put in Next",
  taken_from_now: "Taken out of Next",
  left_now: "Left Next because it has to wait",
  waits_later: "Followed what it waits for",
  move_undone: "Undid the move",
  deferred: "Deferred",
  deadline_moved: "Moved because of its deadline",
  carried_over: "Carried forward",
  reordered: "Reordered",
  marked: "Changed the highlight",
  review_prompted: "Asked whether this is still a priority",
  review_seen: "Saw the review question",
  reviewed: "Reviewed",
  linked: "Linked to a prerequisite",
  unlinked: "Removed a prerequisite link",
  delay_changed: "Changed a delay",
  delay_expired: "A delay ended",
  wait_ended: "Said that a wait is over",
  wait_end_undone: "Undid ending a wait",
  more_time: "Gave a wait more time",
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

/** The owner's name for each field of an edit. */
const FIELDS: Record<string, string> = { text: "the text", note: "the note", project: "the project" };

/** `topics` holds the current names of the topics that history knows by ID. */
export function historyLabel(event: HistoryEvent, today: string, topics: Record<string, string>): string {
  let text = ACTIONS[event.action] ?? event.action;
  const from = event.from && placeLabel(event.from, today, topics);
  const to = event.to && placeLabel(event.to, today, topics);
  if (event.action === "left_now") return text;
  if (from && to && from !== to) text += ` from ${from} to ${to}`;
  else if (to && !from) text += ` in ${to}`;
  if (event.action === "reviewed") text += `: ${String(event.data?.outcome)}`;
  if (event.action === "edited" && Array.isArray(event.data?.fields)) {
    text += ` ${event.data.fields.map((field) => FIELDS[String(field)] ?? String(field)).join(" and ")}`;
  }
  if (event.action === "converted" && event.data?.inNow) text += ", and put in Next";
  if (event.action === "converted" && event.data?.deadline) text += ", with that day as its deadline";
  if (event.action === "deadline_changed") {
    text += ` from ${String(event.data?.from || "none")} to ${String(event.data?.to || "none")}`;
  }
  return text;
}

/** Names a place in history: a list, a topic, or a dated card of an earlier version. */
function placeLabel(place: string, today: string, topics: Record<string, string>): string {
  const [kind = "", detail = ""] = place.split(":");
  switch (kind) {
    case "topic":
      return topics[detail] ?? "a deleted topic";
    case "someday":
      return "Someday";
    case "day":
      return dateLabel(detail, today);
    case "week":
      return `the week of ${format(detail, { month: "short", day: "numeric", year: "numeric" })}`;
    case "month":
      return format(detail, { month: "long", year: "numeric" });
    default:
      return LIST_NAMES[kind as ListKind] ?? place;
  }
}
