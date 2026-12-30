import type { Page } from "@playwright/test";
import type { Home } from "../src/api.ts";
import { card, closeTopic, details, drag, expect, list, menu, openReminders, openTopic, openWaiting, queue, reminders, tab, test, type Horizon } from "./horizon.ts";

// The fixed clock reads Wednesday 3 March 2027, 15:00 UTC.
const NOW = { kind: "now" } as const;
const SOON = { kind: "soon" } as const;
const EVENTUALLY = { kind: "eventually" } as const;

const row = (page: Page, text: string) => card(page, "Now").getByRole("listitem").filter({ hasText: text });
const highlighted = (page: Page, text: string) => page.locator(".task.highlighted", { hasText: text });
const wake = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/** Finishes a task whose follow-up starts two days later, and moves on to that day. */
async function finishedWait(horizon: Horizon) {
  const [measure = ""] = await horizon.add(SOON, "Order the desk");
  const build = await horizon.act({ type: "create", text: "Build the desk", prereqId: measure, delay: { kind: "days", n: 2 } });
  await horizon.act({ type: "complete", taskId: measure, rev: await horizon.rev(measure) });
  horizon.setClock("2027-03-05T09:00:00Z");
  return build;
}

test("a close deadline shows in Now while the task stays in its list", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Trip", "eventually", "Book the train");
  const [book = ""] = tasks;
  await horizon.act({ type: "edit", taskId: book, rev: await horizon.rev(book), deadline: "2027-03-20" });
  await horizon.add(NOW, "Water the plants");
  const page = await desktop();
  await expect(list(page, "Now", "To do")).toHaveText([/Water the plants/]);

  horizon.setClock("2027-03-13T09:00:00Z");
  await wake(page);
  await expect(list(page, "Now", "To do")).toHaveText([/Water the plants/, /Book the train.*Due Mar 20.*Trip/]);
  expect((await horizon.task(book)).task).toMatchObject({ home: { kind: "topic" } });
  await openTopic(page, "Eventually", "Trip");
  await expect(list(page, "Trip", "To do")).toHaveText([/Book the train/]);
  await closeTopic(page, "Trip");

  // Completing it in Now completes it in its topic.
  await tab(page, "Now").click();
  await page.getByRole("checkbox", { name: "Complete Book the train" }).filter({ visible: true }).click();
  await expect(list(page, "Now", "Completed")).toHaveText([/Book the train/]);
  await openTopic(page, "Eventually", "Trip");
  await expect(list(page, "Trip", "Completed")).toHaveText([/Book the train/]);
});

test("in Now, urgent tasks come first and other lists' tasks after its own", async ({ horizon, desktop }) => {
  const add = (text: string, home: Home, deadline?: string) => horizon.act({ type: "create", text, home, deadline });
  await add("Return the books", SOON, "2027-03-03");
  await add("Pay the water bill", SOON, "2027-03-05");
  await add("Find a glasses place", NOW);
  await add("Send the letter", NOW, "2027-03-02");
  await add("Reply to the landlord", NOW, "2027-03-04");
  const page = await desktop();
  const rows = list(page, "Now", "To do");
  const order = [/Send the letter/, /Return the books.*Due today.*Soon/, /Find a glasses place/, /Reply to the landlord/, /Pay the water bill.*Due Friday.*Soon/];
  await expect(rows).toHaveText(order);
  await expect(page.locator(".task.highlighted:visible")).toHaveText([/Send the letter/, /Return the books/]);

  // A task that is here for its date has no place of its own.
  await menu(page, "Pay the water bill");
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
  await expect(list(page, "Now", "To do")).toHaveCount(2);
  await expect(list(page, "Now", "Completed")).toHaveCount(1);
  await expect(card(page, "Now").getByRole("heading")).toHaveCount(0);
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
  await expect(list(page, "Now", "To do")).toHaveText([/Measure the room\s*Due Saturday\s*2 waiting/]);
  await expect(list(page, "Now", "To do")).not.toContainText("for Order the desk");
  await expect(await queue(page, "Now", "Measure the room")).toHaveText([
    /Order the desk.*Due Tuesday/,
    /Build the desk.*Due Mar 12/,
  ]);

  horizon.setClock("2027-03-08T09:00:00Z");
  await wake(page);
  await expect(row(page, "Measure the room").first()).toContainText("Overdue since Saturday");
});

