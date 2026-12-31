import type { Page } from "@playwright/test";
import { act, card, expect, list, openTopic, panel, tab, test, type Horizon, waiting } from "./horizon.ts";

/** Holds back the next change until the returned function lets it through. */
async function holdNextChange(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/actions", async (route) => (await held, route.continue()), { times: 1 });
  return release;
}

/** Loads changes made on another device, as coming back to the page does. */
async function refresh(page: Page) {
  const answer = page.waitForResponse("**/api/board");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await answer;
}

const conflictOn = (page: Page) => page.getByRole("dialog", { name: "Changed on another device" });

test("a wait is not changed over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const [first = "", second = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "link", taskId: second, rev: (await horizon.task(second)).task.rev, prereqId: first });
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: /^(Change|Add) (the|a) wait for/ }).click();
  await dialog.getByLabel("How long").fill("3");
  await horizon.act({ type: "edit", taskId: second, rev: (await horizon.task(second)).task.rev, text: "Bravo from the phone" });
  await refresh(page);
  await expect(dialog.getByRole("textbox", { name: "Task", exact: true })).toHaveValue("Bravo from the phone");
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(conflictOn(page)).toBeVisible();
});

test("undoing a completion asks before undoing a later one from another device", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await page.getByRole("checkbox", { name: "Complete Alpha" }).click();
  await expect(page.getByRole("status")).toContainText("Completed “Alpha”");
  const rev = async () => (await horizon.task(id)).task.rev;
  await horizon.act({ type: "reopen", taskId: id, rev: await rev() });
  await horizon.act({ type: "complete", taskId: id, rev: await rev() });
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(conflictOn(page)).toBeVisible();
  expect((await horizon.task(id)).task.status).toBe("done");
});

test("undoing a reminder asks nothing again after its conflict was answered", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "save_annual", name: "Kim Birthday", month: 3, day: 3 });
  const page = await desktop();
  await horizon.act({ type: "save_annual", annualId: id, rev: 1, name: "Kim B. Birthday", month: 3, day: 3 });
  await page.getByRole("checkbox", { name: "Done: Kim Birthday" }).click();
  await page.getByRole("button", { name: "Apply my change" }).click();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("checkbox", { name: "Done: Kim B. Birthday" })).not.toBeChecked();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a late save leaves the next dialog and its text open", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const release = await holdNextChange(page);
  await act(page, "Alpha", "Add a follow up task");
  await page.getByLabel("Follow-up task").fill("Charlie");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Bravo, reworded");
  release();
  await expect(card(page, "Next").getByText("waiting for Alpha")).toHaveCount(1);
  await expect(dialog.getByRole("textbox", { name: "Task", exact: true })).toHaveValue("Bravo, reworded");
});

test("a setting typed while another is being saved stays", async ({ desktop }) => {
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  const release = await holdNextChange(page);
  const lead = page.getByLabel("Days before a yearly date to remind me");
  await lead.fill("5");
  await page.getByRole("button", { name: "Save settings" }).click();
  await lead.fill("9");
  release();
  await expect(page.getByRole("status")).toContainText("Settings saved");
  await expect(lead).toHaveValue("9");
});

test("a conflict shows a deadline whose time alone was changed", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "create", text: "Alpha", home: { kind: "now" }, deadline: "2027-03-20", deadlineTime: "09:00" });
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  await dialog.getByLabel("Time").fill("17:00");
  await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, note: "Office" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(conflictOn(page).getByText("17:00")).toBeVisible();
});

