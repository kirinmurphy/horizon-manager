import { expect, test } from "vitest";
import { leftToSave } from "./replaces.ts";

const edit = { type: "edit", taskId: "a", rev: 1 };

test("a newer edit takes the values it set out of an older one", () => {
  const older = { ...edit, text: "Old", project: "Office" };
  expect(leftToSave(older, { ...edit, rev: 2, text: "New" })).toEqual({ ...edit, project: "Office" });
  expect(leftToSave(older, { ...edit, rev: 2, text: "New", project: "" })).toBeNull();
  expect(leftToSave({ ...edit, text: "Old" }, { ...edit, project: "Office" })).toEqual({ ...edit, text: "Old" });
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
  // A birthday is sent whole, so a newer one does not say what the owner changed.
  const birthday = { type: "save_birthday", personId: "r", rev: 1, name: "Robin", month: 5, day: 6 };
  expect(leftToSave(birthday, { ...birthday, name: "Robin B.", day: 4 })).toBe(birthday);
});

test("a newer check-in date or wait replaces an older one", () => {
  const date = { type: "set_checkin", taskId: "a", conditionId: "c", rev: 1 };
  expect(leftToSave({ ...date, checkin: "2027-03-12" }, { ...date, rev: 2, checkin: "" })).toBeNull();
  const wait = { type: "set_delay", taskId: "a", linkId: "l", rev: 1 };
  expect(leftToSave({ ...wait, delay: { kind: "days", n: 1 } }, { ...wait, delay: { kind: "hours", n: 2 } })).toBeNull();
});

test("settings are replaced one by one", () => {
  const older = { type: "settings", settings: { todayDays: 2, weekDays: 9 } };
  expect(leftToSave(older, { type: "settings", settings: { todayDays: 3 } })).toEqual({ type: "settings", settings: { weekDays: 9 } });
  expect(leftToSave(older, { type: "settings", settings: { todayDays: 3, weekDays: 8 } })).toBeNull();
});

test("a contact's reminder switch and name are separate, and so are two new people", () => {
  const contact = { type: "save_contact", personId: "k", rev: 1 };
  const flag = { ...contact, flagged: true };
  expect(leftToSave(flag, { ...contact, name: "Kim B." })).toEqual(flag);
  expect(leftToSave(flag, { ...contact, flagged: false })).toBeNull();
  const lee = { type: "save_contact", name: "Lee" };
  expect(leftToSave(lee, { type: "save_contact", name: "Kim" })).toBe(lee);
});
