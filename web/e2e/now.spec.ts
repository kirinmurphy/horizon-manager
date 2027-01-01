import type { Locator, Page } from "@playwright/test";
import type { Home } from "../src/api.ts";
import { act, card, close, closeTopic, drag, expect, history, list, openReminders, openTopic, panel, reminders, setLevel, tab, test, type Horizon, waiting } from "./horizon.ts";

// The fixed clock reads Wednesday 3 March 2027, 15:00 UTC.
const NOW = { kind: "now" } as const;
const SOON = { kind: "soon" } as const;
const EVENTUALLY = { kind: "eventually" } as const;

const row = (page: Page, text: string) => card(page, "Next").getByRole("listitem").filter({ hasText: text });
/** The rows on screen with this level, by its number. */
const atLevel = (page: Page, level: 1 | 2) => page.locator(`.task[data-level="${level}"]:visible`);
const wake = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/** Finishes a task whose follow-up starts two days later, and moves on to that day. */
async function finishedWait(horizon: Horizon) {
  const [measure = ""] = await horizon.add(SOON, "Order the desk");
  const build = await horizon.act({ type: "create", text: "Build the desk", prereqId: measure, delay: { kind: "days", n: 2 } });
  await horizon.act({ type: "complete", taskId: measure, rev: await horizon.rev(measure) });
  horizon.setClock("2027-03-05T09:00:00Z");
  return build;
}

test("a close deadline shows in Next while the task stays in its list", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Trip", "eventually", "Book the train");
  const [book = ""] = tasks;
  await horizon.act({ type: "edit", taskId: book, rev: await horizon.rev(book), deadline: "2027-03-20" });
  await horizon.add(NOW, "Water the plants");
  const page = await desktop();
  await expect(list(page, "Next", "To do")).toHaveText([/Water the plants/]);

  horizon.setClock("2027-03-13T09:00:00Z");
  await wake(page);
  await expect(list(page, "Next", "To do")).toHaveText([/Water the plants/, /Book the train.*Due Mar 20.*Trip/]);
  expect((await horizon.task(book)).task).toMatchObject({ home: { kind: "topic" } });
  await openTopic(page, "Eventually", "Trip");
  await expect(list(page, "Trip", "To do")).toHaveText([/Book the train/]);
  await closeTopic(page, "Trip");

  // Completing it in Next completes it in its topic.
  await tab(page, "Next").click();
  await page.getByRole("checkbox", { name: "Complete Book the train" }).filter({ visible: true }).click();
  await expect(list(page, "Next", "Completed")).toHaveText([/Book the train/]);
  await openTopic(page, "Eventually", "Trip");
  await expect(list(page, "Trip", "Completed")).toHaveText([/Book the train/]);
});

test("in Next, rows go by level, and other lists' tasks after its own", async ({ horizon, desktop }) => {
  const add = (text: string, home: Home, deadline?: string) => horizon.act({ type: "create", text, home, deadline });
  await add("Return the books", SOON, "2027-03-03");
  await add("Pay the water bill", SOON, "2027-03-05");
  await add("Find a glasses place", NOW);
  await add("Send the letter", NOW, "2027-03-02");
  await add("Reply to the landlord", NOW, "2027-03-04");
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  const order = [/Send the letter/, /Return the books.*Due today.*Soon/, /Reply to the landlord/, /Find a glasses place/, /Pay the water bill.*Due Friday.*Soon/];
  await expect(rows).toHaveText(order);
  await expect(atLevel(page, 2)).toHaveText([/Send the letter! \(Urgent\)/, /Return the books! \(Urgent\)/]);
  await expect(atLevel(page, 1)).toHaveText([/Reply to the landlord \(Priority\)/]);

  // A task that is here for its date has no place of its own.
  await panel(page, "Pay the water bill");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Move up" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close" }).click();
  await drag(page, rows.filter({ hasText: "Pay the water bill" }), rows.filter({ hasText: "Find a glasses place" }), 0.1);
  await expect(rows).toHaveText(order);
});

test("lists have no headings of their own, whatever they hold", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "complete", taskId: alpha, rev: await horizon.rev(alpha) });
  await horizon.act({ type: "create", text: "Pay the bill", home: SOON, deadline: "2027-03-05" });
  const { tasks } = await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  const [book = ""] = tasks;
  await horizon.act({ type: "complete", taskId: book, rev: await horizon.rev(book) });
  const page = await desktop();
  await expect(list(page, "Next", "To do")).toHaveCount(2);
  await expect(list(page, "Next", "Completed")).toHaveCount(1);
  await expect(card(page, "Next").getByRole("heading")).toHaveCount(0);
  await openTopic(page, "Soon", "Trip");
  await expect(list(page, "Trip", "Completed")).toHaveCount(1);
  await expect(card(page, "Trip").getByRole("heading")).toHaveText(["Trip"]);
  await closeTopic(page, "Trip");
  await expect(card(page, "Soon").getByRole("heading")).toHaveCount(0);
});

test("a reminder is one folded line that opens to show its answers", async ({ horizon, desktop }) => {
  await finishedWait(horizon);
  const page = await desktop();
  const asks = reminders(page, "Did it come through?");
  const line = asks.getByText("Did “Order the desk” come through?");
  const yes = asks.getByRole("button", { name: "Yes, “Order the desk” came through" });
  await expect(line).toBeVisible();
  await expect(asks).toContainText("Wait is over");
  await expect(yes).toBeHidden();
  await line.click();
  await expect(yes).toBeVisible();
  await line.click();
  await expect(yes).toBeHidden();
  await asks.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(yes).toBeVisible();
});

