import type { Locator, Page } from "@playwright/test";
import type { Contact } from "../src/api.ts";
import { card, details, expect, list, menu, openTopic, openWaiting, tab, test, type Horizon } from "./horizon.ts";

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
  await page.getByRole("button", { name: "waiting for Alpha" }).click();
  const dialog = await details(page, "Bravo");
  await dialog.getByRole("button", { name: "Change wait" }).click();
  await dialog.getByLabel("How long").fill("3");
  await horizon.act({ type: "edit", taskId: second, rev: (await horizon.task(second)).task.rev, text: "Bravo from the phone" });
  await refresh(page);
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Bravo from the phone");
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

test("undoing a contact asks nothing again after its conflict was answered", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "save_contact", name: "Kim Example", flagged: true });
  const page = await desktop();
  const { contacts } = await horizon.get<{ contacts: Contact[] }>("/api/people");
  await horizon.act({ type: "save_contact", personId: id, rev: contacts[0]?.rev, name: "Kim B. Example" });
  await page.getByRole("checkbox", { name: "Done: Get in touch with Kim Example" }).click();
  await page.getByRole("button", { name: "Apply my change" }).click();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("checkbox", { name: "Done: Get in touch with Kim B. Example" })).not.toBeChecked();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a late save leaves the next dialog and its text open", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const release = await holdNextChange(page);
  await menu(page, "Alpha", "Add a follow-up task…");
  await page.getByLabel("Follow-up task").fill("Charlie");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  const dialog = await details(page, "Bravo");
  await dialog.getByRole("textbox", { name: "Task" }).fill("Bravo, reworded");
  release();
  await expect(card(page, "Now").getByRole("button", { name: "waiting for Alpha", includeHidden: true })).toHaveCount(1);
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Bravo, reworded");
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
  const dialog = await details(page, "Alpha");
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

test("a check-in date is not saved over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, text: "Alpha from the phone" });
  await refresh(page);
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Alpha from the phone");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(conflictOn(page)).toBeVisible();
  await expect(list(page, "Soon", "Waiting")).toHaveCount(1);
});

