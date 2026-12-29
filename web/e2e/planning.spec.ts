import type { Locator, Page } from "@playwright/test";
import { card, details, expect, handle, list, menu, openWaiting, queue, tab, test } from "./horizon.ts";

async function drag(page: Page, from: Locator, to: Locator, depth: number) {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error("nothing to drag");
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height * depth, { steps: 5 });
  await page.mouse.up();
}

test("dragging with a mouse reorders, links and moves", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const row = (text: string) => list(page, "Today", "To do").filter({ hasText: text });

  await drag(page, row("Charlie"), row("Alpha"), 0.1);
  await expect(list(page, "Today", "To do")).toHaveText([/Charlie/, /Alpha/, /Bravo/]);

  await drag(page, row("Bravo"), row("Alpha"), 0.5);
  await expect(page.getByText("“Bravo” waits for “Alpha”")).toBeVisible();
  await page.getByRole("button", { name: "Link them" }).click();
  await expect(await queue(page, "Today", "Alpha")).toHaveText([/Bravo/]);

  await drag(page, row("Charlie"), tab(page, "Tomorrow"), 0.5);
  await expect(page.getByRole("status")).toContainText("Moved “Charlie” to Tomorrow");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Charlie")).toHaveCount(1);
  await drag(page, row("Charlie"), tab(page, "Tomorrow"), 0.5);
  await expect(card(page, "Today").getByRole("checkbox")).toHaveCount(1);
  for (const [name, title] of [["Tomorrow", "Tomorrow"], ["Week", "This Week"]] as const) {
    await tab(page, name).click();
    await expect(list(page, title, "To do")).toHaveText([/Charlie/]);
  }
});

test("undoing a drop puts back the place, the deadline and the card", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addToday("Alpha", "Bravo", "Charlie");
  const { task } = await horizon.task(alpha);
  await horizon.act({ type: "edit", taskId: alpha, rev: task.rev, deadline: "2027-03-08", deadlineTime: "17:00" });
  const page = await desktop();
  const rows = list(page, "Today", "To do");
  await drag(page, rows.filter({ hasText: "Alpha" }), tab(page, "Someday"), 0.5);
  await page.getByRole("button", { name: "Remove deadline" }).click();
  await expect(page.getByRole("status")).toContainText("Moved “Alpha” to Someday");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/Alpha.*Due Monday/, /Bravo/, /Charlie/]);
  expect((await horizon.task(alpha)).task).toMatchObject({ deadline: "2027-03-08", deadlineTime: "17:00" });

  await drag(page, rows.filter({ hasText: "Alpha" }), tab(page, /^Week/), 0.5);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Charlie/]);
  await tab(page, /^Week/).click();
  await expect(card(page, "This Week").getByRole("list", { name: "Moved from here" })).toHaveCount(0);
});

test("undoing a drop asks nothing again after its conflict was answered", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  const page = await desktop();
  const { task } = await horizon.task(id);
  await horizon.act({ type: "edit", taskId: id, rev: task.rev, text: "Alpha from the phone" });
  await drag(page, list(page, "Today", "To do").filter({ hasText: "Alpha" }), tab(page, "Someday"), 0.5);
  await page.getByRole("button", { name: "Apply my change" }).click();
  await expect(page.getByRole("status")).toContainText("to Someday");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Alpha from the phone/]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a dragged task moves with the pointer, and marks the tab it is over", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha", "Bravo");
  const page = await desktop();
  const carried = page.locator(".carried");
  const from = await list(page, "Today", "To do").filter({ hasText: "Alpha" }).boundingBox();
  const to = await tab(page, /^Week/).boundingBox();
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
  await expect(tab(page, /^Week/)).toHaveClass(/drop-here/);
  await expect(page.locator(".tabs .drop-here")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(carried).toHaveCount(0);
  await page.mouse.up();
  expect((await horizon.task(id)).history).toHaveLength(1);
});

test("dragging past the highlighted tasks changes the highlight", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo", "Charlie");
  await horizon.act({ type: "create", text: "Due soon", card: { kind: "day", period: "2027-03-03" }, deadline: "2027-03-03" });
  const page = await desktop();
  const rows = list(page, "Today", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await expect(rows).toHaveText([/Due soon/, /Alpha/, /Bravo/, /Charlie/]);

  await drag(page, row("Bravo"), row("Due soon"), 0.1);
  await expect(rows).toHaveText([/Bravo \(high priority\)/, /Due soon/, /Alpha/, /Charlie/]);
  await drag(page, row("Bravo"), row("Charlie"), 0.9);
  await expect(rows).toHaveText([/Due soon/, /Alpha/, /Charlie/, /Bravo/]);
  await expect(page.getByText("(high priority)")).toHaveCount(0);

  // A close deadline cannot be dragged away, so no place is offered for it.
  const [from, to] = [await row("Due soon").boundingBox(), await row("Charlie").boundingBox()];
  if (!from || !to) throw new Error("nothing to drag");
  await page.mouse.move(from.x + 60, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + to.height * 0.9, { steps: 5 });
  await expect(page.locator(".dragging")).toHaveCount(1);
  await expect(page.locator(".drop-before, .drop-after")).toHaveCount(0);
  await page.mouse.up();
});

