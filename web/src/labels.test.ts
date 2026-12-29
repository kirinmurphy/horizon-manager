import { expect, test } from "vitest";
import type { Task } from "./api.ts";
import { blockerLabel, briefCardLabel, cardLabel, dateLabel, dueOf, nextFriday, stepCard } from "./labels.ts";

const today = "2027-03-03"; // a Wednesday

test("cards are named relative to the planning date", () => {
  expect(cardLabel({ kind: "day", period: "2027-03-04" }, today)).toBe("Tomorrow");
  expect(cardLabel({ kind: "week", period: "2027-03-01" }, today)).toBe("This Week");
  expect(cardLabel({ kind: "week", period: "2027-02-22" }, today)).toBe("Last Week");
  expect(cardLabel({ kind: "month", period: "2027-03-01" }, today)).toBe("This Month");
  expect(cardLabel({ kind: "someday" }, today)).toBe("Someday");
  expect(dateLabel("2027-03-02", today)).toBe("Yesterday");
});

test("stepping crosses month and year ends", () => {
  expect(stepCard({ kind: "day", period: "2027-03-01" }, -1).period).toBe("2027-02-28");
  expect(stepCard({ kind: "month", period: "2027-01-01" }, -1).period).toBe("2026-12-01");
  expect(stepCard({ kind: "week", period: "2026-12-28" }, 1).period).toBe("2027-01-04");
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

const task: Task = { id: "1", rev: 1, text: "Send the form", card: { kind: "day", period: today }, circled: false, status: "open", carryovers: 0 };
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

test("a week names its days briefly", () => {
  expect(briefCardLabel({ kind: "day", period: "2027-03-04" }, today)).toBe("Tomorrow");
  expect(briefCardLabel({ kind: "day", period: "2027-03-06" }, today)).toBe("Sat");
  expect(briefCardLabel({ kind: "day", period: "2027-03-12" }, today)).toBe("Fri, Mar 12");
});
