import { expect, test } from "vitest";
import type { Task, TopicRow } from "./api.ts";
import { dropPlace, inShownOrder, rowsOf, stepTarget } from "./order.ts";

/** A list in this order. A capital letter stands for a topic. */
function listOf(...order: string[]) {
  return {
    order,
    open: order.filter((id) => id === id.toLowerCase()).map((id) => ({ id, circled: false }) as Task),
    topics: order.filter((id) => id !== id.toLowerCase()).map((id) => ({ id }) as TopicRow),
  };
}
const none = () => false;

test("places follow the order on screen when the clock has highlighted a task", () => {
  // The service still has b in the middle; the screen already shows it first.
  const list = listOf("a", "b", "c");
  const near = (task: Task) => task.circled || task.id === "b";
  expect(stepTarget("a", list, 1, near)).toEqual({ beforeId: null });
  expect(dropPlace("a", list, "b", "before", near)).toEqual({ beforeId: "b", circled: true });
  expect(dropPlace("a", list, "b", "after", near)).toBeNull();
});

test("a row that a list does not order cannot be placed in it", () => {
  const list = listOf("b", "c");
  expect(stepTarget("a", list, 1, none)).toBeUndefined();
  expect(dropPlace("a", list, "b", "before", none)).toBeNull();
  expect(dropPlace("b", list, "elsewhere", "before", none)).toBeNull();
});

test("topics and tasks are placed among each other", () => {
  const list = listOf("a", "T", "b", "U");
  expect(stepTarget("a", list, -1, none)).toBeUndefined();
  expect(stepTarget("a", list, 1, none)).toEqual({ beforeId: "b" });
  expect(stepTarget("U", list, -1, none)).toEqual({ beforeId: "b" });
  expect(stepTarget("b", list, 1, none)).toEqual({ beforeId: null });
  expect(dropPlace("T", list, "U", "after", none)).toEqual({ beforeId: null });
  expect(dropPlace("U", list, "a", "before", none)).toEqual({ beforeId: "a" });
  expect(dropPlace("a", list, "T", "before", none)).toBeNull();
});

test("a topic stays below highlighted tasks", () => {
  const list = listOf("T", "a", "b");
  const lit = (task: Task) => task.id === "b";
  expect(inShownOrder(rowsOf(list), lit).map(({ id }) => id)).toEqual(["b", "T", "a"]);
  expect(stepTarget("T", list, -1, lit)).toBeUndefined();
  expect(dropPlace("T", list, "b", "before", lit)).toBeNull();
  expect(dropPlace("a", list, "b", "after", lit)).toEqual({ beforeId: "T" });
});