test("Escape during a drag does not open the task", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const box = await page.getByRole("button", { name: "Alpha", exact: true }).boundingBox();
  if (!box) throw new Error("nothing to drag");
  const [x, y] = [box.x + 10, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 15, y, { steps: 3 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The next click works as usual.
  await page.getByRole("button", { name: "Bravo", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Task" })).toBeVisible();
});

test("the months of a yearly date can be told apart in every language", async ({ horizon, browser }) => {
  const context = await browser.newContext({ locale: "ja-JP" });
  const page = await context.newPage();
  await page.goto(horizon.url);
  await page.getByRole("button", { name: "Annually" }).click();
  await expect(page.getByRole("combobox", { name: "Month" })).toBeVisible();
  const months = await page.getByRole("combobox", { name: "Month" }).getByRole("option").allTextContents();
  expect(new Set(months).size).toBe(12);
  await context.close();
});

test("text typed in a task while it is being saved stays, and can be saved", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  const release = await holdNextChange(page);
  const text = dialog.getByRole("textbox", { name: "Task", exact: true });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await text.fill("Alpha, reworded");
  await save.click();
  // Going back to the old text is a change to what was sent.
  await text.fill("Alpha");
  release();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  expect((await horizon.task(id)).task.text).toBe("Alpha, reworded");
  await expect(text).toHaveValue("Alpha");
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect((await horizon.task(id)).task.text).toBe("Alpha");
});

test("a late save leaves another form of the same task open", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const release = await holdNextChange(page);
  const dialog = await act(page, "Alpha", "Add a follow up task");
  await dialog.getByLabel("Follow-up task").fill("Bravo");
  await dialog.getByRole("button", { name: "Add follow-up" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Add a task to do first" }).click();
  await dialog.getByRole("textbox", { name: "Task to do first" }).fill("Get the estimate");
  release();
  await expect(card(page, "Next").getByText("waiting for Alpha")).toHaveCount(1);
  await expect(dialog.getByLabel("Follow-up task")).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: "Task to do first" })).toHaveValue("Get the estimate");
});

test("what is typed in a task stays as the task is moved, raised, ordered and removed", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.topic("Garden", "soon");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task", exact: true });
  const typed = async () => {
    await expect(text).toHaveValue("Alpha, reworded");
    await expect(dialog.getByLabel("Note")).toHaveValue("By the door");
  };
  await text.fill("Alpha, reworded");
  await dialog.getByLabel("Note").fill("By the door");
  await dialog.getByRole("button", { name: "Move down" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Bravo/, /Alpha/]);
  await typed();
  await dialog.getByRole("button", { name: "Urgent" }).click();
  await expect(dialog.getByRole("button", { name: "Urgent" })).toHaveAttribute("aria-pressed", "true");
  await typed();
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await dialog.getByRole("option", { name: "Garden" }).click();
  await expect(dialog.getByRole("button", { name: "Show in Garden" })).toBeVisible();
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await typed();
  await dialog.getByRole("button", { name: "Delete Task" }).click();
  await expect(dialog).toContainText("Restore it to save your edit.");
  await typed();

  await dialog.getByRole("button", { name: "Restore" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await horizon.task(id)).task).toMatchObject({ text: "Alpha, reworded", note: "By the door", level: 2, topic: "Garden" });
});

test("saving a task keeps it open while something else typed for it is not saved", async ({ horizon, desktop }) => {
  const [alpha = "", bravo = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "link", taskId: bravo, rev: await horizon.rev(bravo), prereqId: alpha });
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: "Add a wait for “Alpha”" }).click();
  await dialog.getByLabel("How long").fill("2");
  await dialog.getByLabel("Note").fill("By the door");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Something else you typed for this task is not saved yet." })).toBeVisible();
  await expect(dialog.getByLabel("How long")).toHaveValue("2");
});

test("a follow-up typed for a task that another device removes can be saved once it is back", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await act(page, "Alpha", "Add a follow up task");
  const form = page.getByRole("dialog", { name: "Add a follow up task" });
  await form.getByLabel("Follow-up task").fill("Bravo");
  await horizon.act({ type: "remove", taskId: alpha, rev: await horizon.rev(alpha) });
  await refresh(page);
  await expect(form).toContainText("Restore it to save this.");
  await expect(form.getByRole("button", { name: "Add follow-up" })).toBeDisabled();
  await horizon.act({ type: "restore", taskId: alpha, rev: await horizon.rev(alpha) });
  await refresh(page);
  await form.getByRole("button", { name: "Add follow-up" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Task" }).getByRole("button", { name: "Bravo", exact: true })).toBeVisible();
});

test("a form that was opened and left empty does not keep the task open", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await act(page, "Alpha", "Move");
  const text = dialog.getByRole("textbox", { name: "Task", exact: true });
  // Text that is as it was is nothing to save.
  await text.fill("Alpha 2");
  await text.fill("Alpha");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Delete Task" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a name typed while it is being saved stays", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Kim Birthday", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Edit Kim Birthday" }).click();
  const form = annual.getByRole("form", { name: "Edit Kim Birthday" });
  const release = await holdNextChange(page);
  await form.getByLabel("Event name").fill("Kim B. Birthday");
  await form.getByRole("button", { name: "Save" }).click();
  await form.getByLabel("Event name").fill("Kim B. C. Birthday");
  release();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  const edited = annual.getByRole("form", { name: /^Edit Kim/ });
  await expect(edited.getByLabel("Event name")).toHaveValue("Kim B. C. Birthday");
  await edited.getByRole("button", { name: "Save" }).click();
  await expect(edited).toHaveCount(0);
  await expect(annual).toContainText("Kim B. C. Birthday");
});

