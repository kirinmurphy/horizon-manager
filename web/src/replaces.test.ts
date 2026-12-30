import { expect, test } from "vitest";
import { leftToSave } from "./replaces.ts";

const edit = { type: "edit", taskId: "a", rev: 1 };

test("a newer edit takes the values it set out of an older one", () => {
  const older = { ...edit, text: "Old", note: "Office" };
  expect(leftToSave(older, { ...edit, rev: 2, text: "New" })).toEqual({ ...edit, note: "Office" });
  expect(leftToSave(older, { ...edit, rev: 2, text: "New", note: "" })).toBeNull();
  expect(leftToSave({ ...edit, text: "Old" }, { ...edit, note: "Office" })).toEqual({ ...edit, text: "Old" });
});

test("an edit of something else leaves an older one as it is", () => {
  const older = { ...edit, text: "Old" };
  expect(leftToSave(older, { ...older, taskId: "b" })).toBe(older);
  const move = { ...edit, type: "move" };
  expect(leftToSave(move, move)).toBe(move);
  const date = { type: "set_checkin", taskId: "a", conditionId: "c", checkin: "2027-03-12" };
  expect(leftToSave(date, { ...date, conditionId: "d" })).toBe(date);
});

test("a value that was not changed again stays listed", () => {
  const older = { ...edit, deadline: "2027-03-20" };
  expect(leftToSave(older, { ...edit, deadlineTime: "09:00" })).toEqual(older);
  // A yearly date is sent whole, so a newer one does not say what the owner changed.
  const yearly = { type: "save_annual", annualId: "r", rev: 1, name: "Robin", month: 5, day: 6 };
  expect(leftToSave(yearly, { ...yearly, name: "Robin B.", day: 4 })).toBe(yearly);
});

test("a newer check-in date or wait replaces an older one", () => {
  const date = { type: "set_checkin", taskId: "a", conditionId: "c", rev: 1 };
  expect(leftToSave({ ...date, checkin: "2027-03-12" }, { ...date, rev: 2, checkin: "" })).toBeNull();
  const wait = { type: "set_delay", taskId: "a", linkId: "l", rev: 1 };
  expect(leftToSave({ ...wait, delay: { kind: "days", n: 1 } }, { ...wait, delay: { kind: "hours", n: 2 } })).toBeNull();
});

test("settings are replaced one by one", () => {
  const older = { type: "settings", settings: { dueSoonDays: 2, gapDays: 9 } };
  expect(leftToSave(older, { type: "settings", settings: { dueSoonDays: 3 } })).toEqual({ type: "settings", settings: { gapDays: 9 } });
  expect(leftToSave(older, { type: "settings", settings: { dueSoonDays: 3, gapDays: 8 } })).toBeNull();
});

test("a contact's reminder switch and name are separate, and so are two new people", () => {
  const contact = { type: "save_contact", personId: "k", rev: 1 };
  const flag = { ...contact, flagged: true };
  expect(leftToSave(flag, { ...contact, name: "Kim B." })).toEqual(flag);
  expect(leftToSave(flag, { ...contact, flagged: false })).toBeNull();
  const lee = { type: "save_contact", name: "Lee" };
  expect(leftToSave(lee, { type: "save_contact", name: "Kim" })).toBe(lee);
});

test("a newer name of a topic replaces an older one, but not another topic's", () => {
  const topic = { type: "save_topic", topicId: "t", rev: 1, name: "Brazil" };
  expect(leftToSave(topic, { ...topic, rev: 2, name: "Trip to Brazil" })).toBeNull();
  expect(leftToSave(topic, { ...topic, topicId: "u" })).toBe(topic);
  const added = { type: "save_topic", list: "soon", name: "Garden" } as const;
  expect(leftToSave(added, { ...added, name: "Taxes" })).toBe(added);
});
