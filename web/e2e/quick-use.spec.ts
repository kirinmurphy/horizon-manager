import type { Locator, Page } from "@playwright/test";
import { act, card, expect, history, list, move, openTopic, panel, setLevel, tab, test, topicMenu, typeDate, waiting } from "./horizon.ts";

async function slow(page: Page, path: string) {
  await page.route(path, async (route) => {
    await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });
}

test("a refused retry keeps what was typed", async ({ horizon, phone }) => {
  const { id } = await horizon.topic("Office", "soon");
  const page = await phone();
  await openTopic(page, "Soon", "Office");
  await horizon.stop();
  await page.getByLabel("Add a task to Office").fill("Buy stamps");
  await page.keyboard.press("Enter");
  const unsaved = page.getByRole("list", { name: "Unsaved changes" });
  await expect(unsaved).toContainText("Buy stamps");

  await horizon.start();
  await horizon.act({ type: "archive_topic", topicId: id, rev: 1 });
  await unsaved.getByRole("button", { name: "Retry" }).tap();
  await unsaved.getByRole("button", { name: "Add to Next" }).tap();
  await expect(unsaved).toHaveCount(0);
  await tab(page, "Next").tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Buy stamps/]);
});

test.describe("a birthday answered late", () => {
  test.use({ at: "2027-01-02T20:00:00Z" });

  test("still reminds next year", async ({ horizon, phone }) => {
    await horizon.act({ type: "save_annual", name: "Sam Birthday", month: 1, day: 2 });
    const page = await phone();
    await horizon.stop();
    await page.getByRole("checkbox", { name: "Done: Sam Birthday" }).tap();
    const unsaved = page.getByRole("list", { name: "Unsaved changes" });
    await expect(unsaved).toBeVisible();
    horizon.setClock("2027-01-03T09:00:00Z");
    await horizon.start();
    await unsaved.getByRole("button", { name: "Retry" }).tap();
    await expect(unsaved).toHaveCount(0);
    horizon.setClock("2027-12-31T09:00:00Z");
    await page.reload();
    await expect(list(page, "Next", "To do")).toHaveText([/Sam Birthday/]);
  });
});

test("a refused follow-up keeps its form", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await act(page, "Alpha", "Add a follow up task");
  await page.getByLabel("Follow-up task").fill("Bravo");
  await horizon.act({ type: "remove", taskId: id, rev: (await horizon.task(id)).task.rev });
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Add “Bravo” after “Alpha”" })).toBeVisible();
  await expect(page.getByLabel("Follow-up task")).toHaveValue("Bravo");
});

test("quick changes to one task are not mistaken for another device's", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await slow(page, "**/api/board");
  await setLevel(page, "Alpha", "Priority");
  await move(page, "Alpha", "Soon");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Alpha \(Priority\)/]);
  expect((await horizon.task(id)).task).toMatchObject({ level: 1, home: { kind: "soon" } });
});

test("two outdated changes each get their question", async ({ horizon, desktop }) => {
  const ids = await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  for (const id of ids) {
    await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, note: "By the door" });
  }
  await horizon.act({ type: "mark", taskId: ids[0], rev: (await horizon.task(ids[0] ?? "")).task.rev, level: 2 });
  await slow(page, "**/api/actions");
  // The rows are still those from before the edits.
  for (const name of ["Alpha", "Bravo"]) await page.getByRole("button", { name, exact: true }).press("c");
  const question = page.getByRole("dialog", { name: "Changed on another device" });
  for (const name of ["Alpha", "Bravo"]) {
    await expect(question.getByText(`Make “${name}” Priority`)).toBeVisible();
    await expect(question.getByRole("definition").filter({ hasText: name === "Alpha" ? "Urgent" : "None" })).toBeVisible();
    await question.getByRole("button", { name: "Apply my change" }).click();
  }
  await expect(card(page, "Next").getByText("(Priority)")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeEnabled();
});

test("a typed date to ask again is saved once, when it is complete", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha");
  const bravo = await horizon.act({ type: "create", text: "Bravo", prereqId: alpha, delay: { kind: "days", n: 5 } });
  await horizon.act({ type: "complete", taskId: alpha, rev: await horizon.rev(alpha) });
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await panel(page, "Bravo");
  await dialog.getByRole("button", { name: "More time for “Alpha”" }).click();
  await dialog.getByLabel("Ask again on").focus();
  const before = (await horizon.task(bravo)).history.length;
  await typeDate(page, "12", "24", "2098");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await horizon.task(bravo)).task.blockers?.[0]?.asksAt).toContain("2098-12-24");
  expect((await horizon.task(bravo)).history).toHaveLength(before + 1);
});