test("deadlines count down, and light up when they are close", async ({ horizon, phone }) => {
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
  await expect(page.locator(".task.highlighted")).toHaveCount(2);
  await expect(highlighted(page, "Pick up dry cleaning")).toHaveCount(1);
  await expect(highlighted(page, "Send the letter")).toHaveCount(1);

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
    const text = await card(page, "Now").getByRole("button", { name: "Buy stamps", exact: true }).boundingBox();
    const deadline = await card(page, "Now").getByText("Due today").boundingBox();
    const topic = await card(page, "Now").getByText("Errands").boundingBox();
    if (!text || !deadline || !topic) throw new Error("not shown");
    return { text: text.y + text.height, deadline: deadline.y + deadline.height, topic: topic.y + topic.height };
  };

  // Fonts differ in width between systems, so leave room to spare, then far too little.
  await page.setViewportSize({ width: 560, height: 800 });
  const wide = await bottoms();
  expect(wide.deadline).toBeLessThanOrEqual(wide.text);
  expect(wide.topic).toBeLessThanOrEqual(wide.text);
  await page.setViewportSize({ width: 240, height: 800 });
  const narrow = await bottoms();
  expect(narrow.topic).toBeGreaterThan(narrow.text);
});

test("a finished wait asks before the next task can start", async ({ horizon, phone }) => {
  await finishedWait(horizon);
  const page = await phone();
  const asks = reminders(page, "Did it come through?");
  await expect(asks).toContainText("Did “Order the desk” come through?");
  await openWaiting(page, "Soon");
  await expect(list(page, "Soon", "Waiting")).toHaveText([/Build the desk/]);

  await tab(page, "Now").tap();
  await openReminders(page, "Did it come through?");
  await asks.getByRole("button", { name: "Yes, “Order the desk” came through" }).tap();
  await expect(asks).toHaveCount(0);
  await tab(page, "Soon").tap();
  await expect(list(page, "Soon", "To do")).toHaveText([/Build the desk\s*Ready/]);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).tap();
  await tab(page, "Now").tap();
  await expect(asks).toBeVisible();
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
  await expect(tab(page, "Now")).toBeFocused();
});

test("a question about a wait or a check-in shows the date of the task behind it", async ({ horizon, desktop }) => {
  const [order = ""] = await horizon.add(SOON, "Order the desk");
  await horizon.act({ type: "create", text: "Build the desk", prereqId: order, delay: { kind: "days", n: 2 }, deadline: "2027-03-04" });
  await horizon.act({ type: "complete", taskId: order, rev: await horizon.rev(order) });
  const offers = await horizon.act({ type: "create", text: "Compare offers", home: SOON });
  await horizon.act({ type: "add_condition", taskId: offers, rev: await horizon.rev(offers), text: "the estimate", checkin: "2027-03-05" });
  await horizon.act({ type: "create", text: "Choose a builder", prereqId: offers, deadline: "2027-03-10" });
  horizon.setClock("2027-03-05T09:00:00Z");
  const page = await desktop();
  await expect(reminders(page, "Did it come through?")).toContainText("Due yesterday, at risk");
  await expect(reminders(page, "Check in")).toContainText("Due Sunday for Choose a builder");
});

