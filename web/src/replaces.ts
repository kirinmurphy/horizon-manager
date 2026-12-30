import type { Command } from "./api.ts";

/** Commands that set values, so that a later one makes an earlier one outdated.
 * Moves and other steps are not among them: their label says what a retry does. */
const EDITS = ["edit", "save_birthday", "save_contact", "settings", "set_checkin", "set_delay"];

/** What an edit is about, or how it is confirmed, rather than a value it sets. */
const NOT_VALUES = ["type", "taskId", "personId", "linkId", "conditionId", "rev", "confirm", "resolutions"];

const SUBJECT = ["taskId", "personId", "linkId", "conditionId"] as const;

/** What is left to save of an older edit once a newer one is saved, or null for
 * nothing. Saving the rest later cannot put an old value back over a newer one. */
export function leftToSave(older: Command, newer: Command): Command | null {
  if (!EDITS.includes(newer.type) || newer.type !== older.type) return older;
  if (SUBJECT.some((id) => newer[id] !== older[id])) return older;
  // New people have no ID yet, so two of them are not the same one.
  if (newer.type.startsWith("save_") && !newer.personId) return older;
  if (older.settings) {
    const settings = without(older.settings, Object.keys(newer.settings ?? {}));
    return Object.keys(settings).length > 0 ? { ...older, settings } : null;
  }
  const set = Object.keys(newer).filter((name) => newer[name as keyof Command] !== undefined && !NOT_VALUES.includes(name));
  // A time belongs to its day, so a newer change of either is about both.
  if (set.includes("deadline") || set.includes("deadlineTime")) set.push("deadline", "deadlineTime");
  const rest = without(older, set);
  return Object.keys(rest).every((name) => NOT_VALUES.includes(name)) ? null : (rest as Command);
}

function without<T extends object>(values: T, names: string[]): Partial<T> {
  return Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== undefined && !names.includes(name))) as Partial<T>;
}
