import type { Locator, Page } from "@playwright/test";
import { act, card, close, closeTopic, drag, expect, handle, list, openTopic, panel, tab, test, waiting } from "./horizon.ts";

test("dragging with a mouse reorders, links and moves", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const row = (text: string) => list(page, "Next", "To do").filter({ hasText: text });

  await drag(page, row("Charlie"), row("Alpha"), 0.1);
  await expect(list(page, "Next", "To do")).toHaveText([/Charlie/, /Alpha/, /Bravo/]);

  await drag(page, row("Bravo"), row("Alpha"), 0.5);
  await expect(page.getByText("“Bravo” waits for “Alpha”")).toBeVisible();
  await page.getByRole("button", { name: "Link them" }).click();
  // The one that waits leaves Next, and linking alone makes no topic.
  await expect(await waiting(page, "Soon")).toHaveText([/Bravo.*Waits for Alpha/]);
  await tab(page, "Next").click();

  await drag(page, row("Charlie"), tab(page, "Soon"), 0.5);
  await expect(page.getByRole("status")).toContainText("Moved “Charlie” to Soon");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Charlie")).toHaveCount(1);
  await drag(page, row("Charlie"), tab(page, "Soon"), 0.5);
  await expect(card(page, "Next").getByRole("checkbox")).toHaveCount(1);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Charlie/]);
});

test("undoing a drop asks nothing again after its conflict was answered", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const { task } = await horizon.task(id);
  await horizon.act({ type: "edit", taskId: id, rev: task.rev, text: "Alpha from the phone" });
  await drag(page, list(page, "Next", "To do").filter({ hasText: "Alpha" }), tab(page, "Eventually"), 0.5);
  await page.getByRole("button", { name: "Apply my change" }).click();
  await expect(page.getByRole("status")).toContainText("to Eventually");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha from the phone/]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a dragged task moves with the pointer, and marks the tab it is over", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const carried = page.locator(".carried");
  const from = await list(page, "Next", "To do").filter({ hasText: "Alpha" }).boundingBox();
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
  const rows = list(page, "Next", "To do");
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
  await expect(handle(list(await phone(), "Next", "To do"))).toBeVisible();
  await expect(handle(list(await desktop(), "Next", "To do"))).toBeHidden();
});