test("a deadline passes back through the tasks that must come first", async ({ horizon, desktop }) => {
  const [measure = ""] = await horizon.add(SOON, "Measure the room");
  const order = await horizon.act({ type: "create", text: "Order the desk", prereqId: measure });
  await horizon.act({ type: "create", text: "Build the desk", prereqId: order, deadline: "2027-03-12" });
  const page = await desktop();
  // Three days are left between tasks unless the wait itself is longer.
  await expect(list(page, "Next", "To do")).toHaveText([/Measure the room\s*Due Saturday\s*2 waiting/]);
  await expect(list(page, "Next", "To do")).not.toContainText("for Order the desk");
  await expect(await waiting(page, "Soon")).toHaveText([
    /Order the desk.*Due Tuesday/,
    /Build the desk.*Due Mar 12/,
  ]);

  horizon.setClock("2027-03-08T09:00:00Z");
  await wake(page);
  await tab(page, "Next").click();
  await expect(row(page, "Measure the room").first()).toContainText("Overdue since Saturday");
});

test("deadlines count down, and raise their tasks from the day before", async ({ horizon, phone }) => {
  const add = (text: string, deadline: string, deadlineTime?: string) =>
    horizon.act({ type: "create", text, home: NOW, deadline, deadlineTime });
  await add("Pick up dry cleaning", "2027-03-03", "21:00");
  await add("Reply to the landlord", "2027-03-04");
  await add("File the form", "2027-03-05");
  await add("Send the letter", "2027-03-02");
  const page = await phone();
  await expect(row(page, "Pick up dry cleaning")).toContainText("Due in 6h");
  await expect(row(page, "Reply to the landlord")).toContainText("Due tomorrow");
  await expect(row(page, "File the form")).toContainText("Due Friday");
  await expect(row(page, "Send the letter")).toContainText("Overdue since yesterday");
  await expect(atLevel(page, 2)).toHaveText([/Pick up dry cleaning/, /Send the letter/]);
  await expect(atLevel(page, 1)).toHaveText([/Reply to the landlord/]);

  horizon.setClock("2027-03-03T19:30:00Z");
  await wake(page);
  await expect(row(page, "Pick up dry cleaning")).toContainText("Due in 1h 30m");
  horizon.setClock("2027-03-03T21:20:00Z");
  await wake(page);
  await expect(row(page, "Pick up dry cleaning")).toContainText("Overdue by 20m");
});

test("a countdown keeps going while the Mac cannot be reached", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Join the call", home: NOW, deadline: "2027-03-03", deadlineTime: "15:30" });
  const page = await desktop();
  await expect(row(page, "Join the call")).toContainText("Due in 30m");
  await horizon.stop();
  await page.clock.install();
  await page.clock.setFixedTime(Date.now() + 10 * 60_000);
  await wake(page);
  await expect(row(page, "Join the call")).toContainText("Due in 20m");
});

test("short details share the line of their task until there is no room", async ({ horizon, phone }) => {
  const { tasks } = await horizon.topic("Errands", "soon", "Buy stamps");
  const [id = ""] = tasks;
  await horizon.act({ type: "edit", taskId: id, rev: await horizon.rev(id), deadline: "2027-03-03" });
  const page = await phone();
  const bottoms = async () => {
    const text = await card(page, "Next").getByRole("button", { name: /^Buy stamps/ }).boundingBox();
    const deadline = await card(page, "Next").getByText("Due today").boundingBox();
    const topic = await card(page, "Next").getByText("Errands").boundingBox();
    if (!text || !deadline || !topic) throw new Error("not shown");
    return { text: text.y + text.height, deadline: deadline.y + deadline.height, topic: topic.y + topic.height };
  };

  // Fonts differ in width between systems, so leave room to spare, then far too little.
  await page.setViewportSize({ width: 700, height: 800 });
  const wide = await bottoms();
  expect(wide.deadline).toBeLessThanOrEqual(wide.text);
  expect(wide.topic).toBeLessThanOrEqual(wide.text);
  await horizon.act({ type: "edit", taskId: id, rev: await horizon.rev(id), text: "Buy stamps for all of the letters and the parcels" });
  await wake(page);
  await expect(card(page, "Next").getByRole("button", { name: "Buy stamps for all of the letters and the parcels (Urgent)", exact: true })).toBeVisible();
  // The topic stays beside the name, and the date goes below it.
  await page.setViewportSize({ width: 520, height: 800 });
  const medium = await bottoms();
  expect(medium.deadline).toBeGreaterThan(medium.text);
  expect(medium.topic).toBeLessThanOrEqual(medium.text);
  // On a phone, the name has its row and the rest shares the next one.
  await page.setViewportSize({ width: 375, height: 800 });
  const narrow = await bottoms();
  expect(narrow.deadline).toBeGreaterThan(narrow.text);
  expect(Math.abs(narrow.topic - narrow.deadline)).toBeLessThan(6);
});

test("rows reach both edges of their list and of an open topic", async ({ horizon, phone, desktop }) => {
  await horizon.addNow("Alpha");
  await horizon.topic("Trip", "soon", "Pack");
  for (const page of [await phone(), await desktop()]) {
    const edges = async (name: string) => {
      const box = await card(page, name).boundingBox();
      const line = await list(page, name, "To do").first().boundingBox();
      if (!box || !line) throw new Error("not shown");
      expect([line.x, line.width]).toEqual([box.x, box.width]);
      return box.width;
    };
    const width = await edges("Next");
    await openTopic(page, "Soon", "Trip");
    expect(await edges("Trip")).toBeCloseTo(width * 0.9, 0);
  }
});

test("the form for a yearly date takes one row, or two when there is little room", async ({ phone, desktop }) => {
  for (const [page, rows] of [[await phone(), 2], [await desktop(), 1]] as const) {
    await tab(page, "Annually").click();
    const form = card(page, "Annually").getByRole("form", { name: "Add a yearly date" });
    const box = async (part: Locator) => (await part.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const [name, month, notice, add] = [
      await box(form.getByLabel("Event name")),
      await box(form.getByLabel("Month")),
      await box(form.getByLabel("Days Notice")),
      await box(form.getByRole("button", { name: "Add" })),
    ];
    const whole = await box(form);
    expect(Math.abs(add.y - month.y)).toBeLessThan(6);
    expect(Math.abs(notice.y - month.y)).toBeLessThan(6);
    expect(add.x + add.width).toBeCloseTo(whole.x + whole.width, 0);
    if (rows === 1) expect(Math.abs(name.y - month.y)).toBeLessThan(6);
    else expect(name.width).toBeCloseTo(whole.width, 0);
    expect(name.width).toBeGreaterThan(month.width + notice.width);
  }
});

test("a finished wait asks before the next task can start", async ({ horizon, phone }) => {
  await finishedWait(horizon);
  const page = await phone();
  const asks = reminders(page, "Did it come through?");
  await expect(asks).toContainText("Did “Order the desk” come through?");
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "Waiting")).toHaveText([/Build the desk/]);

  await tab(page, "Next").tap();
  await openReminders(page, "Did it come through?");
  await asks.getByRole("button", { name: "Yes, “Order the desk” came through" }).tap();
  await expect(asks).toHaveCount(0);
  await tab(page, "Soon").tap();
  await expect(list(page, "Soon", "To do")).toHaveText([/Build the desk\s*Ready/]);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).tap();
  await tab(page, "Next").tap();
  await expect(asks).toBeVisible();
});

