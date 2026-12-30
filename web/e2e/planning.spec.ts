import type { Locator, Page } from "@playwright/test";
import { card, closeTopic, details, drag, expect, handle, list, menu, openTopic, openWaiting, queue, tab, test } from "./horizon.ts";

test("dragging with a mouse reorders, links and moves", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const row = (text: string) => list(page, "Now", "To do").filter({ hasText: text });

  await drag(page, row("Charlie"), row("Alpha"), 0.1);
  await expect(list(page, "Now", "To do")).toHaveText([/Charlie/, /Alpha/, /Bravo/]);

  await drag(page, row("Bravo"), row("Alpha"), 0.5);
  await expect(page.getByText("“Bravo” waits for “Alpha”")).toBeVisible();
  await page.getByRole("button", { name: "Link them" }).click();
  await expect(await queue(page, "Now", "Alpha")).toHaveText([/Bravo/]);

  await drag(page, row("Charlie"), tab(page, "Soon"), 0.5);
  await expect(page.getByRole("status")).toContainText("Moved “Charlie” to Soon");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Charlie")).toHaveCount(1);
  await drag(page, row("Charlie"), tab(page, "Soon"), 0.5);
  await expect(card(page, "Now").getByRole("checkbox")).toHaveCount(1);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Charlie/]);
});

test("undoing a drop asks nothing again after its conflict was answered", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const { task } = await horizon.task(id);
  await horizon.act({ type: "edit", taskId: id, rev: task.rev, text: "Alpha from the phone" });
  await drag(page, list(page, "Now", "To do").filter({ hasText: "Alpha" }), tab(page, "Eventually"), 0.5);
  await page.getByRole("button", { name: "Apply my change" }).click();
  await expect(page.getByRole("status")).toContainText("to Eventually");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Now", "To do")).toHaveText([/Alpha from the phone/]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a dragged task moves with the pointer, and marks the tab it is over", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const carried = page.locator(".carried");
  const from = await list(page, "Now", "To do").filter({ hasText: "Alpha" }).boundingBox();
  const to = await tab(page, "Soon").boundingBox();
  if (!from || !to) throw new Error("nothing to drag");
  const [x, y] = [from.x + 80, from.y + from.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(carried).toHaveCount(0);
  await page.mouse.move(x + 10, y + 10);
  await expect(carried).toHaveText("Alpha");
  const before = await carried.boundingBox();
  await page.mouse.move(x + 130, y + 90);
  const after = await carried.boundingBox();
  if (!before || !after) throw new Error("not carried");
  // It stays on the screen, also where a pointer holds it by one end.
  expect(before.x).toBeGreaterThanOrEqual(0);
  expect([after.x - before.x, after.y - before.y].map(Math.round)).toEqual([120, 80]);

  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 3 });
  await expect(tab(page, "Soon")).toHaveClass(/drop-here/);
  await expect(page.locator(".tabs .drop-here")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(carried).toHaveCount(0);
  await page.mouse.up();
  expect((await horizon.task(id)).history).toHaveLength(1);
});

/** Drags a task's handle with a finger, which Playwright cannot do by itself. */
async function touchDrag(page: Page, row: Locator, to: Locator) {
  const start = await handle(row).boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error("nothing to drag");
  const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", part = 0) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd"
          ? []
          : [{ x: from.x + (end.x + end.width / 2 - from.x) * part, y: from.y + (end.y + 4 - from.y) * part }],
    });
  await touch("touchStart");
  for (const part of [0.3, 0.6, 1]) await touch("touchMove", part);
  await touch("touchEnd");
}

test("dragging the handle with a finger reorders, and moves to a tab", async ({ horizon, phone, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright can send raw touches only to Chromium.");
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await phone();
  const rows = list(page, "Now", "To do");
  await touchDrag(page, rows.nth(2), rows.nth(0));
  await expect(rows).toHaveText([/Charlie/, /Alpha/, /Bravo/]);

  await touchDrag(page, rows.nth(0), tab(page, "Soon"));
  await expect(rows).toHaveText([/Alpha/, /Bravo/]);
  // A real touch this soon after raw ones is not always taken for a tap.
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Charlie/]);
});