test("a task's panel moves it by touch, and steps it up and down", async ({ horizon, phone }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await phone();
  await horizon.topic("Garden", "eventually");
  const dialog = await panel(page, "Bravo");
  await expect(dialog.getByRole("button", { name: "Move down" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Move up" }).tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Bravo/, /Alpha/]);
  // It stays open for more than one step.
  await expect(dialog.getByRole("button", { name: "Move up" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Move", exact: true }).tap();
  const places = dialog.getByRole("option");
  await expect(places).toHaveText(["Soon", "Eventually", /Garden\s*Eventually/]);
  // Nothing is chosen, and no keyboard comes up, until the owner asks for it.
  await expect(dialog.getByRole("combobox", { name: "Move to" })).not.toBeFocused();
  await expect(dialog.getByRole("option", { selected: true })).toHaveCount(0);
  await dialog.getByRole("option", { name: "Soon" }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha/]);
});

test("the places a task can go narrow while typing, and can name a new topic", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.topic("Soon trip", "soon");
  await horizon.topic("Garden", "soon");
  await horizon.topic("Garden shed", "eventually");
  const page = await desktop();
  const alpha = page.getByRole("button", { name: "Alpha", exact: true });
  await alpha.press("m");
  const dialog = page.getByRole("dialog", { name: "Task", exact: true });
  const box = dialog.getByRole("combobox", { name: "Move to" });
  const places = dialog.getByRole("option");
  const chosen = dialog.getByRole("option", { selected: true });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  await expect(places).toHaveText([/^Soon/, /^Eventually/, /^Soon trip/, /^Garden\s*Soon/, /^Garden shed/]);
  await expect(chosen).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();

  await box.fill("gard");
  await expect(places).toHaveText([/^Garden\s*Soon/, /^Garden shed/, "Create the topic “gard”"]);
  await expect(chosen).toHaveText(/^Garden\s*Soon/);
  await page.keyboard.press("ArrowDown");
  await expect(chosen).toHaveText(/^Garden shed/);
  // An exact name goes before others that hold it, and cannot be made twice.
  await box.fill("garden shed");
  await expect(places).toHaveText([/^Garden shed/]);
  await box.fill("soon");
  await expect(chosen).toHaveText("Soon");
  await box.fill("Painting");
  await expect(chosen).toHaveText("Create the topic “Painting”");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha\s*Painting/]);
  expect((await horizon.task(id)).task).toMatchObject({ topic: "Painting", inNow: true });

  // Its own topic is no place to go, nor one to make again.
  await expect(alpha).toBeFocused();
  await page.keyboard.press("m");
  await box.fill("Painting");
  await expect(places).toHaveCount(0);
  await expect(dialog).toContainText("It is there already.");
  // Nor is a list it is in, and Enter does not take it out.
  await box.fill("next");
  await expect(places).toHaveText([/^Take out of Next/]);
  await expect(chosen).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("It is there already.");
  // Escape leaves the list for the button that opens it.
  await page.keyboard.press("Escape");
  const again = dialog.getByRole("button", { name: "Move", exact: true });
  await expect(again).toBeFocused();
  await page.keyboard.press("Enter");
  await box.fill("take");
  await page.keyboard.press("Enter");
  await expect(list(page, "Next", "To do")).toHaveCount(0);
});

test("a task's panel says when its deadline calls for a higher level", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Pay the bill", home: { kind: "now" }, deadline: "2027-03-03" });
  const page = await desktop();
  const dialog = await panel(page, "Pay the bill");
  await expect(dialog.getByRole("button", { name: "None" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).toContainText("Urgent today because of its deadline");
  await dialog.getByRole("button", { name: "Urgent" }).click();
  await expect(dialog.getByRole("button", { name: "Urgent" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).not.toContainText("because of its deadline");
});

test("a wait for another task can be found, changed and ended", async ({ horizon, desktop }) => {
  await horizon.addNow("Measure the office", "Order a desk", "Buy stamps");
  const page = await desktop();
  await act(page, "Order a desk", "Link to a task to do first");
  const picker = page.getByRole("dialog", { name: "Link to a task to do first" });
  await picker.getByRole("searchbox").fill("measure");
  await expect(picker.getByRole("listitem").filter({ hasText: "Next" })).toHaveText([/Measure the office/]);
  await picker.getByRole("button", { name: /^Measure the office/ }).click();
  await expect(picker).toContainText("“Order a desk” has to wait, so it moves from Next to Soon.");
  await picker.getByLabel("How long").fill("2");
  await picker.getByRole("button", { name: "Link them" }).click();
  await close(page.getByRole("dialog", { name: "Task", exact: true }));
  await expect(await waiting(page, "Soon")).toContainText(["Can start 2 days after Measure the office"]);

  const dialog = await panel(page, "Order a desk");
  await dialog.getByRole("button", { name: /^(Change|Add) (the|a) wait for/ }).click();
  await dialog.getByLabel("Unit").selectOption("hours");
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(dialog.getByText("Then a wait of 2 hours")).toBeVisible();
  await dialog.getByRole("button", { name: /^Unlink/ }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await tab(page, "Next").click();
  await expect(list(page, "Next", "To do")).toHaveText([/Measure the office/, /Buy stamps/]);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Order a desk/]);
});

test("the keyboard reorders, changes levels and completes", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  await page.getByRole("button", { name: "Bravo", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows).toHaveText([/Bravo/, /Alpha/]);
  await page.getByRole("button", { name: "Alpha", exact: true }).focus();
  for (const [level, order] of [
    [1, [/Alpha/, /Bravo/]],
    [2, [/Alpha/, /Bravo/]],
    [0, [/Bravo/, /Alpha/]],
  ] as const) {
    await page.keyboard.press("c");
    await expect.poll(async () => (await horizon.task(alpha)).task.level).toBe(level);
    await expect(rows).toHaveText([...order]);
    // A press while the one before it is being saved does nothing.
    await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).not.toHaveAttribute("aria-disabled");
  }
  await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Space");
  await expect(list(page, "Next", "Completed")).toHaveText([/Alpha/]);
});

test("removing a prerequisite asks about the tasks behind it", async ({ horizon, desktop }) => {
  const [measure = ""] = await horizon.addNow("Measure the office");
  for (const text of ["Order a desk", "Order shelves"]) {
    await horizon.act({ type: "create", text, prereqId: measure });
  }
  const page = await desktop();
  await act(page, "Measure the office", "Delete Task");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(await waiting(page, "Soon")).toHaveCount(2);

  await tab(page, "Next").click();
  await act(page, "Measure the office", "Delete Task");
  await question.getByRole("group", { name: "Order a desk" }).getByLabel("Stop waiting for it").check();
  await question.getByRole("group", { name: "Order shelves" }).getByLabel("Remove this too").check();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(list(page, "Next", "To do")).toHaveCount(0);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Order a desk/]);
});

test("a removed prerequisite can be replaced", async ({ horizon, desktop }) => {
  const [old = ""] = await horizon.addNow("Old plan", "New plan");
  await horizon.act({ type: "create", text: "Order a desk", prereqId: old });
  const page = await desktop();
  await act(page, "Old plan", "Delete Task");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByLabel("Wait for another task instead").check();
  await expect(question.getByRole("button", { name: "Continue" })).toBeDisabled();
  await question.getByRole("button", { name: /^New plan/ }).click();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(await waiting(page, "Soon")).toHaveText([/Order a desk/]);
});

test("a removed task can be restored from the Archive", async ({ horizon, desktop }) => {
  await horizon.addNow("Water the plants");
  const page = await desktop();
  await act(page, "Water the plants", "Delete Task");
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page.getByText("Removed tasks").click();
  // The row in Next can still be there for a moment.
  await page.getByRole("dialog").getByRole("button", { name: "Water the plants" }).click();
  const dialog = page.getByRole("dialog", { name: "Task" });
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(dialog.getByText("To do in Next")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Water the plants/]);
});

