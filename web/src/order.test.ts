import { expect, test } from "vitest";
import type { Task, TopicRow } from "./api.ts";
import { dropPlace, dropTopicPlace, stepIn, stepTarget } from "./order.ts";

test("places follow the order on screen when the clock has highlighted a task", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, circled: false }) as Task) as [Task, Task, Task];
  // The service still has b in the middle; the screen already shows it first.
  const list = { open: [a, b, c] };
  const near = (task: Task) => task.circled || task.id === "b";
  expect(stepTarget(a, list, 1, near)).toEqual({ beforeId: null });
  expect(dropPlace(a, list, "b", "before", near)).toEqual({ beforeId: "b", circled: true });
  expect(dropPlace(a, list, "b", "after", near)).toBeNull();
});

test("a task that a list does not order cannot take a step in it", () => {
  const [a, b] = ["a", "b"].map((id) => ({ id, circled: false }) as Task) as [Task, Task];
  expect(stepTarget(a, { open: [b] }, 1, () => false)).toBeUndefined();
});

test("nothing is dropped beside a row of another list", () => {
  const [a, b] = ["a", "b"].map((id) => ({ id, circled: false }) as Task) as [Task, Task];
  expect(dropPlace(b, { open: [a, b] }, "elsewhere", "before", () => false)).toBeNull();
  const topics = ["a", "b"].map((id) => ({ id }) as TopicRow) as [TopicRow, TopicRow];
  expect(dropTopicPlace(topics[1], topics, "elsewhere", "after")).toBeNull();
});

test("topics move one step or beside another", () => {
  const topics = ["a", "b", "c"].map((id) => ({ id }) as TopicRow) as [TopicRow, TopicRow, TopicRow];
  expect(stepIn(topics, "a", -1)).toBeUndefined();
  expect(stepIn(topics, "a", 1)).toEqual({ beforeId: "c" });
  expect(stepIn(topics, "b", 1)).toEqual({ beforeId: null });
  expect(dropTopicPlace(topics[0], topics, "c", "after")).toEqual({ beforeId: null });
  expect(dropTopicPlace(topics[2], topics, "a", "before")).toEqual({ beforeId: "a" });
  expect(dropTopicPlace(topics[0], topics, "b", "before")).toBeNull();
});