test("Escape closes the form for more time from the button that opened it", async ({ horizon, desktop }) => {
  await finishedWait(horizon);
  const page = await desktop();
  const asks = reminders(page, "Did it come through?");
  await openReminders(page, "Did it come through?");
  const more = asks.getByRole("button", { name: "More time for “Order the desk”" });
  await more.press("Enter");
  await expect(asks.getByLabel("Ask again on")).toBeVisible();
  await expect(more).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(asks.getByLabel("Ask again on")).toHaveCount(0);
  await expect(more).toBeFocused();
});

test("a wait can be given more time, and is asked about again then", async ({ horizon, desktop }) => {
  await finishedWait(horizon);
  const page = await desktop();
  const asks = reminders(page, "Did it come through?");
  await openReminders(page, "Did it come through?");
  await asks.getByRole("button", { name: "More time for “Order the desk”" }).click();
  await expect(asks.getByLabel("Ask again on")).toHaveValue("2027-03-12");
  await asks.getByLabel("Ask again on").fill("2027-03-08");
  await asks.getByRole("button", { name: "Save date" }).click();
  await expect(asks).toHaveCount(0);
  horizon.setClock("2027-03-08T00:00:01Z");
  await wake(page);
  await expect(asks).toContainText("Did “Order the desk” come through?");
});

test("more time for a wait that still counts is suggested from the day it would ask", async ({ horizon, desktop }) => {
  const [visa = ""] = await horizon.addNow("Visa");
  const delay = { kind: "days", n: 21 } as const;
  await horizon.act({ type: "create", text: "Flights", prereqId: visa, delay, deadline: "2027-03-10" });
  await horizon.act({ type: "complete", taskId: visa, rev: await horizon.rev(visa) });
  const page = await desktop();
  const held = reminders(page, "Held up");
  await expect(held).toContainText("Horizon asks Mar 24");
  await openReminders(page, "Held up");
  await held.getByRole("button", { name: "More time for “Visa”" }).click();
  await expect(held.getByLabel("Ask again on")).toHaveValue("2027-03-31");
});

test("the keyboard keeps its place as a yearly date is edited", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Robin Example", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  const edit = annual.getByRole("button", { name: "Edit Robin Example" });
  const name = annual.getByRole("form", { name: "Edit Robin Example" }).getByLabel("Event name");
  await edit.press("Enter");
  await expect(name).toBeFocused();
  await annual.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(edit).toBeFocused();
  await edit.press("Enter");
  await name.press("Enter");
  await expect(edit).toBeFocused();
});

test("the keyboard keeps its place when the screen is slow to follow", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Robin Example", month: 5, day: 4 });
  const page = await desktop();
  // Holds back every frame until the test lets them all through.
  await page.evaluate(() => {
    const held: FrameRequestCallback[] = [];
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) => held.push(run);
    window.addEventListener("release", () => frame((at) => held.forEach((run) => run(at))));
  });
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  const edit = annual.getByRole("button", { name: "Edit Robin Example" });
  await edit.press("Enter");
  await annual.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(edit).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("release")));
  await expect(edit).toBeFocused();
});

test("the keyboard keeps its place when a wait is given more time", async ({ horizon, desktop }) => {
  await finishedWait(horizon);
  const page = await desktop();
  const asks = reminders(page, "Did it come through?");
  await openReminders(page, "Did it come through?");
  await asks.getByRole("button", { name: "More time for “Order the desk”" }).press("Enter");
  await asks.getByRole("button", { name: "Save date" }).press("Enter");
  await expect(asks).toHaveCount(0);
  await expect(tab(page, "Next")).toBeFocused();
});

test("a question about a wait shows the date of the task behind it", async ({ horizon, desktop }) => {
  const [order = ""] = await horizon.add(SOON, "Order the desk");
  await horizon.act({ type: "create", text: "Build the desk", prereqId: order, delay: { kind: "days", n: 2 }, deadline: "2027-03-04" });
  await horizon.act({ type: "complete", taskId: order, rev: await horizon.rev(order) });
  horizon.setClock("2027-03-05T09:00:00Z");
  const page = await desktop();
  await expect(reminders(page, "Did it come through?")).toContainText("Due yesterday, at risk");
});

test("the button that adds a task keeps its word whole", async ({ phone, desktop }) => {
  for (const page of [await phone(), await desktop()]) {
    const add = card(page, "Next").getByRole("button", { name: "Add", exact: true });
    const lines = await add.evaluate((button) => {
      const text = document.createRange();
      text.selectNodeContents(button);
      return text.getClientRects().length;
    });
    expect(lines).toBe(1);
  }
});

test("a task that waits with a close date says what holds it up", async ({ horizon, desktop }) => {
  const [order = ""] = await horizon.add(SOON, "Order the desk");
  await horizon.act({ type: "create", text: "Build the desk", prereqId: order, delay: { kind: "days", n: 5 }, deadline: "2027-03-06" });
  await horizon.act({ type: "complete", taskId: order, rev: await horizon.rev(order) });
  const page = await desktop();
  const held = reminders(page, "Held up").getByRole("listitem");
  await expect(held).toHaveText([/Build the desk.*Due Saturday, at risk/]);

  await openReminders(page, "Held up");
  await held.getByRole("button", { name: "It came through, “Order the desk” came through" }).click();
  await expect(held).toHaveCount(0);
  await expect(list(page, "Next", "To do")).toHaveText([/Build the desk/]);
});