test("text typed in a task while it is being saved stays, and can be saved", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await details(page, "Alpha");
  const release = await holdNextChange(page);
  const text = dialog.getByRole("textbox", { name: "Task" });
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

test("a late save leaves another step of the same menu open", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const release = await holdNextChange(page);
  await page.getByRole("button", { name: "Actions for Alpha" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add a follow-up task…" }).click();
  await dialog.getByLabel("Follow-up task").fill("Bravo");
  await dialog.getByRole("button", { name: "Add follow-up" }).click();
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Wait for something else…" }).click();
  await dialog.getByLabel("Waiting for").fill("the estimate");
  release();
  await expect(card(page, "Now").getByRole("button", { name: "waiting for Alpha", includeHidden: true })).toHaveCount(1);
  await expect(dialog.getByLabel("Waiting for")).toHaveValue("the estimate");
});

test("a name typed while it is being saved stays", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_contact", name: "Kim Example" });
  await horizon.act({ type: "save_annual", name: "Kim Example", kind: "birthday", month: 5, day: 4 });
  const page = await desktop();
  const rename = async (region: Locator) => {
    await region.getByRole("button", { name: "Edit Kim Example" }).click();
    const form = region.getByRole("listitem").filter({ has: page.getByLabel("Name") });
    const release = await holdNextChange(page);
    await form.getByLabel("Name").fill("Kim B. Example");
    await form.getByRole("button", { name: "Save" }).click();
    await form.getByLabel("Name").fill("Kim B. C. Example");
    release();
    await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
    await expect(form.getByLabel("Name")).toHaveValue("Kim B. C. Example");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toHaveCount(0);
    await expect(region).toContainText("Kim B. C. Example");
  };
  await tab(page, "Annually").click();
  await rename(card(page, "Annually"));
  await page.getByRole("button", { name: "People" }).click();
  await rename(page.getByRole("region", { name: "Contacts" }));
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
  const dialog = await details(page, "Alpha");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const release = await failNextChange(page);
  await dialog.getByRole("textbox", { name: "Task" }).fill("Alpha, reworded");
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
  const dialog = await details(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task" });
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

test("saving a task keeps a check-in date that is not saved yet", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Alpha");
  await dialog.getByRole("textbox", { name: "Task" }).fill("Alpha, reworded");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect.poll(async () => (await horizon.task(id)).task.blockers?.[0]?.checkin).toBe("2027-03-12");
  expect((await horizon.task(id)).task.text).toBe("Alpha, reworded");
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
  const first = await details(page, "Alpha");
  await first.getByRole("textbox", { name: "Task" }).fill("Alpha, old wording");
  await first.getByLabel("Note").fill("Office");
  await breakNextChange(page);
  await first.getByRole("button", { name: "Save", exact: true }).click();
  await expect(unsavedList(page).getByRole("listitem")).toHaveCount(1);
  await expect(first).toHaveCount(0);
  const second = await details(page, "Alpha");
  await second.getByRole("textbox", { name: "Task" }).fill("Alpha, new wording");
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

test("retrying a contact's reminder keeps a newer name", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_contact", name: "Kim Example" });
  const page = await desktop();
  await page.getByRole("button", { name: "People" }).click();
  const contacts = page.getByRole("region", { name: "Contacts" });
  await breakNextChange(page);
  await contacts.getByRole("checkbox", { name: "Remind me" }).click();
  await expect(unsavedList(page)).toBeVisible();
  await contacts.getByRole("button", { name: "Edit Kim Example", exact: true }).click();
  await contacts.getByRole("listitem").getByLabel("Name").fill("Kim B. Example");
  await contacts.getByRole("listitem").getByRole("button", { name: "Save" }).click();
  await expect(contacts.getByRole("button", { name: "Edit Kim B. Example" })).toBeVisible();
  await retry(page);
  await outdated(page).getByRole("button", { name: "Apply my change" }).click();
  await expect(unsavedList(page)).toHaveCount(0);
  const saved = async () => (await horizon.get<{ contacts: Contact[] }>("/api/people")).contacts;
  await expect.poll(saved).toMatchObject([{ name: "Kim B. Example", flagged: true }]);
});

test("a newer check-in date replaces one that was not saved", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Alpha");
  await breakNextChange(page);
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(unsavedList(page)).toBeVisible();
  await dialog.getByLabel("Check in on").fill("2027-03-20");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(unsavedList(page)).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task.blockers?.[0]?.checkin).toBe("2027-03-20");
});

test("a wait or date that was not changed does not keep the task open", async ({ horizon, desktop }) => {
  const [first = "", second = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "link", taskId: second, rev: (await horizon.task(second)).task.rev, prereqId: first });
  await horizon.act({ type: "add_condition", taskId: second, rev: (await horizon.task(second)).task.rev, text: "the estimate" });
  const page = await desktop();
  await page.getByRole("button", { name: "waiting for Alpha" }).click();
  const dialog = await details(page, "Bravo");
  await dialog.getByRole("button", { name: "Change wait" }).click();
  const unit = dialog.getByRole("group", { name: "Once that is done, wait" }).getByRole("combobox");
  await unit.selectOption("hours");
  await unit.selectOption("days");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  await dialog.getByLabel("Check in on").fill("");
  await dialog.getByRole("textbox", { name: "Task" }).fill("Bravo, reworded");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("a saved task shows its new text while it loads again", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task" });
  await text.fill("Alpha, reworded");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/tasks/${id}`, async (route) => (await held, route.continue()));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  await expect(text).toHaveValue("Alpha, reworded");
  await expect(dialog.getByText("This task changed since")).toHaveCount(0);
  release();
  await expect(dialog.getByLabel("Check in on")).toHaveValue("2027-03-12");
  await expect(text).toHaveValue("Alpha, reworded");
});

test("a date typed for something that arrived since does not keep the task open", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  await dialog.getByRole("button", { name: "Got the estimate" }).click();
  await expect(dialog.getByLabel("Check in on")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Task" }).fill("Alpha, reworded");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("a conflict over a check-in date shows both dates", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  const { task } = await horizon.task(id);
  await horizon.act({ type: "set_checkin", taskId: id, rev: task.rev, conditionId: task.blockers?.[0]?.conditionId, checkin: "2027-03-20" });
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(conflictOn(page)).toContainText("Mar 20");
  await expect(conflictOn(page)).toContainText("Mar 12");
});

test("an unsaved deadline is dropped once a newer one is saved", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "create", text: "Alpha", home: { kind: "now" }, deadline: "2027-03-03" });
  const page = await desktop();
  const setDeadline = async (date: string) => {
    const dialog = await details(page, "Alpha");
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
  await horizon.act({ type: "save_annual", name: "Robin Example", kind: "birthday", month: 5, day: 4 });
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
  await form.getByLabel("Name").fill("Robin B. Example");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(annual).toContainText("Robin B. Example");
  await retry(page);
  await expect(outdated(page)).toContainText("May 4");
  await expect(outdated(page)).toContainText("May 6");
});

test("a yearly date is not saved over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "save_annual", name: "Robin Example", kind: "birthday", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Edit Robin Example" }).click();
  const form = annual.getByRole("form", { name: "Edit Robin Example" });
  await form.getByLabel("Name").fill("Robin A. Example");
  await horizon.act({ type: "save_annual", annualId: id, rev: 1, name: "Robin Example", kind: "birthday", month: 5, day: 6 });
  await horizon.act({ type: "save_annual", name: "Sam Example", kind: "birthday", month: 6, day: 1 });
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
  await unsaved.getByRole("button", { name: "Add to Now" }).click();
  await expect(unsaved).toHaveCount(0);
  await tab(page, "Now").click();
  await expect(list(page, "Now", "To do")).toHaveText([/Pack the bags/]);
});

test("a topic created late does not open over what the owner went on to", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  await tab(page, "Soon").click();
  await page.getByRole("button", { name: "New topic" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Trip");
  const release = await holdNextChange(page);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Close" }).click();
  await tab(page, "Now").click();
  release();
  await expect(page.locator(".topic").filter({ hasText: "Trip" })).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page, "Now")).toBeVisible();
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
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Bravo");
  await dialog.getByRole("button", { name: "More time for “Alpha”" }).click();
  await dialog.getByLabel("Ask again on").fill("2027-04-20");
  await dialog.getByRole("textbox", { name: "Task" }).fill("Bravo, reworded");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is not saved yet" })).toBeVisible();
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect.poll(async () => (await horizon.task(bravo)).task.blockers?.[0]?.asksAt).toContain("2027-04-20");
  await expect(page.getByRole("dialog", { name: "Changed on another device" })).toHaveCount(0);
});

test("a new date for a wait is not saved over one from another device", async ({ horizon, desktop }) => {
  const bravo = await runningWait(horizon);
  const linkId = (await horizon.task(bravo)).task.blockers?.[0]?.linkId;
  const page = await desktop();
  await openWaiting(page, "Soon");
  const dialog = await details(page, "Bravo");
  await dialog.getByRole("button", { name: "More time for “Alpha”" }).click();
  await dialog.getByLabel("Ask again on").fill("2027-03-20");
  await horizon.act({ type: "more_time", taskId: bravo, rev: await horizon.rev(bravo), linkId, askOn: "2027-05-05" });
  await refresh(page);
  await expect(dialog).toContainText("May 5");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(conflictOn(page)).toBeVisible();
  expect((await horizon.task(bravo)).task.blockers?.[0]?.asksAt).toContain("2027-05-05");
});