test("only a touch screen shows the drag handle", async ({ horizon, phone, desktop }) => {
  await horizon.addNow("Alpha");
  await expect(handle(list(await phone(), "Now", "To do"))).toBeVisible();
  await expect(handle(list(await desktop(), "Now", "To do"))).toBeHidden();
});

test("the menu starts with the other lists, and steps a task up and down", async ({ horizon, phone }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await phone();
  await menu(page, "Bravo");
  const lists = page.getByRole("dialog").getByRole("region", { name: "Move to" }).getByRole("button");
  await expect(lists).toHaveText(["Soon", "Eventually", "A topic…"]);
  await expect(page.getByRole("button", { name: "Move down" })).toBeDisabled();
  await page.getByRole("button", { name: "Move up" }).tap();
  await expect(list(page, "Now", "To do")).toHaveText([/Bravo/, /Alpha/]);
});

test("a wait for another task can be found, changed and ended", async ({ horizon, desktop }) => {
  await horizon.addNow("Measure the office", "Order a desk", "Buy stamps");
  const page = await desktop();
  await menu(page, "Order a desk", "Wait for another task…");
  const picker = page.getByRole("dialog");
  await picker.getByRole("searchbox").fill("measure");
  await expect(picker.getByRole("listitem")).toHaveText([/Measure the office/]);
  await picker.getByRole("button", { name: /^Measure the office/ }).click();
  await picker.getByLabel("How long").fill("2");
  await picker.getByRole("button", { name: "Link them" }).click();
  await expect(await queue(page, "Now", "Measure the office")).toContainText(["Waits for Measure the office, then 2 days later"]);

  const dialog = await details(page, "Order a desk");
  await dialog.getByRole("button", { name: "Change wait" }).click();
  await dialog.getByLabel("Unit").selectOption("hours");
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(dialog.getByText("Waits for Measure the office, then 2 hours later")).toBeVisible();
  await dialog.getByRole("button", { name: "Stop waiting" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Now", "To do")).toHaveText([/Measure the office/, /Buy stamps/]);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Order a desk/]);
});

test("the keyboard reorders, highlights and completes", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const rows = list(page, "Now", "To do");
  await page.getByRole("button", { name: "Bravo", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows).toHaveText([/Bravo/, /Alpha/]);
  await page.getByRole("button", { name: "Alpha", exact: true }).focus();
  await page.keyboard.press("c");
  await expect(rows).toHaveText([/Alpha/, /Bravo/]);
  await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Space");
  await expect(list(page, "Now", "Completed")).toHaveText([/Alpha/]);
});

test("removing a prerequisite asks about the tasks behind it", async ({ horizon, desktop }) => {
  const [measure = ""] = await horizon.addNow("Measure the office");
  for (const text of ["Order a desk", "Order shelves"]) {
    await horizon.act({ type: "create", text, prereqId: measure });
  }
  const page = await desktop();
  await menu(page, "Measure the office", "Remove");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(await queue(page, "Now", "Measure the office")).toHaveCount(2);

  await menu(page, "Measure the office", "Remove");
  await question.getByRole("group", { name: "Order a desk" }).getByLabel("Stop waiting for it").check();
  await question.getByRole("group", { name: "Order shelves" }).getByLabel("Remove this too").check();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(list(page, "Now", "To do")).toHaveCount(0);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Order a desk/]);
});

test("waiting for something outside Horizon", async ({ horizon, phone }) => {
  await horizon.addNow("Compare quotes");
  const page = await phone();
  await menu(page, "Compare quotes", "Wait for something else…");
  await page.getByLabel("Waiting for").fill("the estimate");
  await page.getByLabel("Remind me to check in").check();
  await page.getByRole("button", { name: "Start waiting" }).tap();
  await openWaiting(page, "Soon");
  await expect(list(page, "Soon", "Waiting")).toContainText(["Waiting for the estimate"]);

  const dialog = await details(page, "Compare quotes");
  await dialog.getByRole("button", { name: "Got the estimate" }).tap();
  await dialog.getByRole("button", { name: "Close" }).tap();
  await expect(list(page, "Soon", "To do")).toHaveText([/Compare quotes/]);
});

