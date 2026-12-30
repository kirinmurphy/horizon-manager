import type { Command } from "./api.ts";

/** Commands that set only what the owner changed, so that a later one makes the
 * same values of an earlier one outdated. A yearly date is always sent whole. */
const EDITS = ["edit", "save_topic", "save_contact", "settings", "set_checkin", "set_delay"];

/** What an edit is about, or how it is confirmed, rather than a value it sets. */
const NOT_VALUES = ["type", "taskId", "topicId", "annualId", "personId", "linkId", "conditionId", "rev", "confirm", "resolutions"];

const SUBJECT = ["taskId", "topicId", "annualId", "personId", "linkId", "conditionId"] as const;

/** What is left to save of an older edit once a newer one is saved, or null for
 * nothing. It keeps the list of unsaved changes free of values already replaced. */
export function leftToSave(older: Command, newer: Command): Command | null {
  if (!EDITS.includes(newer.type) || newer.type !== older.type) return older;
  if (SUBJECT.some((id) => newer[id] !== older[id])) return older;
  // New people and topics have no ID yet, so two of them are not the same one.
  if (newer.type === "save_contact" && !newer.personId) return older;
  if (newer.type === "save_topic" && !newer.topicId) return older;
  if (older.settings) {
    const settings = without(older.settings, Object.keys(newer.settings ?? {}));
    return Object.keys(settings).length > 0 ? { ...older, settings } : null;
  }
  const set = Object.keys(newer).filter((name) => newer[name as keyof Command] !== undefined && !NOT_VALUES.includes(name));
  const rest = without(older, set);
  return Object.keys(rest).every((name) => NOT_VALUES.includes(name)) ? null : (rest as Command);
}

function without<T extends object>(values: T, names: string[]): Partial<T> {
  return Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== undefined && !names.includes(name))) as Partial<T>;
}
