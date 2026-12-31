import { expect, test } from "vitest";
import type { Task } from "./api.ts";
import cases from "./levels.cases.json";
import { blockerLabel, dateIn, dateLabel, dateLevel, dayLabel, dueOf, historyLabel, homeKey, isIn, levelOf, neededLabel, parseHome, versionLabel } from "./labels.ts";

const today = "2027-03-03"; // a Wednesday

test("dates are named relative to the planning date", () => {
  expect(dateLabel("2027-03-04", today)).toBe("Tomorrow");
  expect(dateLabel("2027-03-02", today)).toBe("Yesterday");
  expect(dateLabel("2027-03-12", today)).toBe("Fri, Mar 12");
  expect(dayLabel("2027-03-04", today)).toBe("tomorrow");
  expect(dayLabel("2027-03-06", today)).toBe("Saturday");
  expect(dayLabel("2027-03-12", today)).toBe("Mar 12");
});

test("a page address names a home and back", () => {
  const topic = { kind: "topic", topicId: "0190-a" } as const;
  expect(parseHome(homeKey(topic))).toEqual(topic);
  expect(homeKey(parseHome("soon"))).toBe("soon");
});

test("a task in Next from a topic is in both", () => {
  const topic = { kind: "topic", topicId: "a" } as const;
  const both = { ...task, home: topic, inNow: true };
  expect(isIn(both, { kind: "now" })).toBe(true);
  expect(isIn(both, topic)).toBe(true);
  expect(isIn(both, { kind: "topic", topicId: "b" })).toBe(false);
  expect(isIn({ ...both, inNow: false }, { kind: "now" })).toBe(false);
});

test("a waiting line names the prerequisite and its delay", () => {
  const link = { linkId: "l", prereqId: "p", text: "Measure the office", satisfied: false } as const;
  expect(blockerLabel(link, "UTC")).toBe("Waits for Measure the office");
  const after = (kind: "days" | "hours", n: number) => blockerLabel({ ...link, delay: { kind, n } }, "UTC");
  expect(after("days", 1)).toBe("Can start 1 day after Measure the office");
  expect(after("days", 10)).toBe("Can start 10 days after Measure the office");
  expect(after("days", 14)).toBe("Can start 2 weeks after Measure the office");
  expect(after("hours", 24)).toBe("Can start 24 hours after Measure the office");
});

const task: Task = { id: "1", rev: 1, text: "Send the form", home: { kind: "now" }, level: 0, status: "open" };
const NOON = Date.parse("2027-03-03T17:00:00Z"); // 12:00 in New York

function due(deadline: string, dueAt?: string, now = NOON) {
  return dueOf({ ...task, deadline, dueAt }, now, "America/New_York");
}

test("a deadline reads as time from now", () => {
  expect(dueOf(task, NOON, "UTC")).toBeNull();
  expect(due(today)).toMatchObject({ text: "Due today", near: true, urgent: false });
  expect(due("2027-03-04")).toMatchObject({ text: "Due tomorrow", near: false });
  expect(due("2027-03-05")?.text).toBe("Due Friday");
  expect(due("2027-03-09")?.text).toBe("Due Tuesday");
  expect(due("2027-03-10")?.text).toBe("Due Mar 10");
  expect(due("2028-01-02")?.text).toBe("Due Jan 2");
  expect(due("2028-03-10")?.text).toBe("Due Mar 10, 2028");
});

test("a deadline with a time counts down once it is near", () => {
  expect(due(today, "2027-03-03T23:00:00Z")).toMatchObject({ text: "Due in 6h", near: true, urgent: false });
  expect(due(today, "2027-03-03T18:20:00Z")?.text).toBe("Due in 1h 20m");
  expect(due(today, "2027-03-03T17:00:20Z")?.text).toBe("Due now");
  expect(due("2027-03-04", "2027-03-04T14:00:00Z")).toMatchObject({ text: "Due tomorrow", near: false });
  // Shortly before midnight, an hour just after it is close too.
  const late = Date.parse("2027-03-04T04:00:00Z");
  expect(due("2027-03-04", "2027-03-04T06:00:00Z", late)).toMatchObject({ text: "Due in 2h", near: true });
});

// The service puts lists in order by the same rule, so it is tested with the same cases.
test.each(cases)("the level of $name", ({ now, zone, deadline, owner, next, want }) => {
  const at = Date.parse(now);
  const day = dateIn(at, zone);
  const level = next ? dateLevel(next, day) : levelOf({ level: (owner ?? 0) as Task["level"], deadline }, day);
  expect(level).toBe(want);
});

test("a passed deadline is overdue, by the planning time zone", () => {
  expect(due(today, "2027-03-03T17:00:00Z")?.text).toBe("Due now");
  expect(due(today, "2027-03-03T16:15:00Z")).toMatchObject({ text: "Overdue by 45m", near: true, urgent: true });
  expect(due("2027-03-02")).toMatchObject({ text: "Overdue since yesterday", near: true, urgent: true });
  expect(due("2027-03-01")?.text).toBe("Overdue since Monday");
  // 02:00 in London is still the evening before in New York.
  expect(due(today, undefined, Date.parse("2027-03-04T02:00:00Z"))?.text).toBe("Due today");
});

