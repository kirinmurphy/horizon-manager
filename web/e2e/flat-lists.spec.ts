import type { Page } from "@playwright/test";
import { card, details, expect, list, menu, openWaiting, queue, reminder, tab, test, type Horizon } from "./horizon.ts";

// The fixed clock reads Wednesday 3 March 2027, 15:00 UTC.
const TODAY = { kind: "day", period: "2027-03-03" } as const;
const TOMORROW = { kind: "day", period: "2027-03-04" } as const;
const FRIDAY = { kind: "day", period: "2027-03-05" } as const;
const WEEK = { kind: "week", period: "2027-03-01" } as const;

const rev = async (horizon: Horizon, id: string) => (await horizon.task(id)).task.rev;
const row = (page: Page, cardName: string, text: string) => list(page, cardName, "To do").filter({ hasText: text });
const highlighted = (page: Page, text: string) => page.locator(".task.highlighted", { hasText: text });
const wake = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("deadlines count down, and light up when they are close", async ({ horizon, phone }) => {
  const add = (text: string, deadline: string, deadlineTime?: string) =>
    horizon.act({ type: "create", text, card: TODAY, deadline, deadlineTime, confirm: true });
  await add("Pick up dry cleaning", "2027-03-03", "21:00");
  await add("Reply to the landlord", "2027-03-04");
  await add("File the form", "2027-03-05");
  await add("Send the letter", "2027-03-02");
  const page = await phone();
  await expect(row(page, "Today", "Pick up dry cleaning")).toContainText("Due in 6h");
  await expect(row(page, "Today", "Reply to the landlord")).toContainText("Due tomorrow");
  await expect(row(page, "Today", "File the form")).toContainText("Due Friday");
  await expect(row(page, "Today", "Send the letter")).toContainText("Overdue since yesterday");
  await expect(page.locator(".task.highlighted")).toHaveCount(2);
  await expect(highlighted(page, "Pick up dry cleaning")).toHaveCount(1);
  await expect(highlighted(page, "Send the letter")).toHaveCount(1);

  horizon.setClock("2027-03-03T19:30:00Z");
  await wake(page);
  await expect(row(page, "Today", "Pick up dry cleaning")).toContainText("Due in 1h 30m");
  horizon.setClock("2027-03-03T21:20:00Z");
  await wake(page);
  await expect(row(page, "Today", "Pick up dry cleaning")).toContainText("Overdue by 20m");
});

test("a countdown keeps going while the Mac cannot be reached", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Join the call", card: TODAY, deadline: "2027-03-03", deadlineTime: "15:30" });
  const page = await desktop();
  await expect(row(page, "Today", "Join the call")).toContainText("Due in 30m");
  await horizon.stop();
  await page.clock.install();
  await page.clock.setFixedTime(Date.now() + 10 * 60_000);
  await wake(page);
  await expect(row(page, "Today", "Join the call")).toContainText("Due in 20m");
});

test("short details share the line of their task until there is no room", async ({ horizon, phone }) => {
  await horizon.act({ type: "create", text: "Buy stamps", project: "Errands", card: TODAY, deadline: "2027-03-03" });
  const page = await phone();
  const bottoms = async () => {
    const text = await page.getByRole("button", { name: "Buy stamps", exact: true }).boundingBox();
    const deadline = await card(page, "Today").getByText("Due today").boundingBox();
    const project = await card(page, "Today").getByText("Errands").boundingBox();
    if (!text || !deadline || !project) throw new Error("not shown");
    return { text: text.y + text.height, deadline: deadline.y + deadline.height, project: project.y + project.height };
  };

  // Fonts differ in width between systems, so leave room to spare, then far too little.
  await page.setViewportSize({ width: 560, height: 800 });
  const wide = await bottoms();
  expect(wide.deadline).toBeLessThanOrEqual(wide.text);
  expect(wide.project).toBeLessThanOrEqual(wide.text);
  await page.setViewportSize({ width: 240, height: 800 });
  const narrow = await bottoms();
  expect(narrow.project).toBeGreaterThan(narrow.text);
});

