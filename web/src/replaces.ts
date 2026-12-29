import type { Command } from "./api.ts";

const EDITS = ["edit", "save_birthday", "save_contact", "settings"];

/** The values an edit sets, without what only identifies or confirms it. */
function valuesOf({ type: _, taskId, personId, rev, confirm, resolutions, settings, ...values }: Command): string[] {
  return Object.entries({ ...values, ...settings }).flatMap(([name, value]) => (value === undefined ? [] : name));
}

/** Tells whether a newer edit leaves nothing of an older one to save, so that
 * saving the older one afterwards would only put old values back. */
export function replaces(newer: Command, older: Command): boolean {
  if (!EDITS.includes(newer.type) || newer.type !== older.type) return false;
  if (newer.taskId !== older.taskId || newer.personId !== older.personId) return false;
  // New people have no ID yet, so two of them are not the same one.
  if (newer.type.startsWith("save_") && !newer.personId) return false;
  // A contact's reminder switch sends the saved name along, which is no rename.
  if ((newer.flagged === undefined) !== (older.flagged === undefined)) return false;
  const values = valuesOf(newer);
  return valuesOf(older).every((name) => values.includes(name));
}