test("a worked-out date names the task it comes from, with a short form that does not", () => {
  const needed = (date: string) => neededLabel({ ...task, needed: { date, forId: "2", forText: "Book flights" } }, today);
  expect(neededLabel({ ...task, deadline: today }, today)).toBeNull();
  expect(needed("2027-03-05")).toEqual({ text: "Due Friday for Book flights", short: "Due Friday", urgent: false });
  const waited = { ...task, needed: { date: "2027-03-10", forId: "2", forText: "Book flights", waitDays: 14 } };
  expect(neededLabel(waited, today)?.text).toBe("Due Mar 10, 2 weeks before Book flights");
  expect(needed(today)).toEqual({ text: "Due today for Book flights", short: "Due today", urgent: false });
  expect(needed("2027-03-02")).toEqual({ text: "Overdue since yesterday for Book flights", short: "Overdue since yesterday", urgent: true });
});

const entry = { seq: 1, at: "2027-03-03T17:00:00Z", planningDate: today, source: "owner" } as const;

test("history names lists, and topics by their current name", () => {
  const moved = { ...entry, action: "moved", from: "soon", to: "topic:a" };
  expect(historyLabel(moved, today, { a: "Brazil" })).toBe("Moved from Soon to Brazil");
  expect(historyLabel(moved, today, {})).toBe("Moved from Soon to a deleted topic");
  expect(historyLabel({ ...entry, action: "created", to: "now" }, today, {})).toBe("Created in Next");
  expect(historyLabel({ ...entry, action: "put_in_now", from: "topic:a", to: "topic:a" }, today, { a: "Brazil" })).toBe("Put in Next");
  expect(historyLabel({ ...entry, action: "left_now", from: "now", to: "soon" }, today, {})).toBe("Left Next because it has to wait");
  expect(historyLabel({ ...entry, action: "waits_later", from: "now", to: "eventually" }, today, {})).toBe("Followed what it waits for from Next to Eventually");
  expect(historyLabel({ ...entry, action: "edited", data: { fields: ["text", "note"] } }, today, {})).toBe("Edited the text and the note");
});

test("history from before the lists keeps its dated cards", () => {
  const from = (card: string) => historyLabel({ ...entry, action: "converted", from: card, to: "now" }, today, {});
  expect(from("day:2027-03-04")).toBe("Moved from its card to the new lists: from Tomorrow to Next");
  const dated = { ...entry, action: "converted", from: "day:2027-03-12", to: "soon", data: { deadline: "2027-03-12" } };
  expect(historyLabel(dated, today, {})).toBe("Moved from its card to the new lists: from Fri, Mar 12 to Soon, with that day as its deadline");
  const inBoth = { ...entry, action: "converted", from: "day:2027-03-04", to: "topic:a", data: { inNow: true } };
  expect(historyLabel(inBoth, today, { a: "Brazil" })).toBe("Moved from its card to the new lists: from Tomorrow to Brazil, and put in Next");
  expect(from("week:2027-03-01")).toBe("Moved from its card to the new lists: from the week of Mar 1, 2027 to Next");
  expect(from("month:2027-03-01")).toBe("Moved from its card to the new lists: from March 2027 to Next");
  expect(from("someday")).toBe("Moved from its card to the new lists: from Someday to Next");
});

test("a version is named with the day of its merge, by the planning time zone", () => {
  const label = (mergedAt: string, zone = "America/New_York") => versionLabel({ version: "0.2.0", mergedAt, development: false }, NOON, zone);
  expect(label("2027-03-03T15:00:00Z")).toBe("Version 0.2.0 · March 3");
  // 04:30 in London is still the evening before in New York.
  expect(label("2027-03-02T04:30:00Z")).toBe("Version 0.2.0 · March 1");
  expect(label("2027-03-02T04:30:00Z", "Europe/London")).toBe("Version 0.2.0 · March 2");
  expect(label("2027-03-02T05:30:00Z")).toBe("Version 0.2.0 · March 2");
});

test("a version has a year only when it was merged a year or more ago", () => {
  const label = (mergedAt: string) => versionLabel({ version: "0.2.0", mergedAt, development: false }, NOON, "UTC");
  expect(label("2026-03-04T12:00:00Z")).toBe("Version 0.2.0 · March 4");
  expect(label("2026-03-03T12:00:00Z")).toBe("Version 0.2.0 · March 3, 2026");
});

test("a development build has no date", () => {
  const build = { version: "0.2.0", mergedAt: "2027-03-03T15:00:00Z", development: true };
  expect(versionLabel(build, NOON, "UTC")).toBe("Development build of 0.2.0");
  expect(versionLabel({ version: "0.2.0", development: true }, NOON, "UTC")).toBe("Development build of 0.2.0");
});