test("undoing a drop puts back the place", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  await drag(page, rows.filter({ hasText: "Bravo" }), tab(page, "Eventually"), 0.5);
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Charlie/]);
});

test("dragging among tasks of another level changes the level", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha", "Bravo", "Charlie");
  await horizon.act({ type: "mark", taskId: alpha, rev: await horizon.rev(alpha), level: 1 });
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await drag(page, row("Charlie"), row("Alpha"), 0.1);
  await expect(rows).toHaveText([/Charlie \(Priority\)/, /Alpha \(Priority\)/, /Bravo/]);
  await drag(page, row("Charlie"), row("Bravo"), 0.9);
  await expect(rows).toHaveText([/Alpha \(Priority\)/, /Bravo/, /^\s*Charlie(?! \(Priority)/]);
});

test("a deadline today keeps its task from being dragged below its level", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  await horizon.act({ type: "create", text: "Pay the bill", home: { kind: "now" }, deadline: "2027-03-03" });
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await expect(rows).toHaveText([/Pay the bill! \(Urgent\)/, /Alpha/, /Bravo/, /Charlie/]);
  await drag(page, row("Pay the bill"), row("Bravo"), 0.9);
  await expect(rows).toHaveText([/Pay the bill! \(Urgent\)/, /Alpha/, /Bravo/, /Charlie/]);
  // Just below it, a task keeps having no level.
  await drag(page, row("Charlie"), row("Alpha"), 0.1);
  await expect(rows).toHaveText([/Pay the bill/, /^\s*Charlie(?!.*\()/, /Alpha/, /Bravo/]);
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
  await expect(await waiting(page, "Home office")).toHaveText([/Bravo/]);
});

test("a waiting task cannot be put in Next, and says why", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Home office", "soon", "Measure the office");
  const [measure = ""] = tasks;
  await horizon.act({ type: "create", text: "Order a desk", home, prereqId: measure });
  const shelves = await horizon.act({ type: "create", text: "Order shelves", prereqId: measure });
  // Taken out of the topic, it still waits for a task in it.
  await horizon.act({ type: "move", taskId: shelves, rev: await horizon.rev(shelves), home: { kind: "soon" } });
  await horizon.add({ kind: "soon" }, "Paint the wall");
  await horizon.topic("Next trip", "eventually");
  const page = await desktop();
  await openTopic(page, "Soon", "Home office");
  const dialog = await act(page, "Order a desk", "Move");
  await expect(dialog.getByRole("option", { name: /^Next and/ })).toBeDisabled();
  await expect(dialog).toContainText("It cannot go in Next yet. Waits for Measure the office");
  // Asking for it by name chooses nothing else instead.
  await dialog.getByRole("combobox", { name: "Move to" }).fill("next");
  await expect(dialog.getByRole("option", { name: /^Next trip/ })).toBeVisible();
  await expect(dialog.getByRole("option", { selected: true })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("option", { name: /^Next trip/ })).toBeVisible();
  await close(dialog);
  await closeTopic(page, "Home office");
  await tab(page, "Soon").click();
  // It is a row of its own after all that can start, and stays there.
  const rows = card(page, "Soon").getByRole("listitem");
  await expect(rows).toHaveText([/Home office/, /Paint the wall/, /Order shelves.*Waits for Measure the office/]);
  const box = rows.last().getByRole("checkbox", { name: "Complete Order shelves" });
  await expect(box).toBeDisabled();
  await expect(rows.last().getByTitle("Blocked by “Measure the office”")).toBeVisible();
  await drag(page, rows.last(), rows.first(), 0.1);
  await drag(page, rows.last(), tab(page, "Eventually"), 0.5);
  await expect(rows).toHaveText([/Home office/, /Paint the wall/, /Order shelves/]);
  expect((await horizon.task(shelves)).task.home).toEqual({ kind: "soon" });
});