/** Adds a task that has to wait a day after others, which are done. */
async function afterWaits(horizon: Horizon, text: string, ...before: string[]) {
  const task = await horizon.act({ type: "create", text, home: SOON });
  for (const prereqId of await horizon.add(SOON, ...before)) {
    await horizon.act({ type: "link", taskId: task, prereqId, rev: await horizon.rev(task), delay: { kind: "days", n: 1 } });
    await horizon.act({ type: "complete", taskId: prereqId, rev: await horizon.rev(prereqId) });
  }
  return task;
}

test("a held-up task is one line, which opens to say what its date is for", async ({ horizon, phone, desktop }) => {
  const desk = await afterWaits(horizon, "Order the standing desk for the new office", "Ask for the estimate");
  await horizon.act({ type: "create", text: "Move the computer to the new office", prereqId: desk, deadline: "2027-03-08" });
  await horizon.addNow("Alpha");
  for (const page of [await phone(), await desktop()]) {
    const held = reminders(page, "Held up").getByRole("listitem");
    await expect(held.getByText("Due Friday", { exact: true })).toBeVisible();
    const line = await held.boundingBox();
    const task = await row(page, "Alpha").boundingBox();
    if (!line || !task) throw new Error("not shown");
    expect(line.height).toBeLessThanOrEqual(task.height);
    await openReminders(page, "Held up");
    await expect(held.getByText("Due Friday for Move the computer to the new office")).toBeVisible();
  }
});

test("the keyboard goes on to what else holds a task up", async ({ horizon, desktop }) => {
  const desk = await afterWaits(horizon, "Order the desk", "Estimate", "Permit", "Measurements");
  await horizon.act({ type: "edit", taskId: desk, rev: await horizon.rev(desk), deadline: "2027-03-05" });
  const page = await desktop();
  const held = reminders(page, "Held up");
  const got = (text: string) => held.getByRole("button", { name: `It came through, “${text}” came through` });
  await openReminders(page, "Held up");
  await got("Permit").press("Enter");
  await expect(got("Permit")).toHaveCount(0);
  await expect(got("Measurements")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(got("Measurements")).toHaveCount(0);
  await expect(got("Estimate")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(held).toHaveCount(0);
  await expect(tab(page, "Next")).toBeFocused();
});

test("the keyboard keeps its place in a task as what it used goes away", async ({ horizon, desktop }) => {
  await finishedWait(horizon);
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Build the desk");
  const wait = dialog.getByRole("list", { name: "Waits for" }).getByRole("listitem");
  await dialog.getByRole("button", { name: /^(Change|Add) (the|a) wait for/ }).press("Enter");
  await dialog.getByRole("button", { name: "Save wait" }).press("Enter");
  await expect(dialog.getByRole("button", { name: /^(Change|Add) (the|a) wait for/ })).toBeFocused();
  const came = dialog.getByRole("button", { name: "It came through" });
  // A button does nothing while the change before it is being saved.
  await expect(came).toBeEnabled();
  await came.press("Enter");
  await expect(came).toHaveCount(0);
  await expect(wait.locator(":focus")).toHaveCount(1);
  const stop = dialog.getByRole("button", { name: /^Unlink/ });
  await expect(stop).toBeEnabled();
  await stop.press("Enter");
  await expect(wait).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Add a follow up task" })).toBeFocused();
});

test("the tasks a task is linked to are ordinary rows in its panel", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Desk", "soon", "Measure", "Order", "Build");
  const [measure = "", order = "", build = ""] = tasks;
  await horizon.act({ type: "link", taskId: order, rev: await horizon.rev(order), prereqId: measure });
  await horizon.act({ type: "link", taskId: build, rev: await horizon.rev(build), prereqId: order });
  const page = await desktop();
  await openTopic(page, "Soon", "Desk");
  const dialog = await panel(page, "Order");
  const before = dialog.getByRole("list", { name: "Waits for" }).getByRole("listitem");
  const after = dialog.getByRole("list", { name: "Waiting for this" }).getByRole("listitem");
  await expect(before).toHaveText([/Measure.*Desk.*Unlink/]);
  await expect(after).toHaveText([/Build.*Waits for Order.*Unlink/]);
  // What waits cannot be done yet, here as in its list.
  await expect(after.getByRole("checkbox")).toBeDisabled();

  await before.getByRole("button", { name: "Measure", exact: true }).press("c");
  await expect(before).toContainText("Priority");
  await before.getByRole("checkbox").click();
  await expect(before.getByRole("checkbox", { name: "Reopen Measure" })).toBeChecked();
  await expect(dialog.getByText("To do in")).toBeVisible();

  // The topic of a row opens in place of the panel.
  await after.getByRole("button", { name: "Open the topic Desk" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card(page, "Desk")).toBeVisible();
});

test("a removed task still shows what it waits for", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Desk", "soon", "Measure", "Order");
  const [measure = "", order = ""] = tasks;
  await horizon.act({ type: "link", taskId: order, rev: await horizon.rev(order), prereqId: measure });
  await horizon.act({ type: "remove", taskId: order, rev: await horizon.rev(order) });
  const page = await desktop();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page.getByText("Removed tasks").click();
  await page.getByRole("dialog").getByRole("button", { name: "Order" }).click();
  const dialog = page.getByRole("dialog", { name: "Task" });
  const before = dialog.getByRole("list", { name: "Waits for" }).getByRole("listitem");
  await expect(before).toHaveText(["Measure"]);
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(before).toHaveText([/Measure.*Desk.*Unlink/]);
});

test("the places to move to do not open again after a task is deleted and restored", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  // Unsaved text keeps the panel open.
  await dialog.getByLabel("Note").fill("Ask first");
  const move = dialog.getByRole("button", { name: "Move", exact: true });
  await move.click();
  await dialog.getByRole("button", { name: "Delete Task" }).click();
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(move).toHaveAttribute("aria-expanded", "false");
});