test("an old answer does not hide that Horizon cannot be reached", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let requests = 0;
  await page.route("**/api/board", async (route) => {
    if (++requests === 1) await held;
    await route.continue();
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refresh(page);
  await page.route("**/api/actions", (route) => route.abort(), { times: 1 });
  await page.getByRole("checkbox", { name: "Complete Alpha" }).click();
  const warning = page.getByText("Horizon can’t be reached");
  await expect(warning).toBeVisible();
  const old = page.waitForResponse("**/api/board");
  release();
  await (await old).finished();
  // Time for the page to take the answer in.
  await page.waitForTimeout(300);
  await expect(warning).toBeVisible();
});

test("an old failure does not say that Horizon cannot be reached", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_topic", name: "Garden", list: "soon" });
  const page = await desktop();
  await openTopic(page, "Soon", "Garden");
  let fail = () => {};
  const held = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/api/topics/*", async (route) => (await held, route.abort()), { times: 1 });
  const asked = page.waitForRequest("**/api/topics/*");
  await refresh(page);
  const old = await asked;
  const answered = page.waitForResponse("**/api/topics/*");
  await refresh(page);
  await (await answered).finished();
  const failed = page.waitForEvent("requestfailed", (request) => request === old);
  fail();
  await failed;
  // Time for the page to take the failure in.
  await page.waitForTimeout(300);
  await expect(page.getByText("Horizon can’t be reached")).toHaveCount(0);
});

/** Makes the next change fail, but only once the returned function is called. */
async function failNextChange(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/actions", async (route) => (await held, route.abort()), { times: 1 });
  return release;
}

test("an edit that could not be saved is part of the next save of the same form", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const release = await failNextChange(page);
  await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Alpha, reworded");
  await save.click();
  await dialog.getByLabel("Note").fill("Office");
  release();
  const unsaved = page.getByRole("list", { name: "Unsaved changes" });
  await expect(unsaved).toBeVisible();
  await save.click();
  await expect(dialog).toHaveCount(0);
  // A retry of the first edit could only put old values back.
  await expect(unsaved).toHaveCount(0);
  expect((await horizon.task(id)).task).toMatchObject({ text: "Alpha, reworded", note: "Office" });
});

test("a retry followed by going back to the old text saves the old text", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task", exact: true });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const release = await failNextChange(page);
  await text.fill("Alpha, reworded");
  await save.click();
  await text.fill("Alpha");
  release();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect.poll(async () => (await horizon.task(id)).task.text).toBe("Alpha, reworded");
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect((await horizon.task(id)).task.text).toBe("Alpha");
});

/** Has Bravo wait for Alpha, and opens Bravo to change that wait. */
async function changingWait(horizon: Horizon, desktop: () => Promise<Page>) {
  const [alpha = "", id = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "link", taskId: id, prereqId: alpha, rev: await horizon.rev(id) });
  const page = await desktop();
  await waiting(page, "Soon");
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: /^(Change|Add) (the|a) wait for/ }).click();
  const savedDays = async () => (await horizon.task(id)).task.blockers?.[0]?.delay?.n;
  return { id, page, dialog, days: dialog.getByLabel("How long"), savedDays };
}

test("saving a task keeps a wait that is not saved yet", async ({ horizon, desktop }) => {
  const { id, page, dialog, days, savedDays } = await changingWait(horizon, desktop);
  await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Bravo, reworded");
  await days.fill("3");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect.poll(savedDays).toBe(3);
  expect((await horizon.task(id)).task.text).toBe("Bravo, reworded");
});

