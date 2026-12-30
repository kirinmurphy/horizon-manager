import { expect, test } from "vitest";
import type { Task } from "./api.ts";
import { blockerLabel, dateLabel, dayLabel, dueOf, historyLabel, homeKey, isIn, neededLabel, nextFriday, parseHome } from "./labels.ts";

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

test("a task in Now from a topic is in both", () => {
  const topic = { kind: "topic", topicId: "a" } as const;
  const both = { ...task, home: topic, inNow: true };
  expect(isIn(both, { kind: "now" })).toBe(true);
  expect(isIn(both, topic)).toBe(true);
  expect(isIn(both, { kind: "topic", topicId: "b" })).toBe(false);
  expect(isIn({ ...both, inNow: false }, { kind: "now" })).toBe(false);
});

test("the suggested check-in is the next Friday, never today", () => {
  expect(nextFriday(today)).toBe("2027-03-05");
  expect(nextFriday("2027-03-05")).toBe("2027-03-12");
  expect(nextFriday("2027-03-06")).toBe("2027-03-12");
});

test("a waiting line names the prerequisite and its delay", () => {
  const link = { kind: "task", text: "Measure the office", satisfied: false } as const;
  expect(blockerLabel(link, "UTC")).toBe("Waits for Measure the office");
  expect(blockerLabel({ ...link, delay: { kind: "days", n: 1 } }, "UTC")).toBe(
    "Waits for Measure the office, then the next day",
  );
  expect(blockerLabel({ kind: "external", text: "the estimate", satisfied: false }, "UTC")).toBe(
    "Waiting for the estimate",
  );
});

const task: Task = { id: "1", rev: 1, text: "Send the form", home: { kind: "now" }, circled: false, status: "open" };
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
  expect(due("2028-01-02")?.text).toBe("Due Jan 2, 2028");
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
  expect(needed(today)).toEqual({ text: "Due today for Book flights", short: "Due today", urgent: false });
  expect(needed("2027-03-02")).toEqual({ text: "Overdue since yesterday for Book flights", short: "Overdue since yesterday", urgent: true });
});

const entry = { seq: 1, at: "2027-03-03T17:00:00Z", planningDate: today, source: "owner" } as const;

test("history names lists, and topics by their current name", () => {
  const moved = { ...entry, action: "moved", from: "soon", to: "topic:a" };
  expect(historyLabel(moved, today, { a: "Brazil" })).toBe("Moved from Soon to Brazil");
  expect(historyLabel(moved, today, {})).toBe("Moved from Soon to a deleted topic");
  expect(historyLabel({ ...entry, action: "created", to: "now" }, today, {})).toBe("Created in Now");
  expect(historyLabel({ ...entry, action: "put_in_now", from: "topic:a", to: "topic:a" }, today, { a: "Brazil" })).toBe("Put in Now");
  expect(historyLabel({ ...entry, action: "left_now", from: "now", to: "soon" }, today, {})).toBe("Left Now because it has to wait");
  expect(historyLabel({ ...entry, action: "edited", data: { fields: ["text", "note"] } }, today, {})).toBe("Edited the text and the note");
});

test("history from before the lists keeps its dated cards", () => {
  const from = (card: string) => historyLabel({ ...entry, action: "converted", from: card, to: "now" }, today, {});
  expect(from("day:2027-03-04")).toBe("Moved from its card to the new lists: from Tomorrow to Now");
  const dated = { ...entry, action: "converted", from: "day:2027-03-12", to: "soon", data: { deadline: "2027-03-12" } };
  expect(historyLabel(dated, today, {})).toBe("Moved from its card to the new lists: from Fri, Mar 12 to Soon, with that day as its deadline");
  const inBoth = { ...entry, action: "converted", from: "day:2027-03-04", to: "topic:a", data: { inNow: true } };
  expect(historyLabel(inBoth, today, { a: "Brazil" })).toBe("Moved from its card to the new lists: from Tomorrow to Brazil, and put in Now");
  expect(from("week:2027-03-01")).toBe("Moved from its card to the new lists: from the week of Mar 1, 2027 to Now");
  expect(from("month:2027-03-01")).toBe("Moved from its card to the new lists: from March 2027 to Now");
  expect(from("someday")).toBe("Moved from its card to the new lists: from Someday to Now");
});