test("a task opens together with what it is linked to", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Desk", "soon", "Measure", "Order");
  const [measure = "", order = ""] = tasks;
  await horizon.act({ type: "link", taskId: order, rev: await horizon.rev(order), prereqId: measure });
  const page = await desktop();
  await openTopic(page, "Soon", "Desk");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/tasks/*/linked", async (route) => (await held, route.continue()));
  const answered = page.waitForResponse(`**/api/tasks/${order}`);
  await list(page, "Desk", "Waiting").getByRole("button", { name: "Order", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Task" });
  await answered;
  await expect(dialog.getByText("Loading…")).toBeVisible();
  await expect(dialog.getByLabel("Note")).toHaveCount(0);
  release();
  await expect(dialog.getByLabel("Note")).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Waits for" })).toBeVisible();
});

test("on a phone, what a wait means is explained inside every form that asks for one", async ({ horizon, phone }) => {
  const [measure = "", order = ""] = await horizon.addNow("Measure", "Order");
  await horizon.act({ type: "link", taskId: order, rev: await horizon.rev(order), prereqId: measure });
  const page = await phone();
  await tab(page, "Soon").tap();
  const task = await panel(page, "Order");
  const isExplained = async (form: Locator) => {
    await form.getByRole("button", { name: "About waits" }).tap();
    const text = await form.getByRole("tooltip").boundingBox();
    const icon = await form.getByRole("button", { name: "About waits" }).boundingBox();
    const unit = await form.getByLabel("Unit").boundingBox();
    const around = await form.boundingBox();
    if (!text || !icon || !unit || !around) throw new Error("not shown");
    expect(text.x).toBeGreaterThanOrEqual(around.x);
    expect(text.x + text.width).toBeLessThanOrEqual(around.x + around.width);
    // To the right of the fields, not below them.
    expect(icon.x).toBeGreaterThanOrEqual(unit.x + unit.width);
  };
  await task.getByRole("button", { name: "Add a wait for “Measure”" }).tap();
  await isExplained(task);
  await task.getByRole("button", { name: "Add a follow up task" }).tap();
  await isExplained(page.getByRole("dialog", { name: "Add a follow up task" }));
});

test("the badge of a list leads there, also from a task", async ({ horizon, desktop }) => {
  const [measure = ""] = await horizon.add(SOON, "Measure");
  await horizon.act({ type: "create", text: "Order", prereqId: measure });
  await horizon.act({ type: "edit", taskId: measure, rev: await horizon.rev(measure), deadline: "2027-03-04" });
  const { tasks } = await horizon.topic("Desk", "eventually", "Paint");
  const [paint = ""] = tasks;
  await horizon.act({ type: "move", taskId: paint, rev: await horizon.rev(paint), home: NOW });
  const page = await desktop();
  const current = (name: string) => expect(tab(page, name)).toHaveAttribute("aria-current", "page");
  await row(page, "Measure").getByRole("button", { name: "Go to Soon" }).click();
  await current("Soon");
  const dialog = await panel(page, "Order");
  await dialog.getByRole("button", { name: "Go to Soon" }).first().click();
  await expect(dialog).toHaveCount(0);
  await openTopic(page, "Eventually", "Desk");
  await card(page, "Desk").getByRole("button", { name: "Go to Next" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await current("Next");
});

test("the keyboard keeps its place as a task is reopened", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "complete", taskId: alpha, rev: await horizon.rev(alpha) });
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  await dialog.getByRole("button", { name: "Reopen" }).press("Enter");
  await expect(dialog.getByRole("button", { name: "Move", exact: true })).toBeFocused();
});

test("a task that must come first is an ordinary one, with a date of its own", async ({ horizon, desktop }) => {
  await horizon.addNow("Compare quotes");
  const page = await desktop();
  await act(page, "Compare quotes", "Add a task to do first");
  const task = page.getByRole("dialog", { name: "Task", exact: true });
  const form = page.getByRole("dialog", { name: "Add a task to do first" });
  await form.getByRole("textbox", { name: "Task to do first" }).fill("Get the second estimate");
  await form.getByLabel("Deadline").fill("2027-03-05");
  await expect(form).toContainText("“Compare quotes” waits for “Get the second estimate”");
  await form.getByLabel("Make a topic for them").check();
  await form.getByLabel("Topic name").fill("New roof");
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(task.getByRole("button", { name: "Get the second estimate", exact: true })).toBeVisible();
  await close(task);
  // The task that has to wait leaves Next, and the one before it shows there for its date.
  await expect(list(page, "Next", "To do")).toHaveText([/Get the second estimate\s*Due Friday\s*New roof/]);

  await openTopic(page, "Soon", "New roof");
  await expect(await waiting(page, "New roof")).toHaveText([/Compare quotes.*Waits for Get the second estimate/]);
  await card(page, "New roof").getByRole("checkbox", { name: "Complete Get the second estimate" }).click();
  await expect(list(page, "New roof", "To do")).toHaveText([/Compare quotes\s*Ready/]);
});

test("a yearly date is added, reminds before its day, and is ticked off", async ({ horizon, phone }) => {
  const page = await phone();
  await tab(page, "Annually").tap();
  const form = page.getByRole("form", { name: "Add a yearly date" });
  await form.getByLabel("Event name").fill("Robin Birthday");
  await form.getByLabel("Month").selectOption("3");
  await form.getByLabel("Day", { exact: true }).fill("10");
  await form.getByLabel("Days Notice").fill("4");
  await form.getByRole("button", { name: "Add" }).tap();
  await expect(list(page, "Annually", "Yearly dates")).toHaveText(["Robin BirthdayMarch 10"]);

  await tab(page, "Next").tap();
  const due = list(page, "Next", "To do");
  await expect(due).toHaveCount(0);
  horizon.setClock("2027-03-06T09:00:00Z");
  await wake(page);
  await expect(due).toHaveText([/Robin Birthday.*Wed, Mar 10/]);
  await due.getByRole("checkbox", { name: "Done: Robin Birthday" }).tap();
  await expect(due).toHaveCount(0);
  await expect(list(page, "Next", "Completed")).toHaveText([/Robin Birthday/]);
  horizon.setClock("2027-03-10T09:00:00Z");
  await wake(page);
  await expect(list(page, "Next", "Completed")).toHaveCount(0);
  await expect(due).toHaveCount(0);
});

test("a yearly date can be corrected and deleted", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Smoke alarm check", month: 11, day: 1 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Edit Smoke alarm check" }).click();
  const form = annual.getByRole("form", { name: "Edit Smoke alarm check" });
  await form.getByLabel("Day", { exact: true }).fill("2");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(list(page, "Annually", "Yearly dates")).toHaveText([/Smoke alarm check.*November 2/]);
  await annual.getByRole("button", { name: "Delete Smoke alarm check" }).click();
  await annual.getByRole("button", { name: "Delete yearly date" }).click();
  await expect(list(page, "Annually", "Yearly dates")).toHaveCount(0);
});

test("a yearly date keeps its buttons beside a long name on a phone", async ({ horizon, phone }) => {
  await horizon.act({ type: "save_annual", name: "Renew the travel insurance", month: 9, day: 20 });
  const page = await phone();
  await tab(page, "Annually").tap();
  const annual = card(page, "Annually");
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 700 });
    const name = await annual.getByText("Renew the travel insurance").boundingBox();
    const button = await annual.getByRole("button", { name: "Edit Renew the travel insurance" }).boundingBox();
    expect(button?.x, `${width}`).toBeGreaterThan((name?.x ?? Infinity) + (name?.width ?? 0));
  }
});

test("only its checkbox ticks off a yearly date, like a task", async ({ horizon, phone }) => {
  await horizon.act({ type: "save_annual", name: "Robin Birthday", month: 3, day: 3 });
  await horizon.act({ type: "save_annual", name: "Dan and Em Anniversary", month: 3, day: 4 });
  const page = await phone();
  await expect(list(page, "Next", "To do")).toHaveText([/Robin Birthday! \(Urgent\)\s*Today/, /Dan and Em Anniversary \(Priority\)\s*Tomorrow/]);
  // Its name opens it, and leaves it as it is.
  await card(page, "Next").getByRole("button", { name: /^Dan and Em Anniversary/ }).tap();
  await expect(page.getByRole("dialog").getByLabel("Event name")).toHaveValue("Dan and Em Anniversary");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
  await expect(card(page, "Next").getByRole("checkbox", { name: "Done: Dan and Em Anniversary" })).not.toBeChecked();
  await card(page, "Next").getByRole("checkbox", { name: "Done: Dan and Em Anniversary" }).tap();
  await expect(page.getByRole("status")).toContainText("Checked off Dan and Em Anniversary");
  const ticks = card(page, "Next").getByRole("checkbox", { name: /^Done: / });
  const done = list(page, "Next", "Completed");
  await expect(done).toHaveText([/Dan and Em Anniversary/]);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(done).toHaveCount(0);

  for (const name of [/Robin/, /Dan and Em/]) await ticks.and(page.getByRole("checkbox", { name })).tap();
  await expect(done).toHaveText([/Robin Birthday/, /Dan and Em Anniversary/]);
  await page.reload();
  for (const name of [/Robin/, /Dan and Em/]) await done.getByRole("checkbox", { name }).tap();
  await expect(done).toHaveCount(0);
  await expect(ticks).toHaveCount(2);
  for (const tick of await ticks.all()) await expect(tick).not.toBeChecked();
});

test("a yearly date is edited and moved from Next", async ({ horizon, desktop, phone }) => {
  await horizon.act({ type: "save_annual", name: "Robin Birthday", month: 3, day: 9, notice: 10 });
  await horizon.topic("Garden", "soon");
  await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "create", text: "Pay the bill", home: SOON, deadline: "2027-03-08" });
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  // It starts after what Next holds, and before what is there for its date.
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Robin Birthday/, /Pay the bill/]);
  await drag(page, row("Robin"), row("Alpha"), 0.4);
  await expect(rows).toHaveText([/Robin Birthday/, /Alpha/, /Bravo/, /Pay the bill/]);
  // It takes no task in, and goes in no list or topic.
  await drag(page, row("Bravo"), row("Robin"), 0.6);
  await expect(rows).toHaveText([/Robin Birthday/, /Bravo/, /Alpha/, /Pay the bill/]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await drag(page, row("Robin"), tab(page, "Soon"), 0.5);
  await expect(rows).toHaveCount(4);
  await row("Robin").getByRole("button").press("Alt+ArrowDown");
  await expect(rows).toHaveText([/Bravo/, /Robin Birthday/, /Alpha/, /Pay the bill/]);

  const onPhone = await phone();
  await card(onPhone, "Next").getByRole("button", { name: "Robin Birthday" }).tap();
  const popup = onPhone.getByRole("dialog", { name: "Robin Birthday" });
  await popup.getByRole("button", { name: "Move down" }).tap();
  await expect(list(onPhone, "Next", "To do")).toHaveText([/Bravo/, /Alpha/, /Robin Birthday/, /Pay the bill/]);
  await expect(popup.getByRole("button", { name: "Move down" })).toBeDisabled();
  // Moving it is not a change to it, so the form still saves.
  await popup.getByLabel("Day", { exact: true }).fill("4");
  await popup.getByRole("button", { name: "Save" }).tap();
  await expect(popup).toHaveCount(0);
  await expect(list(onPhone, "Next", "To do").first()).toHaveText(/Robin Birthday \(Priority\)\s*Tomorrow/);
});

test("a yearly date within a week stands out, and none shows a year", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Robin Birthday", month: 3, day: 4 });
  await horizon.act({ type: "save_annual", name: "Sam Birthday", month: 3, day: 10 });
  await horizon.act({ type: "save_annual", name: "Dan and Em Anniversary", month: 3, day: 11, notice: 30 });
  await horizon.act({ type: "save_annual", name: "Renew the pass", month: 1, day: 20 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const rows = list(page, "Annually", "Yearly dates");
  await expect(rows).toHaveText(["Robin BirthdayTomorrow", "Sam BirthdayMarch 10", "Dan and Em AnniversaryMarch 11", "Renew the passJanuary 20"]);
  const weights = await rows.locator("small").evaluateAll((dates) => dates.map((date) => getComputedStyle(date).fontWeight));
  expect(weights).toEqual(["700", "700", "400", "400"]);
});

test("a topic says a wait once, with the date before it", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "soon", "Get photos");
  const [photos = ""] = tasks;
  const visa = await horizon.act({ type: "create", text: "Get the visa", home, prereqId: photos });
  const book = await horizon.act({ type: "create", text: "Book flights", home, prereqId: visa, delay: { kind: "days", n: 14 } });
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  const rows = await waiting(page, "Trip");
  await expect(rows).toHaveText([/Get the visa/, /Book flights.*Can start 2 weeks after Get the visa/]);
  await closeTopic(page, "Trip");
  await horizon.act({ type: "edit", taskId: book, rev: await horizon.rev(book), deadline: "2027-04-10" });
  await page.reload();
  await openTopic(page, "Soon", "Trip");
  await expect(rows).toHaveText([/Get the visa\s*Due Mar 27, 2 weeks before Book flights.*Waits for Get photos/, /^\s*Book flights\s*Due Apr 10\s*Waits for Get the visa\s*⠿\s*$/]);
  // The names in the details lead to the task and to its place.
  const dialog = await panel(page, "Book flights");
  await dialog.getByRole("button", { name: "Get the visa", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Get the visa");
  await dialog.getByRole("button", { name: "Show in Trip" }).click();
  await expect(card(page, "Trip")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
});

test("the count of waiting tasks stands between the date and the list", async ({ horizon, desktop, phone }) => {
  const photos = await horizon.act({ type: "create", text: "Get photos", home: { kind: "soon" }, deadline: "2027-03-05" });
  await horizon.act({ type: "create", text: "Get the visa", prereqId: photos });
  for (const page of [await desktop(), await phone()]) {
    const row = list(page, "Next", "To do");
    const places = [];
    for (const part of [row.getByText("Due Friday"), row.getByText("1 waiting"), row.getByText("Soon", { exact: true })]) {
      const box = await part.boundingBox();
      if (!box) throw new Error("not shown");
      places.push({ start: box.x, end: box.x + box.width, middle: box.y + box.height / 2 });
    }
    const [due, count, home] = places;
    if (!due || !count || !home) throw new Error("not shown");
    expect(count.start).toBeGreaterThan(due.end);
    expect(home.start).toBeGreaterThan(count.end);
    expect(Math.abs(count.middle - due.middle)).toBeLessThan(3);
    expect(Math.abs(home.middle - count.middle)).toBeLessThan(3);
  }
});

test("a row outside its topic gives one date, and leaves the count of waiting tasks to the topic", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "eventually", "Get passport photos");
  const [photos = ""] = tasks;
  await horizon.act({ type: "edit", taskId: photos, rev: await horizon.rev(photos), deadline: "2027-03-09" });
  await horizon.act({ type: "create", text: "Apply for the visa", home, prereqId: photos, deadline: "2027-03-08" });
  const page = await desktop();
  const inNow = list(page, "Next", "To do");
  await expect(inNow).toHaveText([/^\s*Get passport photos\s*Due Friday\s*Trip\s*⠿\s*$/]);

  await openTopic(page, "Eventually", "Trip");
  await expect(list(page, "Trip", "To do").first()).toContainText("Due Friday for Apply for the visa");
  await expect(list(page, "Trip", "To do").first()).toContainText("Due Tuesday");
  await expect(list(page, "Trip", "Waiting")).toHaveText([/Apply for the visa.*Waits for Get passport photos/]);
});

test("a count of waiting tasks opens all that are linked, and a topic's badge its topic", async ({ horizon, desktop }) => {
  const [measure = ""] = await horizon.addNow("Measure the hallway");
  const shelves = await horizon.act({ type: "create", text: "Order the shelves", home: { kind: "soon" }, prereqId: measure });
  await horizon.act({ type: "create", text: "Put up the shelves", home: { kind: "eventually" }, prereqId: shelves });
  const { tasks } = await horizon.topic("Trip", "eventually", "Pack the bags", "Lock the door");
  const [pack = ""] = tasks;
  await horizon.act({ type: "move", taskId: pack, rev: await horizon.rev(pack), home: { kind: "now" } });
  const page = await desktop();
  const count = card(page, "Next").getByRole("button", { name: "2 waiting for Measure the hallway" });
  await count.press("Enter");
  await expect(list(page, "Linked tasks", "To do")).toHaveText([/Measure the hallway\s*Next/]);
  await expect(list(page, "Linked tasks", "Waiting")).toHaveText([
    /Order the shelves\s*Waits for Measure the hallway\s*Soon/,
    /Put up the shelves\s*Waits for Order the shelves\s*Eventually/,
  ]);
  // It follows what is done in it, and what is opened from it returns to it.
  const dialog = await panel(page, "Put up the shelves");
  await dialog.getByRole("button", { name: "Close" }).click();
  await card(page, "Linked tasks").getByRole("checkbox", { name: "Complete Measure the hallway" }).click();
  await expect(list(page, "Linked tasks", "To do")).toHaveText([/Order the shelves/]);
  await expect(list(page, "Linked tasks", "Completed")).toHaveText([/Measure the hallway/]);
  await card(page, "Linked tasks").getByRole("checkbox", { name: "Reopen Measure the hallway" }).click();
  await expect(list(page, "Linked tasks", "Waiting")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(card(page, "Linked tasks")).toHaveCount(0);
  await expect(card(page, "Next")).toBeVisible();

  const badge = card(page, "Next").getByRole("button", { name: "Open the topic Trip" });
  await badge.press("Enter");
  await expect(list(page, "Trip", "To do")).toHaveText([/Pack the bags/, /Lock the door/]);
  await closeTopic(page, "Trip");
  await expect(card(page, "Next")).toBeVisible();
  await expect(badge).toBeFocused();
});

test("the tabs are above the list and stay in reach as it scrolls", async ({ horizon, phone, desktop }) => {
  await horizon.addNow(...Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`));
  for (const page of [await phone(), await desktop()]) {
    const tabs = page.getByRole("navigation", { name: "Lists" });
    const top = async () => (await tabs.boundingBox())?.y ?? -1;
    const first = await row(page, "Errand 1").first().boundingBox();
    expect(await top()).toBeLessThan(first?.y ?? 0);
    await row(page, "Errand 30").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(top).toBe(0);
  }
});

