import { card, details, expect, list, menu, test } from "./horizon.ts";

test("a refusal shows above the dialog it came from", async ({ phone }) => {
  const page = await phone();
  await page.getByRole("button", { name: "People" }).tap();
  const birthdays = page.getByRole("region", { name: "Birthdays" });
  await birthdays.getByLabel("Name").fill("Sam Example");
  await birthdays.getByLabel("Month").selectOption("2");
  await birthdays.getByLabel("Day").fill("30");
  await birthdays.getByRole("button", { name: "Add birthday" }).tap();
  await expect(page.getByRole("status")).toContainText("Save the birthday of Sam Example");
  // A tap lands only if nothing covers the message.
  await page.getByRole("button", { name: "Dismiss" }).tap();
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  await expect(birthdays.getByLabel("Name")).toHaveValue("Sam Example");
});

test("an unsaved change can be retried from inside a dialog", async ({ horizon, phone }) => {
  const page = await phone();
  await page.getByRole("button", { name: "People" }).tap();
  const contacts = page.getByRole("region", { name: "Contacts" });
  await expect(contacts).toBeVisible();
  await horizon.stop();
  await contacts.getByLabel("Name").fill("Kim Example");
  await contacts.getByRole("button", { name: "Add contact" }).tap();
  const unsaved = page.getByRole("list", { name: "Unsaved changes" });
  await expect(unsaved).toContainText("Save the contact Kim Example");
  await horizon.start();
  await unsaved.getByRole("button", { name: "Retry" }).tap();
  await expect(contacts.getByRole("listitem")).toContainText("Kim Example");
  await expect(unsaved).toHaveCount(0);
});

test("a save without an answer is shown, then listed as not saved", async ({ phone }) => {
  const page = await phone();
  await page.route("**/api/actions", () => undefined);
  await page.getByLabel("Add a task to Today").fill("Buy milk");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Saving… Add “Buy milk” to Today");
  await expect(page.getByRole("list", { name: "Unsaved changes" })).toContainText("Buy milk", { timeout: 20_000 });
  await expect(page.getByRole("status")).not.toContainText("Saving…");
});

test("an edit outlives a removal or deletion on another device", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  const page = await desktop();
  const dialog = await details(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task" });
  await text.fill("Alpha, with many more words");
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const rev = async () => (await horizon.task(id)).task.rev;

  await horizon.act({ type: "remove", taskId: id, rev: await rev() });
  await refresh();
  await expect(dialog).toContainText("Restore it to save your edit.");
  await expect(text).toHaveValue("Alpha, with many more words");

  await horizon.act({ type: "erase", taskId: id, rev: await rev(), confirm: true });
  await refresh();
  await expect(dialog).toContainText("your edit can’t be saved");
  await expect(text).toHaveValue("Alpha, with many more words");
});

test("typed text stays when stepping to another card", async ({ desktop }) => {
  const page = await desktop();
  await page.getByLabel("Add a task to Tomorrow").fill("Pack a bag");
  await page.getByRole("button", { name: "Later than Tomorrow" }).click();
  await expect(page.getByRole("button", { name: "Back to Tomorrow" })).toBeVisible();
  await page.getByRole("button", { name: "Back to Tomorrow" }).click();
  await expect(page.getByLabel("Add a task to Tomorrow")).toHaveValue("Pack a bag");
});

test("deleting a person asks first", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_contact", name: "Kim Example" });
  const page = await desktop();
  await page.getByRole("button", { name: "People" }).click();
  const contacts = page.getByRole("region", { name: "Contacts" });
  await contacts.getByRole("button", { name: "Delete Kim Example" }).click();
  await contacts.getByRole("button", { name: "Cancel" }).click();
  await expect(contacts).toContainText("Kim Example");
  await contacts.getByRole("button", { name: "Delete Kim Example" }).click();
  await contacts.getByRole("button", { name: "Delete contact" }).click();
  await expect(contacts.getByRole("listitem")).toHaveCount(0);
});

test("Undo from the keyboard returns to the task", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
  const page = await desktop();
  await menu(page, "Alpha", "Remove");
  // The removal moves focus first. No person reaches Undo before it has.
  await expect(card(page, "Today").getByRole("heading", { name: "Today" })).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeFocused();
});

test("an own change beside an open edit is not reported as someone else's", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  const { rev } = (await horizon.task(id)).task;
  await horizon.act({ type: "add_condition", taskId: id, rev, text: "the estimate" });
  const page = await desktop();
  const dialog = await details(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task" });
  await text.fill("Alpha, reworded");
  await dialog.getByRole("button", { name: "Got the estimate" }).click();
  await expect(dialog.getByRole("button", { name: "Wait again" })).toBeVisible();
  await expect(dialog.getByText("This task changed since you started editing.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Alpha, reworded/]);
});

test("dated work can go to Someday without its deadline", async ({ horizon, desktop }) => {
  const { cards, planningDate } = await horizon.board();
  await horizon.act({ type: "create", text: "Alpha", card: cards[0].card, deadline: planningDate });
  const page = await desktop();
  await menu(page, "Alpha", "Move to another card…", "Someday");
  const question = page.getByRole("dialog", { name: "Someday has no date" });
  await question.getByRole("button", { name: "Remove deadline" }).click();
  await expect(list(page, "Someday", "To do")).toHaveText([/Alpha/]);
  await expect(card(page, "Someday")).not.toContainText("Due");
});

test("a completion without a recorded date says so", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  await horizon.act({ type: "complete", taskId: id, rev: (await horizon.task(id)).task.rev });
  const page = await desktop();
  await page.route(`**/api/tasks/${id}`, async (route) => {
    const response = await route.fetch();
    const detail = await response.json();
    delete detail.task.completedOn;
    await route.fulfill({ response, json: detail });
  });
  const dialog = await details(page, "Alpha");
  await expect(dialog).toContainText("Completed, with no date recorded, planned for Today");
});
