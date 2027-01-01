import { expect, test } from "vitest";
import type { Annual, Level, Task, TopicRow } from "./api.ts";
import { dropPlace, inShownOrder, levelsAt, rowsOf, stepTarget } from "./order.ts";

const NOW = Date.parse("2027-03-03T12:00:00Z");
const TODAY = "2027-03-03";
const TOMORROW = "2027-03-04";
const levelOf = levelsAt(NOW, "UTC");

type Kind = Level | { dated: Level } | "today" | "tomorrow" | "topic" | { topic: Level } | { yearly: string };

/** A list in this order. Each row has its level, or the date or kind that decides it. */
function listOf(rows: Record<string, Kind>) {
  const pick = <T>(make: (id: string, kind: Kind) => T | null) => Object.entries(rows).flatMap(([id, kind]) => make(id, kind) ?? []);
  return {
    order: Object.keys(rows).filter((id) => !(typeof rows[id] === "object" && "dated" in rows[id])),
    // Shown only for their date.
    dueSoon: pick((id, kind) => (typeof kind === "object" && "dated" in kind ? ({ id, level: kind.dated } as Task) : null)),
    open: pick((id, kind) => {
      if (typeof kind === "number") return { id, level: kind } as Task;
      if (kind === "today" || kind === "tomorrow") return { id, level: 0, deadline: kind === "today" ? TODAY : TOMORROW } as Task;
      return null;
    }),
    topics: pick((id, kind) => {
      if (kind === "topic") return { id, level: 0 } as TopicRow;
      return typeof kind === "object" && "topic" in kind ? ({ id, level: kind.topic } as TopicRow) : null;
    }),
    annual: pick((id, kind) => (typeof kind === "object" && "yearly" in kind ? ({ id, next: kind.yearly } as Annual) : null)),
  };
}

test("rows are shown by level, each level in the owner's order", () => {
  const list = listOf({ T: "topic", a: 0, b: 1, far: { yearly: "2027-03-09" }, c: 2, d: "tomorrow", now: { yearly: TODAY }, e: 1 });
  expect(inShownOrder(rowsOf(list), levelOf).map(({ id }) => id)).toEqual(["c", "now", "b", "d", "e", "T", "a", "far"]);
});

test("places follow the order on screen when the clock has raised a task", () => {
  // The service still has b in the middle; the screen already shows it first.
  const list = listOf({ a: 0, b: "today", c: 0 });
  expect(stepTarget("a", list, 1, levelOf)).toEqual({ beforeId: null });
  expect(dropPlace("a", list, "b", "before", levelOf)).toEqual({ beforeId: "b", level: 2 });
  expect(dropPlace("a", list, "b", "after", levelOf)).toBeNull();
});

test("a row that a list does not order cannot be placed in it", () => {
  const list = listOf({ b: 0, c: 0 });
  expect(stepTarget("a", list, 1, levelOf)).toBeUndefined();
  expect(dropPlace("a", list, "b", "before", levelOf)).toBeNull();
  expect(dropPlace("b", list, "elsewhere", "before", levelOf)).toBeNull();
});

test("topics, tasks and yearly dates are placed among each other", () => {
  const list = listOf({ a: 0, T: "topic", b: 0, y: { yearly: "2027-03-09" } });
  expect(stepTarget("a", list, -1, levelOf)).toBeUndefined();
  expect(stepTarget("a", list, 1, levelOf)).toEqual({ beforeId: "b" });
  expect(stepTarget("y", list, -1, levelOf)).toEqual({ beforeId: "b" });
  expect(stepTarget("b", list, 1, levelOf)).toEqual({ beforeId: null });
  expect(dropPlace("T", list, "y", "after", levelOf)).toEqual({ beforeId: null, level: 0 });
  expect(dropPlace("y", list, "a", "before", levelOf)).toEqual({ beforeId: "a" });
  expect(dropPlace("a", list, "T", "before", levelOf)).toBeNull();
});

test("a step stays within a level", () => {
  const list = listOf({ a: 2, b: 1, c: 1, d: 0 });
  expect(stepTarget("b", list, -1, levelOf)).toBeUndefined();
  expect(stepTarget("b", list, 1, levelOf)).toEqual({ beforeId: "d" });
  expect(stepTarget("c", list, 1, levelOf)).toBeUndefined();
});

test("a dropped task keeps its level where that fits, and else gets the nearest that does", () => {
  const list = listOf({ u1: 2, u2: 2, p1: 1, n1: 0, n2: 0, n3: 0 });
  const drop = (id: string, nextTo: string, side: "before" | "after") => dropPlace(id, list, nextTo, side, levelOf);
  // Between two of the same level.
  expect(drop("n1", "u1", "after")).toEqual({ beforeId: "u2", level: 2 });
  expect(drop("p1", "n1", "after")).toEqual({ beforeId: "n2", level: 0 });
  expect(drop("u1", "n2", "after")).toEqual({ beforeId: "n3", level: 0 });
  // At either end.
  expect(drop("n1", "u1", "before")).toEqual({ beforeId: "u1", level: 2 });
  expect(drop("u2", "n3", "after")).toEqual({ beforeId: null, level: 0 });
  // Between two levels, both fit.
  expect(drop("u1", "u2", "after")).toEqual({ beforeId: "p1" });
  expect(drop("n2", "u2", "after")).toEqual({ beforeId: "p1", level: 1 });
  expect(drop("u1", "p1", "after")).toEqual({ beforeId: "n1", level: 1 });
  expect(drop("n3", "p1", "after")).toEqual({ beforeId: "n1" });
});