test("the button that adds a task keeps its word whole", async ({ phone, desktop }) => {
  for (const page of [await phone(), await desktop()]) {
    const add = card(page, "Now").getByRole("button", { name: "Add", exact: true });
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
  const offers = await horizon.act({ type: "create", text: "Compare offers", home: SOON, deadline: "2027-03-05" });
  await horizon.act({ type: "add_condition", taskId: offers, rev: await horizon.rev(offers), text: "the estimate" });
  const page = await desktop();
  const held = reminders(page, "Held up").getByRole("listitem");
  await expect(held.filter({ hasText: "Compare offers" })).toContainText("Due Friday");
  await expect(held.filter({ hasText: "Build the desk" })).toContainText("Due Saturday, at risk");

  await openReminders(page, "Held up");
  await held.getByRole("button", { name: "Got the estimate" }).click();
  await expect(held).toHaveCount(1);
  await expect(list(page, "Now", "To do")).toHaveText([/Compare offers/]);
  await held.getByRole("button", { name: "It came through, “Order the desk” came through" }).click();
  await expect(held).toHaveCount(0);
  await expect(list(page, "Now", "To do")).toHaveText([/Compare offers/, /Build the desk/]);
});

test("a held-up task is one line, which opens to say what its date is for", async ({ horizon, phone, desktop }) => {
  const desk = await horizon.act({ type: "create", text: "Order the standing desk for the new office", home: SOON });
  await horizon.act({ type: "add_condition", taskId: desk, rev: await horizon.rev(desk), text: "the estimate" });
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
  const desk = await horizon.act({ type: "create", text: "Order the desk", home: SOON, deadline: "2027-03-05" });
  for (const text of ["the estimate", "the permit", "the measurements"]) {
    await horizon.act({ type: "add_condition", taskId: desk, rev: await horizon.rev(desk), text });
  }
  const page = await desktop();
  const held = reminders(page, "Held up");
  const got = (text: string) => held.getByRole("button", { name: `Got ${text}` });
  await openReminders(page, "Held up");
  await got("the permit").press("Enter");
  await expect(got("the permit")).toHaveCount(0);
  await expect(got("the measurements")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(got("the measurements")).toHaveCount(0);
  await expect(got("the estimate")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(held).toHaveCount(0);
  await expect(tab(page, "Now")).toBeFocused();
});

test("the keyboard keeps its place in a task as what it used goes away", async ({ horizon, desktop }) => {
  await finishedWait(horizon);
  const page = await desktop();
  await tab(page, "Soon").click();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Build the desk");
  const wait = dialog.getByRole("button", { name: "Open “Order the desk”" });
  await dialog.getByRole("button", { name: "Change wait" }).press("Enter");
  await dialog.getByRole("button", { name: "Save wait" }).press("Enter");
  await expect(wait).toBeFocused();
  const came = dialog.getByRole("button", { name: "It came through" });
  // A button does nothing while the change before it is being saved.
  await expect(came).toBeEnabled();
  await came.press("Enter");
  await expect(came).toHaveCount(0);
  await expect(wait).toBeFocused();
  const stop = dialog.getByRole("button", { name: "Stop waiting" });
  await expect(stop).toBeEnabled();
  await stop.press("Enter");
  await expect(wait).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Task", exact: true })).toBeFocused();
});

test("the keyboard keeps its place as a check-in date is saved", async ({ horizon, desktop }) => {
  const [desk = ""] = await horizon.add(SOON, "Order the desk");
  await horizon.act({ type: "add_condition", taskId: desk, rev: await horizon.rev(desk), text: "the estimate" });
  const page = await desktop();
  await tab(page, "Soon").click();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Order the desk");
  await dialog.getByLabel("Check in on").fill("2027-03-20");
  await dialog.getByRole("button", { name: "Save date" }).press("Enter");
  await expect(dialog.getByLabel("Check in on")).toBeFocused();
});

test("the keyboard keeps its place as a task is reopened", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "complete", taskId: alpha, rev: await horizon.rev(alpha) });
  const page = await desktop();
  const dialog = await details(page, "Alpha");
  await dialog.getByRole("button", { name: "Reopen" }).press("Enter");
  await expect(dialog.getByRole("button", { name: "Show in Now" })).toBeFocused();
});

test("a check-in reminds without ending the wait", async ({ horizon, desktop }) => {
  await horizon.addNow("Compare quotes");
  const page = await desktop();
  await menu(page, "Compare quotes", "Wait for something else…");
  await page.getByLabel("Waiting for").fill("the estimate");
  await page.getByLabel("Remind me to check in").check();
  await expect(page.getByLabel("Check in on")).toHaveValue("2027-03-05");
  await page.getByRole("button", { name: "Start waiting" }).click();
  // A task that has to wait leaves Now.
  await expect(list(page, "Now", "To do")).toHaveCount(0);

  horizon.setClock("2027-03-05T09:00:00Z");
  await page.reload();
  const checkin = reminders(page, "Check in");
  await expect(checkin).toContainText("Any news on the estimate?");
  await openReminders(page, "Check in");
  await checkin.getByRole("button", { name: "Ask again Fri, Mar 12" }).click();
  await expect(checkin).toHaveCount(0);
  await openWaiting(page, "Soon");
  await expect(list(page, "Soon", "Waiting")).toHaveText([/Compare quotes\s*Waiting for the estimate/]);
});