test("the keyboard keeps its place", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  const alpha = page.getByRole("button", { name: "Alpha", exact: true });
  await alpha.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(alpha).toBeFocused();

  await page.getByRole("checkbox", { name: "Complete Alpha" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("checkbox", { name: "Reopen Alpha" })).toBeFocused();

  await page.getByRole("button", { name: "Bravo", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Delete Task", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(tab(page, "Next")).toBeFocused();
});

test("saving one setting keeps another device's change to a different one", async ({ horizon, desktop }) => {
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Days before a yearly date to remind me").fill("5");
  await horizon.act({ type: "settings", settings: { dueSoonDays: 10 } });
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved");
  expect((await horizon.board()).settings).toMatchObject({ dueSoonDays: 10, annualNotice: 5 });
});

test("tasks ticked off in quick succession are all completed", async ({ horizon, phone }) => {
  const [alpha = ""] = await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "create", text: "Charlie", prereqId: alpha });
  const page = await phone();
  await slow(page, "**/api/actions");
  await slow(page, "**/api/board");
  await page.getByRole("checkbox", { name: "Complete Alpha" }).tap();
  await page.getByRole("checkbox", { name: "Complete Bravo" }).tap();
  // Completing Alpha changes Charlie too, which is still this page's own doing.
  await waiting(page, "Soon");
  await setLevel(page, "Charlie", "Priority");
  // Every save before it is slowed too.
  await expect(page.locator(".task[data-level]")).toHaveText(/Charlie/, { timeout: 15_000 });
  await tab(page, "Next").tap();
  await expect(list(page, "Next", "Completed")).toHaveCount(2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/** Makes the browser act as if an input method were still putting a word together. */
const composingEnter = (box: Locator) =>
  box.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));

test("Enter saves a task from its name and its note", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  const name = dialog.getByRole("textbox", { name: "Task" });
  const note = dialog.getByLabel("Note");
  await name.press("Enter");
  await expect(name).toHaveValue("Alpha");
  await expect(dialog).toBeVisible();
  await name.fill("Alpha\nand Bravo");
  await expect(name).toHaveValue("Alpha and Bravo");
  await composingEnter(name);
  await expect(dialog).toBeVisible();
  await name.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task.text).toBe("Alpha and Bravo");

  await panel(page, "Alpha");
  await note.fill("One");
  await note.press("Shift+Enter");
  await page.keyboard.type("Two");
  await expect(note).toHaveValue("One\nTwo");
  await note.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task.note).toBe("One\nTwo");
});

test("on a phone, Enter adds a line to a note and saves a name", async ({ horizon, phone }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await phone();
  const dialog = await panel(page, "Alpha");
  const note = dialog.getByLabel("Note");
  await note.fill("One");
  await note.press("Enter");
  await page.keyboard.type("Two");
  await expect(note).toHaveValue("One\nTwo");
  await dialog.getByRole("textbox", { name: "Task" }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(id)).task.note).toBe("One\nTwo");
});

test("a pasted line break leaves the cursor of a name where it is", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const name = (await panel(page, "Alpha")).getByRole("textbox", { name: "Task" });
  await name.press("Home");
  await page.evaluate(() => document.execCommand("insertText", false, "One\nTwo "));
  await page.keyboard.type("x");
  await expect(name).toHaveValue("One Two xAlpha");
});