/** Makes the next change fail at once. */
const breakNextChange = (page: Page) => page.route("**/api/actions", (route) => route.abort(), { times: 1 });

/** It empties before a change that answered a question is saved. */
const unsavedList = (page: Page) => page.getByRole("list", { name: "Unsaved changes" });

const retry = (page: Page) => unsavedList(page).getByRole("button", { name: "Retry" }).click();

/** Asks which of the owner's own two changes stays. */
const outdated = (page: Page) => page.getByRole("dialog", { name: "You changed this since" });

/** Leaves two unsaved edits of Alpha behind: its text and note, then its text alone. */
async function editTwice(page: Page, secondFails: boolean) {
  const first = await panel(page, "Alpha");
  await first.getByRole("textbox", { name: "Task", exact: true }).fill("Alpha, old wording");
  await first.getByLabel("Note").fill("Office");
  await breakNextChange(page);
  await first.getByRole("button", { name: "Save", exact: true }).click();
  await expect(unsavedList(page).getByRole("listitem")).toHaveCount(1);
  await expect(first).toHaveCount(0);
  const second = await panel(page, "Alpha");
  await second.getByRole("textbox", { name: "Task", exact: true }).fill("Alpha, new wording");
  if (secondFails) await breakNextChange(page);
  await second.getByRole("button", { name: "Save", exact: true }).click();
}

test("retrying an edit does not bring back wording that was replaced since", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await editTwice(page, false);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await retry(page);
  // Only what was not replaced is still offered.
  await expect(outdated(page)).toContainText("Alpha, new wording");
  await expect(outdated(page)).toContainText("Office");
  await expect(outdated(page)).not.toContainText("old wording");
  await outdated(page).getByRole("button", { name: "Apply my change" }).click();
  await expect(unsavedList(page)).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task).toMatchObject({ text: "Alpha, new wording", note: "Office" });
});

test("retrying the older of two unsaved edits keeps the newer one", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await editTwice(page, true);
  await expect(unsavedList(page).getByRole("listitem")).toHaveCount(2);
  await unsavedList(page).getByRole("button", { name: "Retry" }).first().click();
  await expect(unsavedList(page).getByRole("listitem")).toHaveCount(1);
  await unsavedList(page).getByRole("button", { name: "Retry" }).click();
  await expect(unsavedList(page)).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task).toMatchObject({ text: "Alpha, new wording", note: "Office" });
});

test("a newer wait replaces one that was not saved", async ({ horizon, desktop }) => {
  const { page, dialog, days, savedDays } = await changingWait(horizon, desktop);
  await breakNextChange(page);
  await days.fill("3");
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(unsavedList(page)).toBeVisible();
  await dialog.getByRole("button", { name: /^(Change|Add) (the|a) wait for/ }).click();
  await days.fill("5");
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(unsavedList(page)).toHaveCount(0);
  await expect.poll(savedDays).toBe(5);
});