test("a task on a later card can be linked by dragging", async ({ horizon, desktop }) => {
  const later = { kind: "day", period: "2099-03-05" } as const;
  for (const text of ["Alpha", "Bravo"]) await horizon.act({ type: "create", text, card: later });
  const page = await desktop();
  await tab(page, "Tomorrow").click();
  await page.getByLabel("Go to date from Tomorrow").fill(later.period);
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeVisible();
  const row = (text: string) => page.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: text });
  await drag(page, row("Bravo"), row("Alpha"), 0.5);
  await expect(page.getByText("“Bravo” waits for “Alpha”")).toBeVisible();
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
  await horizon.addToday("Alpha", "Bravo", "Charlie");
  const page = await phone();
  const rows = list(page, "Today", "To do");
  await touchDrag(page, rows.nth(2), rows.nth(0));
  await expect(rows).toHaveText([/Charlie/, /Alpha/, /Bravo/]);

  await touchDrag(page, rows.nth(0), tab(page, /^Week/));
  await expect(rows).toHaveText([/Alpha/, /Bravo/]);
  // A real touch this soon after raw ones is not always taken for a tap.
  await tab(page, /^Week/).click();
  await expect(list(page, "This Week", "To do")).toHaveText([/Charlie/]);
});

test("only a touch screen shows the drag handle", async ({ horizon, phone, desktop }) => {
  await horizon.addToday("Alpha");
  await expect(handle(list(await phone(), "Today", "To do"))).toBeVisible();
  await expect(handle(list(await desktop(), "Today", "To do"))).toBeHidden();
});

test("the menu starts with the near cards, and steps a task up and down", async ({ horizon, phone }) => {
  await horizon.addToday("Alpha", "Bravo");
  const page = await phone();
  await menu(page, "Bravo");
  const cards = page.getByRole("dialog").getByRole("region", { name: "Move to" }).getByRole("button");
  await expect(cards).toHaveText(["Tomorrow", "This Week", "Next Week", "This Month", "Someday", "Another date…"]);
  await expect(page.getByRole("button", { name: "Move down" })).toBeDisabled();
  await page.getByRole("button", { name: "Move up" }).tap();
  await expect(list(page, "Today", "To do")).toHaveText([/Bravo/, /Alpha/]);
});

test("a wait for another task can be found, changed and ended", async ({ horizon, desktop }) => {
  await horizon.addToday("Measure the office", "Order a desk", "Buy stamps");
  const page = await desktop();
  await menu(page, "Order a desk", "Wait for another task…");
  const picker = page.getByRole("dialog");
  await picker.getByRole("searchbox").fill("measure");
  await expect(picker.getByRole("listitem")).toHaveText([/Measure the office/]);
  await picker.getByRole("button", { name: /^Measure the office/ }).click();
  await picker.getByLabel("How long").fill("2");
  await picker.getByRole("button", { name: "Link them" }).click();
  await expect(await queue(page, "Today", "Measure the office")).toContainText(["Waits for Measure the office, then 2 days later"]);

  const dialog = await details(page, "Order a desk");
  await dialog.getByRole("button", { name: "Change wait" }).click();
  await dialog.getByLabel("Unit").selectOption("hours");
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(dialog.getByText("Waits for Measure the office, then 2 hours later")).toBeVisible();
  await dialog.getByRole("button", { name: "Stop waiting" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Today", "To do")).toHaveCount(3);
});

test("the keyboard reorders, highlights and completes", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
  const page = await desktop();
  const rows = list(page, "Today", "To do");
  await page.getByRole("button", { name: "Bravo", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows).toHaveText([/Bravo/, /Alpha/]);
  await page.getByRole("button", { name: "Alpha", exact: true }).focus();
  await page.keyboard.press("c");
  await expect(rows).toHaveText([/Alpha/, /Bravo/]);
  await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Space");
  await expect(list(page, "Today", "Completed")).toHaveText([/Alpha/]);
});

test("a moved task leaves a note, not a second checkbox", async ({ horizon, phone }) => {
  const { cards } = await horizon.board();
  await horizon.act({ type: "create", text: "Service the car", project: "Garage", card: cards[3].card });
  const page = await phone();
  const tabs = page.getByRole("navigation", { name: "Cards" });
  await tabs.getByRole("button", { name: /^Month/ }).tap();
  await menu(page, "Service the car", "This Week");
  const notes = card(page, "This Month").getByRole("list", { name: "Moved from here" });
  await expect(notes).toContainText("Prioritized to This Week");
  await expect(card(page, "This Month").getByRole("checkbox")).toHaveCount(0);

  await notes.getByRole("button").tap();
  await page.getByRole("dialog").getByRole("button", { name: "Show card" }).tap();
  await expect(list(page, "This Week", "To do")).toHaveText([/Service the car\s*Garage/]);
});

test("the menu moves a task to any date", async ({ horizon, phone }) => {
  await horizon.addToday("Collect the glasses");
  const later = "2099-06-15";
  const page = await phone();
  await menu(page, "Collect the glasses", "Another date…");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Date").fill(later);
  await dialog.getByRole("button", { name: "Choose this date" }).tap();
  await expect(list(page, "Today", "To do")).toHaveCount(0);
  await expect.poll(async () => (await horizon.board()).upcoming.map(({ card }) => card.period)).toEqual([later]);
});

test("planning past a deadline asks first", async ({ horizon, desktop }) => {
  const { cards, planningDate } = await horizon.board();
  await horizon.act({ type: "create", text: "File the form", card: cards[0].card, deadline: planningDate });
  const page = await desktop();
  const question = page.getByRole("dialog", { name: "That is after the deadline" });

  await menu(page, "File the form", "Tomorrow");
  await expect(question).toContainText("Today");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/File the form/]);

  await menu(page, "File the form", "Tomorrow");
  await question.getByLabel("New deadline").fill(cards[1].card.period ?? "");
  await question.getByRole("button", { name: "Change deadline" }).click();
  await tab(page, "Tomorrow").click();
  await expect(list(page, "Tomorrow", "To do")).toHaveText([/File the form/]);

  await menu(page, "File the form", "Someday");
  await page.getByRole("dialog", { name: "Someday has no date" }).getByRole("button", { name: "Move anyway" }).click();
  await tab(page, "Someday").click();
  await expect(list(page, "Someday", "To do")).toHaveText([/File the form/]);
  await tab(page, "Today").click();
  await expect(page.getByRole("region", { name: "Deadlines" })).toContainText("Due tomorrow, still in Someday");
});