test("between the last urgent row and the first without a level, a task keeps any level", () => {
  const list = listOf({ u1: 2, u2: 2, n1: 0, n2: 0, n3: 0 });
  expect(dropPlace("n3", list, "u2", "after", levelOf)).toEqual({ beforeId: "n1" });
  expect(dropPlace("u1", list, "u2", "after", levelOf)).toEqual({ beforeId: "n1" });
});

test("a task cannot go below the level of its deadline", () => {
  const list = listOf({ due: "today", soon: "tomorrow", p: 1, n1: 0, n2: 0 });
  expect(dropPlace("due", list, "n1", "after", levelOf)).toBeNull();
  expect(dropPlace("due", list, "p", "before", levelOf)).toBeNull();
  expect(dropPlace("soon", list, "n1", "after", levelOf)).toBeNull();
  expect(dropPlace("soon", list, "p", "after", levelOf)).toEqual({ beforeId: "n1" });
  expect(dropPlace("soon", list, "due", "before", levelOf)).toEqual({ beforeId: "due", level: 2 });
});

test("a topic goes among tasks of any level, and gives way to them", () => {
  const list = listOf({ T: { topic: 2 }, u: 2, p: 1, S: "topic", n: 0 });
  expect(inShownOrder(rowsOf(list), levelOf).map(({ id }) => id)).toEqual(["T", "u", "p", "S", "n"]);
  expect(stepTarget("S", list, -1, levelOf)).toEqual({ beforeId: "p", level: 1 });
  expect(stepTarget("T", list, 1, levelOf)).toEqual({ beforeId: "p", level: 2 });
  expect(dropPlace("S", list, "u", "before", levelOf)).toEqual({ beforeId: "u", level: 2 });
  // A task above the first topic is still only above the task after it.
  expect(dropPlace("n", list, "T", "before", levelOf)).toEqual({ beforeId: "T", level: 2 });
  const calm = listOf({ T: { topic: 2 }, n: 0, m: 0 });
  expect(dropPlace("m", calm, "T", "before", levelOf)).toEqual({ beforeId: "T" });
  expect(stepTarget("n", calm, -1, levelOf)).toEqual({ beforeId: "T" });
});

test("a topic goes above and below tasks shown only for their date", () => {
  const list = listOf({ pay: { dated: 2 }, T: "topic", a: 0, b: 0 });
  expect(stepTarget("T", list, -1, levelOf)).toEqual({ beforeId: "a", level: 2 });
  expect(dropPlace("T", list, "pay", "before", levelOf)).toEqual({ beforeId: "a", level: 2 });
  const first = listOf({ T: { topic: 2 }, pay: { dated: 2 }, call: { dated: 1 }, send: { dated: 1 }, a: 0 });
  // Just below the urgent one, it must not count as urgent too, or it would show above.
  expect(dropPlace("T", first, "pay", "after", levelOf)).toEqual({ beforeId: "a", level: 1 });
  // Nothing of the list itself can stand between two of one level.
  expect(dropPlace("T", first, "call", "after", levelOf)).toBeNull();
  const between = listOf({ pay: { dated: 2 }, T: { topic: 1 }, call: { dated: 1 }, send: { dated: 1 }, a: 0 });
  expect(stepTarget("T", between, 1, levelOf)).toEqual({ beforeId: "a", level: 0 });
  // A task has to fit them.
  expect(stepTarget("a", first, -1, levelOf)).toBeUndefined();
  expect(dropPlace("a", first, "T", "before", levelOf)).toEqual({ beforeId: "T", level: 2 });
  expect(dropPlace("a", first, "pay", "before", levelOf)).toBeNull();
});

test("a row that keeps its level goes above those of that level shown only for their date", () => {
  const list = listOf({ a: 1, b: 1, pay: { dated: 1 }, T: "topic", c: 0 });
  expect(dropPlace("a", list, "T", "after", levelOf)).toEqual({ beforeId: "T" });
  // It is there already.
  expect(dropPlace("b", list, "T", "after", levelOf)).toBeNull();
});

test("yearly dates move only within their level", () => {
  const list = listOf({ u: 2, now: { yearly: TODAY }, p: 1, T: "topic", n: 0, far: { yearly: "2027-03-09" } });
  expect(dropPlace("far", list, "u", "before", levelOf)).toBeNull();
  expect(dropPlace("far", list, "now", "after", levelOf)).toBeNull();
  expect(dropPlace("far", list, "p", "after", levelOf)).toEqual({ beforeId: "T" });
  expect(dropPlace("now", list, "u", "before", levelOf)).toEqual({ beforeId: "u" });
  expect(dropPlace("now", list, "p", "after", levelOf)).toBeNull();
});
