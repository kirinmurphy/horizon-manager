import type { Locator, Page } from "@playwright/test";
import { card, details, expect, list, menu, test } from "./horizon.ts";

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
  await expect(list(page, "Today", "Waiting")).toHaveText([/Bravo/]);

  await drag(page, row("Charlie"), card(page, "Tomorrow").getByRole("heading", { name: "Tomorrow" }), 0.5);
  await expect(list(page, "Tomorrow", "To do")).toHaveText([/Charlie/]);
  await expect(list(page, "Today", "To do")).toHaveText([/Alpha/]);
});

test("a task on a later card can be linked by dragging", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha", "Bravo");
  const later = { kind: "day", period: "2099-03-05" } as const;
  await horizon.act({ type: "move", taskId: id, rev: (await horizon.task(id)).task.rev, card: later });
  const page = await desktop();
  await page.getByLabel("Go to date from Tomorrow").fill(later.period);
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeVisible();
  const row = (text: string) => page.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: text });
  await drag(page, row("Bravo"), row("Alpha"), 0.5);
  await expect(page.getByText("“Bravo” waits for “Alpha”")).toBeVisible();
});

test("dragging the handle with a finger reorders", async ({ horizon, phone }) => {
  await horizon.addToday("Alpha", "Bravo", "Charlie");
  const page = await phone();
  const rows = list(page, "Today", "To do");
  const from = await rows.nth(2).locator(".grip").boundingBox();
  const to = await rows.nth(0).boundingBox();
  if (!from || !to) throw new Error("nothing to drag");
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y = 0) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: from.x + from.width / 2, y }],
    });
  const y = from.y + from.height / 2;
  await touch("touchStart", y);
  for (const part of [0.3, 0.6, 1]) await touch("touchMove", y + (to.y + 4 - y) * part);
  await touch("touchEnd");
  await expect(rows).toHaveText([/Charlie/, /Alpha/, /Bravo/]);
});

test("the keyboard reorders, circles, numbers and completes", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
  const page = await desktop();
  const rows = list(page, "Today", "To do");
  await page.getByRole("button", { name: "Bravo", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows).toHaveText([/Bravo/, /Alpha/]);
  await page.keyboard.press("n");
  await expect(rows.first()).toContainText("1. Bravo");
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
  await expect(list(page, "Tomorrow", "To do")).toHaveText([/File the form/]);

  await menu(page, "File the form", "Someday");
  await question.getByRole("button", { name: "Move anyway" }).click();
  await expect(list(page, "Someday", "To do")).toHaveText([/File the form/]);
  await expect(page.getByRole("region", { name: "Deadlines" })).toContainText("Due Tomorrow, with no day planned");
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
  await expect(list(page, "Today", "Waiting")).toHaveCount(2);

  await menu(page, "Measure the office", "Remove");
  await question.getByRole("group", { name: "Order a desk" }).getByLabel("Stop waiting for it").check();
  await question.getByRole("group", { name: "Order shelves" }).getByLabel("Remove this too").check();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Order a desk/]);
  await expect(list(page, "Today", "Waiting")).toHaveCount(0);
});

test("waiting for something outside Horizon", async ({ horizon, phone }) => {
  await horizon.addToday("Compare quotes");
  const page = await phone();
  await menu(page, "Compare quotes", "Wait for something else…");
  await page.getByLabel("Waiting for").fill("the estimate");
  await page.getByLabel("Remind me to check in").check();
  await page.getByRole("button", { name: "Start waiting" }).tap();
  await expect(list(page, "Today", "Waiting")).toContainText(["Waiting for the estimate"]);

  const dialog = await details(page, "Compare quotes");
  await dialog.getByRole("button", { name: "Got the estimate" }).tap();
  await dialog.getByRole("button", { name: "Close" }).tap();
  await expect(list(page, "Today", "To do")).toHaveText([/Compare quotes/]);
});