test("a removed prerequisite can be replaced", async ({ horizon, desktop }) => {
  const [old = ""] = await horizon.addNow("Old plan", "New plan");
  await horizon.act({ type: "create", text: "Order a desk", prereqId: old });
  const page = await desktop();
  await menu(page, "Old plan", "Remove");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByLabel("Wait for another task instead").check();
  await expect(question.getByRole("button", { name: "Continue" })).toBeDisabled();
  await question.getByRole("button", { name: /^New plan/ }).click();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(await queue(page, "Now", "New plan")).toHaveText([/Order a desk/]);
});

test("a removed task can be restored from Settings", async ({ horizon, desktop }) => {
  await horizon.addNow("Water the plants");
  const page = await desktop();
  await menu(page, "Water the plants", "Remove");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("Removed tasks").click();
  // The row in Now can still be there for a moment.
  await page.getByRole("dialog").getByRole("button", { name: "Water the plants" }).click();
  const dialog = page.getByRole("dialog", { name: "Task" });
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(dialog.getByText("To do in Now")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Now", "To do")).toHaveText([/Water the plants/]);
});

test("undoing a drop puts back the place", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const rows = list(page, "Now", "To do");
  await drag(page, rows.filter({ hasText: "Bravo" }), tab(page, "Eventually"), 0.5);
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Charlie/]);
});

test("dragging past the highlighted tasks changes the highlight", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha", "Bravo", "Charlie");
  await horizon.act({ type: "mark", taskId: alpha, rev: await horizon.rev(alpha), circled: true });
  const page = await desktop();
  const rows = list(page, "Now", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await drag(page, row("Charlie"), row("Alpha"), 0.1);
  await expect(rows).toHaveText([/Charlie \(high priority\)/, /Alpha \(high priority\)/, /Bravo/]);
  await drag(page, row("Charlie"), row("Bravo"), 0.9);
  await expect(rows).toHaveText([/Alpha \(high priority\)/, /Bravo/, /^\s*Charlie(?! \(high)/]);
});

test("a topic's tasks can be ordered and linked by dragging", async ({ horizon, desktop }) => {
  await horizon.topic("Home office", "eventually", "Alpha", "Bravo", "Charlie");
  const page = await desktop();
  await openTopic(page, "Eventually", "Home office");
  const rows = list(page, "Home office", "To do");
  await drag(page, rows.filter({ hasText: "Charlie" }), rows.filter({ hasText: "Alpha" }), 0.1);
  await expect(rows).toHaveText([/Charlie/, /Alpha/, /Bravo/]);
  await drag(page, rows.filter({ hasText: "Bravo" }), rows.filter({ hasText: "Alpha" }), 0.5);
  await page.getByRole("button", { name: "Link them" }).click();
  await expect(await queue(page, "Home office", "Alpha")).toHaveText([/Bravo/]);
});

test("a waiting task cannot be put in Now, and says why", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Home office", "soon", "Measure the office");
  const [measure = ""] = tasks;
  await horizon.act({ type: "create", text: "Order a desk", home, prereqId: measure });
  const shelves = await horizon.act({ type: "create", text: "Order shelves", home: { kind: "soon" }, prereqId: measure });
  const page = await desktop();
  await openTopic(page, "Soon", "Home office");
  await menu(page, "Order a desk");
  const actions = page.getByRole("dialog", { name: "Order a desk" });
  await expect(actions.getByRole("button", { name: "Put in Now" })).toBeDisabled();
  await expect(actions).toContainText("It cannot go in Now yet. Waits for Measure the office");
  await actions.getByRole("button", { name: "Close" }).click();
  await closeTopic(page, "Home office");
  await openWaiting(page, "Soon");
  await drag(page, list(page, "Soon", "Waiting"), tab(page, "Now"), 0.5);
  await expect(page.getByRole("status")).toContainText("Move “Order shelves” to Now");
  expect((await horizon.task(shelves)).task.home).toEqual({ kind: "soon" });
});