test("a yearly date is added, reminds before its day, and is ticked off", async ({ horizon, phone }) => {
  const page = await phone();
  await tab(page, "Annually").tap();
  const form = page.getByRole("form", { name: "Add a yearly date" });
  await form.getByLabel("Event name").fill("Robin Birthday");
  await form.getByLabel("Month").selectOption("3");
  await form.getByLabel("Day", { exact: true }).fill("10");
  await form.getByLabel("Days of notice").fill("4");
  await form.getByRole("button", { name: "Add" }).tap();
  await expect(list(page, "Annually", "Yearly dates")).toHaveText(["Robin BirthdayMarch 10"]);

  await tab(page, "Now").tap();
  const due = reminders(page, "Yearly dates");
  await expect(due).toHaveCount(0);
  horizon.setClock("2027-03-06T09:00:00Z");
  await wake(page);
  await due.getByRole("checkbox", { name: "Done: Robin Birthday is Wednesday" }).tap();
  await expect(due).toHaveCount(0);
  await expect(list(page, "Now", "Completed")).toHaveText([/Robin Birthday is Wednesday/]);
  horizon.setClock("2027-03-10T09:00:00Z");
  await wake(page);
  await expect(list(page, "Now", "Completed")).toHaveCount(0);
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

test("yearly dates are ticked off like tasks", async ({ horizon, phone }) => {
  await horizon.act({ type: "save_annual", name: "Robin Birthday", month: 3, day: 3 });
  await horizon.act({ type: "save_annual", name: "Dan and Em Anniversary", month: 3, day: 4 });
  const page = await phone();
  await card(page, "Now").getByText("Dan and Em Anniversary is tomorrow").tap();
  await expect(page.getByRole("status")).toContainText("Checked off Dan and Em Anniversary");
  const ticks = card(page, "Now").getByRole("checkbox", { name: /^Done: / });
  const done = list(page, "Now", "Completed");
  await expect(done).toHaveText([/Dan and Em Anniversary is tomorrow/]);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(done).toHaveCount(0);

  for (const name of [/Robin/, /Dan and Em/]) await ticks.and(page.getByRole("checkbox", { name })).tap();
  await expect(done).toHaveText([/Robin Birthday is today/, /Dan and Em Anniversary is tomorrow/]);
  await page.reload();
  for (const name of [/Robin/, /Dan and Em/]) await done.getByRole("checkbox", { name }).tap();
  await expect(done).toHaveCount(0);
  await expect(ticks).toHaveCount(2);
  for (const tick of await ticks.all()) await expect(tick).not.toBeChecked();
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

test("a row outside its topic gives one date, and its count opens the topic in place", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "eventually", "Get passport photos");
  const [photos = ""] = tasks;
  await horizon.act({ type: "edit", taskId: photos, rev: await horizon.rev(photos), deadline: "2027-03-09" });
  await horizon.act({ type: "create", text: "Apply for the visa", home, prereqId: photos, deadline: "2027-03-08" });
  const page = await desktop();
  const inNow = list(page, "Now", "To do");
  await expect(inNow).toHaveText([/^\s*Get passport photos\s*Due Friday\s*1 waiting for Get passport photos\s*Trip\s*⋯\s*⠿\s*$/]);

  const count = card(page, "Now").getByRole("button", { name: "1 waiting for Get passport photos" });
  await count.press("Enter");
  await expect(list(page, "Trip", "To do").first()).toContainText("Due Friday for Apply for the visa");
  await expect(list(page, "Trip", "To do").first()).toContainText("Due Tuesday");
  await closeTopic(page, "Trip");
  await expect(card(page, "Now")).toBeVisible();
  await expect(count).toBeFocused();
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

test("highlighted tasks go first, whatever highlights them", async ({ horizon, phone }) => {
  await horizon.add(EVENTUALLY, "Alpha", "Bravo");
  const page = await phone();
  await tab(page, "Eventually").tap();
  await menu(page, "Bravo", "Highlight");
  const rows = list(page, "Eventually", "To do");
  await expect(rows).toHaveText([/Bravo \(high priority\)/, /Alpha/]);
  const fill = (text: string) =>
    rows
      .filter({ hasText: text })
      .locator(".task")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  // The color fades in.
  await expect.poll(async () => (await fill("Bravo")) !== (await fill("Alpha"))).toBe(true);
  await menu(page, "Bravo", "Remove highlight");
  await expect(page.getByText("(high priority)")).toHaveCount(0);
});

test("a completed task from a past day is found in Settings, and reopens in its list", async ({ horizon, phone }) => {
  await horizon.addNow("Send the parcel");
  const page = await phone();
  await page.getByRole("checkbox", { name: "Complete Send the parcel" }).tap();
  await expect(list(page, "Now", "Completed")).toHaveCount(1);
  horizon.setClock("2027-03-05T09:00:00Z");
  await page.reload();
  await expect(list(page, "Now", "Completed")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("dialog").getByText("Completed tasks").tap();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Wed, Mar 3" })).toBeVisible();
  await page.getByRole("button", { name: "Send the parcel" }).tap();
  const dialog = page.getByRole("dialog", { name: "Task" });
  await dialog.getByRole("button", { name: "Reopen" }).tap();
  await expect(dialog.getByText("To do in Now")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).tap();
  await expect(list(page, "Now", "To do")).toHaveText([/Send the parcel/]);
});

test("unfinished work stays in Now overnight, without questions", async ({ horizon, desktop }) => {
  await horizon.addNow("Research a laptop");
  const page = await desktop();
  for (const day of ["04", "05", "15"]) {
    horizon.setClock(`2027-03-${day}T09:00:00Z`);
    await page.reload();
    await expect(card(page, "Now").getByRole("listitem")).toHaveText([/Research a laptop/]);
  }
});

test("a desktop shows one list at a time too", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const cards = page.locator(".card:visible");
  await expect(cards).toHaveCount(1);
  await expect(card(page, "Now")).toBeVisible();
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
    await tab(page, "Now").click();
    await details(page, "Send the letter");
    expect(await faint(), "a task").toEqual([]);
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