test("tasks go by level, and each level looks different", async ({ horizon, phone }) => {
  await horizon.add(EVENTUALLY, "Alpha", "Bravo", "Charlie");
  const page = await phone();
  await tab(page, "Eventually").tap();
  await setLevel(page, "Bravo", "Priority");
  await setLevel(page, "Charlie", "Urgent");
  const rows = list(page, "Eventually", "To do");
  await expect(rows).toHaveText([/Charlie! \(Urgent\)/, /Bravo \(Priority\)/, /Alpha/]);
  const fill = (text: string) =>
    rows
      .filter({ hasText: text })
      .locator(".task")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  // The color fades in.
  await expect.poll(async () => new Set([await fill("Alpha"), await fill("Bravo"), await fill("Charlie")]).size).toBe(3);
  await setLevel(page, "Bravo", "None");
  await expect(page.getByText("(Priority)")).toHaveCount(0);
  await setLevel(page, "Charlie", "None");
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Charlie/]);
});

test("a completed task from a past day is found in the Archive, and reopens in its list", async ({ horizon, phone }) => {
  await horizon.addNow("Send the parcel");
  const page = await phone();
  await page.getByRole("checkbox", { name: "Complete Send the parcel" }).tap();
  await expect(list(page, "Next", "Completed")).toHaveCount(1);
  horizon.setClock("2027-03-05T09:00:00Z");
  await page.reload();
  await expect(list(page, "Next", "Completed")).toHaveCount(0);

  await page.getByRole("button", { name: "Archive", exact: true }).tap();
  await page.getByRole("dialog").getByText("Completed tasks").tap();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Wed, Mar 3" })).toBeVisible();
  await page.getByRole("button", { name: "Send the parcel" }).tap();
  const dialog = page.getByRole("dialog", { name: "Task" });
  await dialog.getByRole("button", { name: "Reopen" }).tap();
  await expect(dialog.getByText("To do in Next")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Send the parcel/]);
});