test("linked tasks get a topic only when it is asked for by name", async ({ horizon, desktop }) => {
  await horizon.addNow("Wash the car", "Wax the car");
  await horizon.topic("Garden", "soon", "Dig");
  const page = await desktop();
  const task = page.getByRole("dialog", { name: "Task", exact: true });
  const form = page.getByRole("dialog", { name: "Link to a task to do first" });
  await act(page, "Wax the car", "Link to a task to do first");
  await form.getByRole("button", { name: /^Dig/ }).click();
  await expect(form).toContainText("They will share the topic “Garden”.");
  await expect(form.getByLabel("Make a topic for them")).toHaveCount(0);
  await form.getByRole("button", { name: "Cancel" }).click();
  await task.getByRole("button", { name: "Link to a task to do first" }).click();
  await form.getByRole("button", { name: /^Wash the car/ }).click();
  await form.getByLabel("Make a topic for them").check();
  await expect(form.getByLabel("Topic name")).toBeFocused();
  await page.keyboard.type("Sell the car");
  await page.keyboard.press("Enter");
  await expect(task.getByRole("button", { name: "Show in Sell the car" })).toBeVisible();
  await close(task);
  await expect(list(page, "Next", "To do")).toHaveText([/Wash the car.*Sell the car/]);
  await openTopic(page, "Soon", "Sell the car");
  await expect(await waiting(page, "Sell the car")).toHaveText([/Wax the car/]);
});

test("linking to a task in Eventually says that the one that waits goes there", async ({ horizon, desktop }) => {
  await horizon.addNow("Put up the shelves");
  await horizon.add({ kind: "eventually" }, "Paint the wall");
  const page = await desktop();
  await act(page, "Put up the shelves", "Link to a task to do first");
  const form = page.getByRole("dialog", { name: "Link to a task to do first" });
  await form.getByRole("button", { name: /^Paint the wall/ }).click();
  const says = form.getByText("“Put up the shelves” has to wait, so it moves from Next to Eventually, where “Paint the wall” is.");
  await expect(says).toBeVisible();
  await form.getByLabel("Make a topic for them").check();
  await expect(says).toHaveCount(0);
  await form.getByLabel("Make a topic for them").uncheck();
  await form.getByRole("button", { name: "Link them" }).click();
  await close(page.getByRole("dialog", { name: "Task", exact: true }));
  await expect(await waiting(page, "Eventually")).toHaveText([/Put up the shelves.*Waits for Paint the wall/]);
});

test("putting a link back keeps the answer about its wait", async ({ horizon, desktop }) => {
  const [first = ""] = await horizon.addNow("Order the desk");
  const build = await horizon.act({ type: "create", text: "Build the desk", prereqId: first, delay: { kind: "days", n: 2 } });
  await horizon.act({ type: "complete", taskId: first, rev: await horizon.rev(first) });
  const linkId = (await horizon.task(build)).task.blockers?.[0]?.linkId;
  await horizon.act({ type: "end_wait", taskId: build, rev: await horizon.rev(build), linkId });
  await horizon.act({ type: "move", taskId: build, rev: await horizon.rev(build), home: { kind: "now" } });
  const page = await desktop();
  const dialog = await panel(page, "Build the desk");
  await dialog.getByRole("button", { name: /^Unlink/ }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(dialog.getByRole("button", { name: /^Unlink/ })).toBeVisible();
  expect((await horizon.task(build)).task).toMatchObject({ status: "open", home: { kind: "now" } });
});

test("a link is taken away from the panel of either task, and put back", async ({ horizon, desktop }) => {
  const [first = ""] = await horizon.addNow("Measure the wall");
  const second = await horizon.act({ type: "create", text: "Order the paint", prereqId: first, delay: { kind: "days", n: 2 } });
  await horizon.act({ type: "create", text: "Paint the wall", prereqId: second });
  const page = await desktop();
  const dialog = await panel(page, "Measure the wall");
  await dialog.getByRole("button", { name: "Unlink “Order the paint” from “Measure the wall”" }).click();
  await expect(page.getByRole("status")).toContainText("Unlinked “Order the paint” from “Measure the wall”");
  expect((await horizon.task(second)).task.status).toBe("open");
  await page.getByRole("button", { name: "Undo" }).click();
  await close(dialog);
  await expect(await waiting(page, "Soon")).toHaveText([/Order the paint.*Can start 2 days after Measure the wall/, /Paint the wall/]);

  // The one in the middle has a link each way.
  await panel(page, "Order the paint");
  await expect(dialog.getByRole("button", { name: "Unlink “Order the paint” from “Measure the wall”" })).toBeVisible();
  await dialog.getByRole("button", { name: "Unlink “Paint the wall” from “Order the paint”" }).click();
  await expect(dialog.getByRole("button", { name: /^Unlink/ })).toHaveCount(1);
  await close(dialog);
  await expect(await waiting(page, "Soon")).toHaveText([/Order the paint/]);
  await tab(page, "Soon").click();
  await panel(page, "Paint the wall");
  await expect(dialog.getByRole("button", { name: "Delete Task" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Unlink/ })).toHaveCount(0);
});