test("Enter submits every form of a task, and Escape closes only that form", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  const forms = [
    ["Move", dialog.getByRole("combobox", { name: "Move to" })],
    ["Add a follow up task", page.getByLabel("Follow-up task")],
    ["Add a task to do first", page.getByRole("textbox", { name: "Task to do first" })],
    ["Link to a task to do first", page.getByRole("searchbox")],
  ] as const;
  for (const [name, box] of forms) {
    await button(name).press("Enter");
    await expect(box, name).toBeFocused();
    await page.keyboard.type("x");
    await page.keyboard.press("Escape");
    await expect(box, name).toHaveCount(0);
    await expect(button(name)).toBeFocused();
  }
  // A form covers the task until it is saved or cancelled.
  await button("Add a follow up task").click();
  const form = page.getByRole("dialog", { name: "Add a follow up task" });
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await button("Add a follow up task").click();
  // What a wait means is explained on demand.
  await expect(form.getByRole("tooltip")).toBeHidden();
  await form.getByRole("button", { name: "About waits" }).hover();
  await expect(form.getByRole("tooltip")).toContainText("0 means no wait.");

  await dialog.getByLabel("Follow-up task").fill("Delta");
  await dialog.getByLabel("Follow-up task").press("Enter");
  await expect(dialog.getByRole("button", { name: "Delta", exact: true })).toBeVisible();
  await expect(button("Add a follow up task")).toBeFocused();

  // The search takes its first match once something is typed.
  await button("Link to a task to do first").press("Enter");
  await expect(dialog.getByRole("button", { name: /^Bravo/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("searchbox")).toBeVisible();
  await page.keyboard.type("char");
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("“Alpha” waits for “Charlie”");
  await expect(button("Link them")).toBeFocused();
  await dialog.getByLabel("How long").fill("2");
  await dialog.getByLabel("How long").press("Enter");
  await expect(dialog).toContainText("Then a wait of 2 days");

  await dialog.getByRole("button", { name: "Change the wait for “Charlie”" }).press("Enter");
  await dialog.getByLabel("How long").press("Escape");
  await expect(dialog.getByLabel("How long")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Change the wait for “Charlie”" }).press("Enter");
  await dialog.getByLabel("How long").fill("3");
  await dialog.getByLabel("How long").press("Enter");
  await expect(dialog).toContainText("Then a wait of 3 days");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect((await horizon.task(alpha)).task.status).toBe("waiting");
});

test("Escape closes the explanation of a wait before the form around it", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  await act(page, "Alpha", "Add a follow up task");
  const form = page.getByRole("dialog", { name: "Add a follow up task" });
  await form.getByLabel("Follow-up task").fill("Bravo");
  const icon = form.getByRole("button", { name: "About waits" });
  await icon.focus();
  await expect(form.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form.getByRole("tooltip")).toBeHidden();
  await expect(form.getByLabel("Follow-up task")).toHaveValue("Bravo");
  await expect(icon).toBeFocused();
  await icon.press("Enter");
  await expect(form.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form.getByRole("tooltip")).toBeHidden();

  // Also when it is only pointed at, and what is typed has the focus.
  await form.getByLabel("Follow-up task").focus();
  await icon.hover();
  await expect(form.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form.getByRole("tooltip")).toBeHidden();
  await expect(form.getByLabel("Follow-up task")).toBeFocused();
  // Hidden, it stays so while the icon keeps the focus.
  await icon.click();
  await expect(form.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await form.getByLabel("Follow-up task").hover();
  await expect(form.getByRole("tooltip")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("a confirmation starts on Cancel, and Escape closes only that", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  await horizon.act({ type: "save_annual", name: "Kim Birthday", month: 5, day: 4 });
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  await history(dialog);
  const erase = dialog.getByRole("button", { name: "Delete permanently…" });
  const asked = dialog.getByRole("group", { name: "Delete permanently" });
  await erase.press("Enter");
  await expect(asked.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(asked).toHaveCount(0);
  await expect(erase).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(asked).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(asked).toHaveCount(0);
  await expect(erase).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha/]);

  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Delete Kim Birthday" }).press("Enter");
  await expect(annual.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(annual.getByRole("button", { name: "Delete Kim Birthday" })).toBeFocused();
  await annual.getByRole("button", { name: "Edit Kim Birthday" }).press("Enter");
  await expect(annual.getByRole("form", { name: "Edit Kim Birthday" }).getByLabel("Event name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(annual.getByRole("form", { name: "Edit Kim Birthday" })).toHaveCount(0);
  await expect(annual.getByRole("button", { name: "Edit Kim Birthday" })).toBeFocused();
});

test("the question about waiting tasks is answered with the keyboard alone", async ({ horizon, desktop }) => {
  const [old = ""] = await horizon.addNow("Old plan", "New plan");
  const desk = await horizon.act({ type: "create", text: "Order a desk", prereqId: old });
  const page = await desktop();
  await act(page, "Old plan", "Delete Task");
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  const instead = question.getByLabel("Wait for another task instead");
  const search = question.getByRole("searchbox");
  await instead.press("Space");
  await search.fill("new");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(question).toBeVisible();
  await expect(instead).not.toBeChecked();
  await instead.press("Space");
  await search.fill("new");
  await expect(question.getByRole("button", { name: /^New plan/ })).toBeVisible();
  await search.press("Enter");
  await expect(question).toContainText("Wait for another task instead: New plan");
  await expect(question).toBeVisible();
  await instead.press("Enter");
  await expect(question).toHaveCount(0);
  await expect.poll(async () => (await horizon.task(desk)).task.blockers?.[0]?.text).toBe("New plan");
});

test("Enter and Escape work in the other forms", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon");
  const page = await desktop();
  const dialog = page.getByRole("dialog");
  await tab(page, "Soon").click();
  await topicMenu(page, "Trip");
  await dialog.getByLabel("Name").fill("Holiday");
  await dialog.getByLabel("Name").press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(list(page, "Soon", "To do")).toHaveText([/Holiday/]);
  await card(page, "Soon").getByRole("button", { name: "Add topic" }).click();
  await dialog.getByLabel("Name").press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  await dialog.getByLabel("Days before a yearly date to remind me").fill("9");
  await dialog.getByLabel("Days before a yearly date to remind me").press("Enter");
  await expect(page.getByRole("status")).toContainText("Settings saved");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await tab(page, "Annually").click();
  await card(page, "Annually").getByLabel("Event name").fill("Kim Birthday");
  await card(page, "Annually").getByLabel("Day", { exact: true }).press("Enter");
  await expect(card(page, "Annually").getByRole("listitem")).toHaveText([/Kim Birthday/]);
});