test("removing a prerequisite asks about the tasks behind it", async ({ horizon, desktop }) => {
  const [measure = ""] = await horizon.addToday("Measure the office");
  const today = (await horizon.board()).cards[0].card;
  for (const text of ["Order a desk", "Order shelves"]) {
    await horizon.act({ type: "create", text, card: today, prereqId: measure });
  }
  const page = await desktop();
  await menu(page, "Measure the office", "Remove");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(await queue(page, "Today", "Measure the office")).toHaveCount(2);

  await menu(page, "Measure the office", "Remove");
  await question.getByRole("group", { name: "Order a desk" }).getByLabel("Stop waiting for it").check();
  await question.getByRole("group", { name: "Order shelves" }).getByLabel("Remove this too").check();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Order a desk/]);
  await expect(card(page, "Today").getByText("wtg")).toHaveCount(0);
});

test("waiting for something outside Horizon", async ({ horizon, phone }) => {
  await horizon.addToday("Compare quotes");
  const page = await phone();
  await menu(page, "Compare quotes", "Wait for something else…");
  await page.getByLabel("Waiting for").fill("the estimate");
  await page.getByLabel("Remind me to check in").check();
  await page.getByRole("button", { name: "Start waiting" }).tap();
  await openWaiting(page, "Today");
  await expect(list(page, "Today", "Waiting")).toContainText(["Waiting for the estimate"]);

  const dialog = await details(page, "Compare quotes");
  await dialog.getByRole("button", { name: "Got the estimate" }).tap();
  await dialog.getByRole("button", { name: "Close" }).tap();
  await expect(list(page, "Today", "To do")).toHaveText([/Compare quotes/]);
});

test("a removed prerequisite can be replaced", async ({ horizon, desktop }) => {
  const [old = ""] = await horizon.addToday("Old plan", "New plan");
  const today = (await horizon.board()).cards[0].card;
  await horizon.act({ type: "create", text: "Order a desk", card: today, prereqId: old });
  const page = await desktop();
  await menu(page, "Old plan", "Remove");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByLabel("Wait for another task instead").check();
  await expect(question.getByRole("button", { name: "Continue" })).toBeDisabled();
  await question.getByRole("button", { name: /^New plan/ }).click();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(await queue(page, "Today", "New plan")).toHaveText([/Order a desk/]);
});

test("a removed task can be restored from Settings", async ({ horizon, desktop }) => {
  await horizon.addToday("Water the plants");
  const page = await desktop();
  await menu(page, "Water the plants", "Remove");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("Removed tasks (1)").click();
  await page.getByRole("button", { name: "Water the plants" }).click();
  const dialog = page.getByRole("dialog", { name: "Task" });
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(dialog.getByText("To do on Today")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Water the plants/]);
});

test("work planned for a later day opens from Someday", async ({ horizon, phone }) => {
  await horizon.act({ type: "create", text: "See the dentist", card: { kind: "day", period: "2027-03-12" } });
  const page = await phone();
  await page.getByRole("navigation", { name: "Cards", exact: true }).getByRole("button", { name: "Someday" }).tap();
  await page.getByRole("region", { name: "Planned for later" }).getByRole("button", { name: "Fri, Mar 12 (1)" }).tap();
  await expect(list(page, "Fri, Mar 12", "To do")).toHaveText([/See the dentist/]);
});
