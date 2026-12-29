import { expect, test } from "vitest";
import { blockerLabel, cardLabel, dateLabel, nextFriday, stepCard } from "./labels.ts";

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