test("a wait that was not changed does not keep the task open", async ({ horizon, desktop }) => {
  const { dialog } = await changingWait(horizon, desktop);
  const unit = dialog.getByRole("group", { name: "Once that is done, wait" }).getByRole("combobox");
  await unit.selectOption("hours");
  await unit.selectOption("days");
  await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Bravo, reworded");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("a saved task shows its new text while it loads again", async ({ horizon, desktop }) => {
  const { id, page, dialog, days } = await changingWait(horizon, desktop);
  const text = dialog.getByRole("textbox", { name: "Task", exact: true });
  await text.fill("Bravo, reworded");
  await days.fill("3");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/tasks/${id}`, async (route) => (await held, route.continue()));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  await expect(text).toHaveValue("Bravo, reworded");
  await expect(dialog.getByText("This task changed since")).toHaveCount(0);
  release();
  await expect(days).toHaveValue("3");
  await expect(text).toHaveValue("Bravo, reworded");
});

test("a change to a wait that has ended since does not keep the task open", async ({ horizon, desktop }) => {
  const { dialog, days } = await changingWait(horizon, desktop);
  await days.fill("3");
  await dialog.getByRole("button", { name: /^Unlink/ }).click();
  await expect(days).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Bravo, reworded");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("a conflict over a wait shows both waits", async ({ horizon, desktop }) => {
  const { id, page, dialog, days } = await changingWait(horizon, desktop);
  await days.fill("3");
  const { task } = await horizon.task(id);
  await horizon.act({ type: "set_delay", taskId: id, rev: task.rev, linkId: task.blockers?.[0]?.linkId, delay: { kind: "days", n: 5 } });
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect(conflictOn(page)).toContainText("5 days");
  await expect(conflictOn(page)).toContainText("3 days");
});

test("an unsaved deadline is dropped once a newer one is saved", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "create", text: "Alpha", home: { kind: "now" }, deadline: "2027-03-03" });
  const page = await desktop();
  const setDeadline = async (date: string) => {
    const dialog = await panel(page, "Alpha");
    await dialog.getByLabel("Deadline").fill(date);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await breakNextChange(page);
  await setDeadline("2027-03-15");
  await expect(unsavedList(page)).toBeVisible();
  await setDeadline("2027-03-25");
  // A retry could only put the old date back.
  await expect(unsavedList(page)).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task.deadline).toBe("2027-03-25");
});

test("an unsaved yearly date stays listed after another change to it", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Robin Example", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  const edit = annual.getByRole("button", { name: "Edit Robin Example" });
  const form = annual.getByRole("form", { name: "Edit Robin Example" });
  await edit.click();
  await form.getByLabel("Day", { exact: true }).fill("6");
  await breakNextChange(page);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(unsavedList(page)).toBeVisible();
  await edit.click();
  await form.getByLabel("Event name").fill("Robin B. Example");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(annual).toContainText("Robin B. Example");
  await retry(page);
  await expect(outdated(page)).toContainText("May 4");
  await expect(outdated(page)).toContainText("May 6");
});

test("a yearly date is not saved over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "save_annual", name: "Robin Example", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Edit Robin Example" }).click();
  const form = annual.getByRole("form", { name: "Edit Robin Example" });
  await form.getByLabel("Event name").fill("Robin A. Example");
  await horizon.act({ type: "save_annual", annualId: id, rev: 1, name: "Robin Example", month: 5, day: 6 });
  await horizon.act({ type: "save_annual", name: "Sam Example", month: 6, day: 1 });
  await refresh(page);
  await expect(annual).toContainText("Sam Example");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(conflictOn(page)).toContainText("May 6");
});

test("moving a task twice in a topic is not mistaken for another device's change", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Alpha", "Bravo", "Charlie");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  const rows = list(page, "Trip", "To do");
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Charlie/]);
  await page.route("**/api/topics/*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  const alpha = page.getByRole("checkbox", { name: "Complete Alpha" });
  const board = page.waitForResponse("**/api/board");
  await alpha.press("Alt+ArrowDown");
  await board;
  await alpha.press("Alt+ArrowDown");
  await expect(rows).toHaveText([/Bravo/, /Alpha/, /Charlie/]);
  await expect(conflictOn(page)).toHaveCount(0);
  await expect(async () => {
    await alpha.press("Alt+ArrowDown");
    await expect(rows).toHaveText([/Bravo/, /Charlie/, /Alpha/], { timeout: 1000 });
  }).toPass();
  await expect(conflictOn(page)).toHaveCount(0);
});

test("a task typed for a topic that another device archived is not lost", async ({ horizon, desktop }) => {
  const { id } = await horizon.topic("Trip", "soon");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  await page.getByLabel("Add a task to Trip").fill("Pack the bags");
  await horizon.act({ type: "archive_topic", topicId: id, rev: 1 });
  await page.keyboard.press("Enter");
  const unsaved = page.getByRole("list", { name: "Unsaved changes" });
  await expect(unsaved).toContainText("Pack the bags");
  await unsaved.getByRole("button", { name: "Add to Next" }).click();
  await expect(unsaved).toHaveCount(0);
  await tab(page, "Next").click();
  await expect(list(page, "Next", "To do")).toHaveText([/Pack the bags/]);
});

test("a topic created late does not open over what the owner went on to", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  await tab(page, "Soon").click();
  await page.getByRole("button", { name: "Add topic" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Trip");
  const release = await holdNextChange(page);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Close" }).click();
  await tab(page, "Next").click();
  release();
  await expect(page.locator(".topic").filter({ hasText: "Trip" })).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page, "Next")).toBeVisible();
});

test("an open topic that could not be loaded again says it may be out of date", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Alpha", "Bravo");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  const rows = list(page, "Trip", "To do");
  await expect(rows).toHaveText([/Alpha/, /Bravo/]);
  await page.route("**/api/topics/*", (route) => route.abort(), { times: 1 });
  await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Alt+ArrowDown");
  await page.getByRole("button", { name: "Reconnect" }).click();
  await expect(rows).toHaveText([/Bravo/, /Alpha/]);
  await expect(page.getByRole("button", { name: "Reconnect" })).toHaveCount(0);
});

/** Bravo waits a while after Alpha, which is done. Returns Bravo's ID. */
async function runningWait(horizon: Horizon) {
  const [alpha = ""] = await horizon.addNow("Alpha");
  const bravo = await horizon.act({ type: "create", text: "Bravo", prereqId: alpha, delay: { kind: "days", n: 5 } });
  await horizon.act({ type: "complete", taskId: alpha, rev: await horizon.rev(alpha) });
  return bravo;
}

test("saving a task keeps a new date for its wait that is not saved yet", async ({ horizon, desktop }) => {
  const bravo = await runningWait(horizon);
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: "More time for “Alpha”" }).click();
  await dialog.getByLabel("Ask again on").fill("2027-04-20");
  await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Bravo, reworded");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect.poll(async () => (await horizon.task(bravo)).task.blockers?.[0]?.asksAt).toContain("2027-04-20");
  await expect(page.getByRole("dialog", { name: "Changed on another device" })).toHaveCount(0);
});

test("a new date for a wait stays as its task is removed, and can be saved once it is back", async ({ horizon, desktop }) => {
  const bravo = await runningWait(horizon);
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: "More time for “Alpha”" }).click();
  await dialog.getByLabel("Ask again on").fill("2027-04-20");
  await dialog.getByRole("button", { name: "Delete Task" }).click();
  await expect(dialog.getByRole("button", { name: "Restore" })).toBeVisible();
  await expect(dialog.getByLabel("Ask again on")).toHaveValue("2027-04-20");
  await expect(dialog.getByRole("button", { name: "Save date" })).toBeDisabled();
  await expect(dialog).toContainText("Restore it to save this.");
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(dialog.getByRole("button", { name: "Delete Task" })).toBeVisible();
  await expect(dialog.getByLabel("Ask again on")).toHaveValue("2027-04-20");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect.poll(async () => (await horizon.task(bravo)).task.blockers?.[0]?.asksAt).toContain("2027-04-20");
});

test("a wait typed for a task stays as the task is removed, and can be saved once it is back", async ({ horizon, desktop }) => {
  const [alpha = "", bravo = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "link", taskId: bravo, rev: await horizon.rev(bravo), prereqId: alpha });
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: "Add a wait for “Alpha”" }).click();
  await dialog.getByLabel("How long").fill("2");
  await dialog.getByRole("button", { name: "Delete Task" }).click();
  await expect(dialog).toContainText("Restore it to save this.");
  await expect(dialog.getByLabel("How long")).toHaveValue("2");
  await expect(dialog.getByRole("button", { name: "Save wait" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Restore" }).click();
  await dialog.getByRole("button", { name: "Save wait" }).click();
  await expect.poll(async () => (await horizon.task(bravo)).task.blockers?.[0]?.delay?.n).toBe(2);
});

test("a new date for a wait is not saved over one from another device", async ({ horizon, desktop }) => {
  const bravo = await runningWait(horizon);
  const linkId = (await horizon.task(bravo)).task.blockers?.[0]?.linkId;
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: "More time for “Alpha”" }).click();
  await dialog.getByLabel("Ask again on").fill("2027-03-20");
  await horizon.act({ type: "more_time", taskId: bravo, rev: await horizon.rev(bravo), linkId, askOn: "2027-05-05" });
  await refresh(page);
  await expect(dialog).toContainText("May 5");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(conflictOn(page)).toBeVisible();
  expect((await horizon.task(bravo)).task.blockers?.[0]?.asksAt).toContain("2027-05-05");
});
