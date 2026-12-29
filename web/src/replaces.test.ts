import { expect, test } from "vitest";
import { replaces } from "./replaces.ts";

test("a newer edit replaces an older one only when it covers all of it", () => {
  const edit = { type: "edit", taskId: "a", rev: 1 };
  expect(replaces({ ...edit, rev: 2, text: "New", project: "Office" }, { ...edit, text: "Old" })).toBe(true);
  expect(replaces({ ...edit, project: "Office" }, { ...edit, text: "Old" })).toBe(false);
  expect(replaces({ ...edit, text: "New" }, { ...edit, taskId: "b", text: "Old" })).toBe(false);
  expect(replaces({ ...edit, type: "move" }, { ...edit, type: "move" })).toBe(false);

  const settings = { type: "settings" };
  expect(replaces({ ...settings, settings: { todayDays: 3 } }, { ...settings, settings: { todayDays: 2 } })).toBe(true);
  expect(replaces({ ...settings, settings: { todayDays: 3 } }, { ...settings, settings: { weekDays: 9 } })).toBe(false);
});

test("a contact's reminder switch does not replace a rename, nor one new person another", () => {
  const contact = { type: "save_contact", personId: "k", rev: 1 };
  expect(replaces({ ...contact, name: "Kim C." }, { ...contact, name: "Kim B." })).toBe(true);
  expect(replaces({ ...contact, name: "Kim", flagged: true }, { ...contact, name: "Kim B." })).toBe(false);
  expect(replaces({ type: "save_contact", name: "Lee" }, { type: "save_contact", name: "Kim" })).toBe(false);
});