test("unfinished work stays in Next overnight, without questions", async ({ horizon, desktop }) => {
  await horizon.addNow("Research a laptop");
  const page = await desktop();
  for (const day of ["04", "05", "15"]) {
    horizon.setClock(`2027-03-${day}T09:00:00Z`);
    await page.reload();
    await expect(card(page, "Next").getByRole("listitem")).toHaveText([/Research a laptop/]);
  }
});

test("a desktop shows one list at a time too", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const cards = page.locator(".card:visible");
  await expect(cards).toHaveCount(1);
  await expect(card(page, "Next")).toBeVisible();
  await tab(page, "Eventually").click();
  await expect(cards).toHaveCount(1);
  await expect(card(page, "Eventually")).toBeVisible();
  await expect(tab(page, "Eventually")).toHaveAttribute("aria-current", "page");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`text is readable in ${colorScheme}`, async ({ horizon, browser }) => {
    const { home, tasks } = await horizon.topic("Post", "soon", "Send the letter", "Buy stamps");
    const [letter = "", stamps = ""] = tasks;
    await horizon.act({ type: "edit", taskId: letter, rev: await horizon.rev(letter), deadline: "2027-03-02", note: "See https://example.com" });
    await horizon.act({ type: "create", text: "Any answer", home, prereqId: letter, deadline: "2027-03-05" });
    await horizon.act({ type: "complete", taskId: stamps, rev: await horizon.rev(stamps) });
    await horizon.act({ type: "create", text: "Pack a bag", home: NOW, deadline: "2027-03-12" });
    await horizon.act({ type: "save_annual", name: "Robin Example", month: 3, day: 4 });
    await finishedWait(horizon);
    const context = await browser.newContext({ colorScheme, viewport: { width: 1360, height: 900 } });
    const page = await context.newPage();
    await page.goto(horizon.url);
    await openReminders(page, "Did it come through?");
    const faint = () => page.evaluate(lowContrast);
    expect(await faint()).toEqual([]);
    for (const name of ["Soon", "Eventually", "Annually"]) {
      await tab(page, name).click();
      expect(await faint(), name).toEqual([]);
    }
    await openTopic(page, "Soon", "Post");
    await expect(list(page, "Post", "To do").first()).toBeVisible();
    expect(await faint(), "a topic").toEqual([]);
    await closeTopic(page, "Post");
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { level: 3 }).first()).toBeVisible();
    expect(await faint(), "Settings").toEqual([]);
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Archive", exact: true }).click();
    await page.getByRole("dialog").getByText("Completed tasks").click();
    await expect(page.getByRole("dialog").getByRole("heading", { level: 4 }).first()).toBeVisible();
    expect(await faint(), "Archive").toEqual([]);
    await page.getByRole("button", { name: "Close" }).click();
    await tab(page, "Next").click();
    const task = await panel(page, "Send the letter");
    await history(task);
    await task.getByRole("button", { name: "Move", exact: true }).click();
    await task.getByRole("combobox", { name: "Move to" }).fill("e");
    await task.getByRole("button", { name: "Link to a task to do first" }).click();
    expect(await faint(), "a task").toEqual([]);
    await context.close();
  });
}

/** Text with less than 4.5:1 contrast against the nearest fill behind it. The version is
 * faint on purpose, so it needs only 2.5:1. Runs in the page. */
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
      const least = element.matches("footer.version:not(:has(button))") ? 2.5 : 4.5;
      return ratio < least ? [`${element.textContent}: ${ratio.toFixed(2)}`] : [];
    });
}