test("a week shows the tasks of its later days, which stay on those days", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha");
  await horizon.act({ type: "create", text: "Any day", card: WEEK });
  await horizon.act({ type: "create", text: "Visit the market", card: FRIDAY });
  await horizon.act({ type: "create", text: "Pack a bag", card: TOMORROW });
  const page = await desktop();
  await tab(page, "Someday").click();
  await expect(card(page, "Someday")).toBeVisible();
  await expect(page.getByRole("region", { name: "Planned for later" })).toHaveCount(0);
  await tab(page, "Week").click();
  const week = list(page, "This Week", "To do");
  await expect(week).toHaveText([/Any day/, /Pack a bag\s*Tomorrow/, /Visit the market\s*Fri/]);

  // The order of the week covers only its own tasks.
  await week.nth(1).getByRole("button", { name: "Pack a bag", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await week.nth(1).getByRole("button", { name: "Actions for Pack a bag" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Move up" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(week).toHaveText([/Any day/, /Pack a bag/, /Visit the market/]);

  // Completing it here completes it on its day, and focus stays here.
  await week.nth(1).getByRole("checkbox").focus();
  await page.keyboard.press("Space");
  await expect(list(page, "This Week", "Completed").getByRole("checkbox", { name: "Reopen Pack a bag" })).toBeFocused();
  await tab(page, "Tomorrow").click();
  await expect(list(page, "Tomorrow", "Completed")).toHaveText([/Pack a bag/]);
  await tab(page, "Week").click();

  await menu(page, "Visit the market", "This Week");
  await expect(week).toHaveText([/Any day/, /Visit the market/]);
  await expect(week.nth(1)).not.toContainText("Fri");
});

test("dragging a day's task inside the week leaves it on its day", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Any day", card: WEEK });
  const id = await horizon.act({ type: "create", text: "Visit the market", card: FRIDAY });
  const page = await desktop();
  await tab(page, "Week").click();
  const drop = async (x: number, y: number) => {
    const from = await row(page, "This Week", "Visit the market").boundingBox();
    if (!from) throw new Error("nothing to drag");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
  };
  const other = await row(page, "This Week", "Any day").boundingBox();
  if (!other) throw new Error("no other row");
  await drop(other.x + other.width / 2, other.y + 3);
  await expect(row(page, "This Week", "Visit the market")).toContainText("Fri");
  expect((await horizon.task(id)).history).toHaveLength(1);

  const today = await tab(page, "Today").boundingBox();
  if (!today) throw new Error("no tab");
  await drop(today.x + today.width / 2, today.y + today.height / 2);
  await expect(row(page, "This Week", "Visit the market")).toHaveCount(0);
  await tab(page, "Today").click();
  await expect(list(page, "Today", "To do")).toHaveText([/Visit the market/]);
  expect((await horizon.task(id)).task.card).toEqual(TODAY);
});

test("the week's count covers what it lists", async ({ horizon, phone }) => {
  await horizon.addToday("Alpha");
  await horizon.act({ type: "create", text: "Any day", card: WEEK });
  const market = await horizon.act({ type: "create", text: "Visit the market", card: FRIDAY });
  await horizon.act({ type: "create", text: "Cook", card: FRIDAY, prereqId: market });
  const page = await phone();
  await expect(tab(page, /^Week 2 to do$/)).toBeVisible();
  await expect(tab(page, /^Today 1 to do$/)).toBeVisible();
});

test("a task leads to everything queued behind it", async ({ horizon, phone }) => {
  const measure = await horizon.act({ type: "create", text: "Measure the office", project: "Home office", card: TODAY });
  const desk = await horizon.act({ type: "create", text: "Order a desk", card: TODAY, prereqId: measure });
  await horizon.act({ type: "create", text: "Build the desk", card: { kind: "someday" }, prereqId: desk });
  const page = await phone();
  const toggle = card(page, "Today").getByRole("button", { name: /^Home office \(2 wtg\)/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(card(page, "Today").getByText("Order a desk")).toHaveCount(0);
  await toggle.tap();
  const behind = await queue(page, "Today", "Measure the office");
  await expect(behind).toHaveText([/^⏳Order a desk/, /Build the desk\s*Someday\s*Waits for Order a desk/]);

  const dialog = await details(page, "Order a desk");
  await dialog.getByRole("button", { name: "Stop waiting" }).tap();
  await dialog.getByRole("button", { name: "Close" }).tap();
  await expect(list(page, "Today", "To do")).toHaveText([/Measure the office\s*Home office/, /Order a desk\s*\(1 wtg\)/]);
});

test("a task that waits for something a card does not show is still found there", async ({ horizon, desktop }) => {
  const elsewhere = await horizon.act({ type: "create", text: "Hear from the bank", card: { kind: "month", period: "2027-04-01" } });
  await horizon.act({ type: "create", text: "Sign the lease", card: TODAY, prereqId: elsewhere });
  const [outside = ""] = await horizon.addToday("Choose a painter");
  await horizon.act({ type: "add_condition", taskId: outside, rev: await rev(horizon, outside), text: "the estimate" });
  const done = await horizon.act({ type: "create", text: "Prime the wall", card: { kind: "month", period: "2027-03-01" } });
  await horizon.act({ type: "create", text: "Paint the wall", card: TODAY, prereqId: done, delay: { kind: "days", n: 2 } });
  await horizon.act({ type: "complete", taskId: done, rev: await rev(horizon, done) });
  const page = await desktop();
  await expect(card(page, "Today").getByText("3 waiting on something else")).toBeVisible();
  await expect(list(page, "Today", "To do")).toHaveCount(0);
  await openWaiting(page, "Today");
  await expect(list(page, "Today", "Waiting")).toHaveText([/Waits for Hear from the bank/, /Waiting for the estimate/, /Ready .*after Prime the wall/]);

  const dialog = await details(page, "Choose a painter");
  await dialog.getByRole("button", { name: "Got the estimate" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Choose a painter/]);
});

test("people are ticked off like tasks", async ({ horizon, phone }) => {
  await horizon.act({ type: "save_contact", name: "Kim Example", flagged: true });
  await horizon.act({ type: "save_birthday", name: "Robin Example", month: 3, day: 3 });
  const page = await phone();
  await card(page, "Today").getByText("Get in touch with Kim Example").tap();
  await expect(page.getByRole("status")).toContainText("Contacted Kim Example");
  const people = card(page, "Today").getByRole("checkbox", { name: /^Contacted: / });
  const done = list(page, "Today", "Completed");
  await expect(done).toHaveText([/Get in touch with Kim Example/]);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(done).toHaveCount(0);

  for (const name of [/Robin Example/, /Kim Example/]) await people.and(page.getByRole("checkbox", { name })).tap();
  await expect(done).toHaveText([/Robin Example’s birthday is today/, /Get in touch with Kim Example/]);
  for (const person of await people.all()) await expect(person).toBeChecked();
  await page.reload();
  for (const name of [/Robin Example/, /Kim Example/]) await done.getByRole("checkbox", { name }).tap();
  await expect(done).toHaveCount(0);
  await expect(people).toHaveCount(2);
  for (const person of await people.all()) await expect(person).not.toBeChecked();
});

test("a desktop shows one list at a time too", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha");
  await horizon.act({ type: "create", text: "Later", card: { kind: "month", period: "2027-04-01" } });
  const page = await desktop();
  const cards = page.locator(".card:visible");
  await expect(cards).toHaveCount(1);
  await expect(card(page, "Today")).toBeVisible();
  await tab(page, "Someday").click();
  await expect(cards).toHaveCount(1);
  await expect(card(page, "Someday")).toBeVisible();

  // The button that leads elsewhere goes out of view, so focus follows.
  await page.getByRole("button", { name: /^April 2027/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "April 2027" })).toBeFocused();
  await expect(tab(page, /^Month/)).toHaveAttribute("aria-current", "page");
});

test("highlighted tasks go first, whatever highlights them", async ({ horizon, phone }) => {
  await horizon.addToday("Alpha");
  await horizon.act({ type: "create", text: "Join the call", card: TODAY, deadline: "2027-03-04", deadlineTime: "04:00", confirm: true });
  await horizon.act({ type: "create", text: "Any day", card: WEEK });
  await horizon.act({ type: "create", text: "Catch the train", card: TOMORROW, deadline: "2027-03-04", deadlineTime: "02:00" });
  const page = await phone();
  const rows = list(page, "Today", "To do");
  await expect(rows).toHaveText([/Alpha/, /Join the call/]);
  horizon.setClock("2027-03-03T17:00:00Z");
  await wake(page);
  await expect(rows).toHaveText([/Join the call/, /Alpha/]);
  await tab(page, "Week").tap();
  await expect(list(page, "This Week", "To do")).toHaveText([/Catch the train/, /Any day/]);
});

test("a highlight fills the row, first on its card", async ({ horizon, phone }) => {
  await horizon.addToday("Alpha", "Bravo");
  const page = await phone();
  await menu(page, "Bravo", "Highlight");
  await expect(list(page, "Today", "To do")).toHaveText([/Bravo \(high priority\)/, /Alpha/]);
  const fill = (text: string) =>
    row(page, "Today", text)
      .locator(".task")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(await fill("Bravo")).not.toBe(await fill("Alpha"));
  await menu(page, "Bravo", "Remove highlight");
  await expect(page.getByText("(high priority)")).toHaveCount(0);
});

test("a deadline on another card uses the same words", async ({ horizon, phone }) => {
  await horizon.act({ type: "create", text: "File the form", card: { kind: "someday" }, deadline: "2027-03-05", confirm: true });
  const page = await phone();
  await expect(reminder(page, "File the form")).toContainText("Due Friday, still in Someday");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`text is readable in ${colorScheme}`, async ({ horizon, browser }) => {
    const id = await horizon.act({ type: "create", text: "Send the letter", project: "Post", card: TODAY, deadline: "2027-03-02", confirm: true });
    await horizon.act({ type: "create", text: "Any answer", card: FRIDAY, prereqId: id });
    await horizon.act({ type: "create", text: "Pack a bag", project: "Trip", card: TOMORROW, deadline: "2027-03-12" });
    await horizon.act({ type: "create", text: "Learn to knit", card: { kind: "someday" } });
    const context = await browser.newContext({ colorScheme, viewport: { width: 1360, height: 900 } });
    const page = await context.newPage();
    await page.goto(horizon.url);
    await queue(page, "Today", "Send the letter");
    const faint = () => page.evaluate(lowContrast);
    expect(await faint()).toEqual([]);
    for (const dialog of ["Settings", "People"]) {
      await page.getByRole("button", { name: dialog }).click();
      await expect(page.getByRole("dialog").getByRole("heading", { level: 3 }).first()).toBeVisible();
      expect(await faint()).toEqual([]);
      await page.getByRole("button", { name: "Close" }).click();
    }
    await context.close();
  });
}

/** Text with less than 4.5:1 contrast against the nearest fill behind it. Runs in the page. */
function lowContrast(): string[] {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!canvas) throw new Error("no canvas");
  const rgba = (color: string) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data];
  };
  const luminance = (color: string) => {
    const [r = 0, g = 0, b = 0] = rgba(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = (element: Element | null): string => {
    if (!element) return "white";
    const fill = getComputedStyle(element).backgroundColor;
    return rgba(fill)[3] === 255 ? fill : behind(element.parentElement);
  };
  const scope = document.querySelector("dialog[open]") ?? document.body;
  return [...scope.querySelectorAll<HTMLElement>("*")]
    .filter((element) => element.checkVisibility() && !element.closest(":disabled, .hidden, option"))
    .filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()))
    .flatMap((element) => {
      const [a, b] = [luminance(getComputedStyle(element).color), luminance(behind(element))];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return ratio < 4.5 ? [`${element.textContent}: ${ratio.toFixed(2)}`] : [];
    });
}
