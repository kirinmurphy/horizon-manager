import { expect, test } from "vitest";
import type { CardView, Task } from "./api.ts";
import { dropPlace, stepTarget } from "./useTaskActions.ts";

test("places follow the order on screen when the clock has highlighted a task", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, circled: false }) as Task) as [Task, Task, Task];
  // The service still has b in the middle; the screen already shows it first.
  const card = { open: [a, b, c] } as CardView;
  const near = (task: Task) => task.circled || task.id === "b";
  expect(stepTarget(a, card, 1, near)).toEqual({ beforeId: null });
  expect(dropPlace(a, card, "b", "before", near)).toEqual({ beforeId: "b", circled: true });
  expect(dropPlace(a, card, "b", "after", near)).toBeNull();
});
