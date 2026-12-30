import { card, closeTopic, details, expect, list, menu, openTopic, tab, test } from "./horizon.ts";

test("a refusal shows above the dialog it came from", async ({ phone }) => {
  const page = await phone();
  await tab(page, "Soon").tap();
  await page.getByRole("button", { name: "New topic" }).filter({ visible: true }).tap();
  const dialog = page.getByRole("dialog", { name: "New topic in Soon" });
  await dialog.getByLabel("Name").fill("   ");
  await dialog.getByRole("button", { name: "Create topic" }).tap();
  await expect(page.getByRole("status")).toContainText("Create the topic");
  // A tap lands only if nothing covers the message.
  await page.getByRole("button", { name: "Dismiss" }).tap();
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  await expect(dialog.getByLabel("Name")).toHaveValue("   ");
});

test("typed text stays with its list while another is open", async ({ horizon, desktop }) => {
  await horizon.topic("Office", "soon");
  const page = await desktop();
  await tab(page, "Soon").click();
  await page.getByLabel("Add a task to Soon").fill("Pack a bag");
  await openTopic(page, "Soon", "Office");
  await expect(page.getByLabel("Add a task to Office")).toHaveValue("");
  await closeTopic(page, "Office");
  await expect(page.getByLabel("Add a task to Soon")).toHaveValue("Pack a bag");
});

test("an unsaved change can be retried from inside a dialog", async ({ horizon, phone }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await phone();
  const dialog = await details(page, "Alpha");
  await horizon.stop();
  await dialog.getByLabel("Note").fill("By the door");
  await dialog.getByRole("button", { name: "Save", exact: true }).tap();
  const unsaved = page.getByRole("list", { name: "Unsaved changes" });
  await expect(unsaved).toContainText("Edit “Alpha”");
  await horizon.start();
  await unsaved.getByRole("button", { name: "Retry" }).tap();
  await expect(unsaved).toHaveCount(0);
  expect((await horizon.task(id)).task.note).toBe("By the door");
});

test("a save without an answer is shown, then listed as not saved", async ({ phone }) => {
  const page = await phone();
  await page.route("**/api/actions", () => undefined);
  await page.getByLabel("Add a task to Now").fill("Buy milk");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Saving… Add “Buy milk” to Now");
  await expect(page.getByRole("list", { name: "Unsaved changes" })).toContainText("Buy milk", { timeout: 20_000 });
  await expect(page.getByRole("status")).not.toContainText("Saving…");
});

test("an edit outlives a removal or deletion on another device", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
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

test("deleting a yearly date asks first", async ({ horizon, desktop }) => {
  await horizon.act({ type: "save_annual", name: "Kim Birthday", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Delete Kim Birthday" }).click();
  await annual.getByRole("button", { name: "Cancel" }).click();
  await expect(annual).toContainText("Kim Birthday");
  await annual.getByRole("button", { name: "Delete Kim Birthday" }).click();
  await annual.getByRole("button", { name: "Delete yearly date" }).click();
  await expect(annual.getByRole("listitem")).toHaveCount(0);
});

test("Undo from the keyboard returns to the task", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  await menu(page, "Alpha", "Remove");
  // The removal moves focus first. No person reaches Undo before it has.
  await expect(tab(page, "Now")).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeFocused();
});

for (const answer of ["Undo", "Dismiss"]) {
  test(`${answer} over a topic keeps the keyboard in the dialog on top`, async ({ horizon, desktop }) => {
    await horizon.topic("Trip", "soon", "Alpha", "Bravo");
    const page = await desktop();
    await openTopic(page, "Soon", "Trip");
    await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Space");
    await expect(page.getByRole("checkbox", { name: "Reopen Alpha" })).toBeVisible();
    await page.getByRole("button", { name: "Bravo", exact: true }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Task", exact: true });
    await dialog.getByRole("button", { name: answer }).press("Enter");
    await expect(dialog.getByRole("heading", { name: "Task", exact: true })).toBeFocused();
  });
}

test("a message that times out does not take the keyboard's place with it", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  await page.clock.install();
  await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Space");
  const undo = page.getByRole("button", { name: "Undo" });
  await undo.press("Shift");
  await page.clock.fastForward("00:30");
  await expect(undo).toHaveCount(0);
  await expect(tab(page, "Now")).toBeFocused();
});

test("a message that replaces another keeps the keyboard's place", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  await page.getByRole("checkbox", { name: "Complete Alpha" }).press("Space");
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  const undo = page.getByRole("button", { name: "Undo" });
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/backups", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Back up now" }).press("Enter");
  await undo.press("Shift");
  answer();
  await expect(page.getByText("Backup saved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Dismiss" })).toBeFocused();
});

test("a box that was left on purpose does not take the keyboard back", async ({ horizon, desktop }) => {
  const page = await desktop();
  const box = page.getByLabel("Add a task to Now");
  await box.press("a");
  await box.blur();
  await horizon.addNow("Alpha");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeVisible();
  // Focus would return within a frame.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(box).not.toBeFocused();
});

test("opening Horizon while it cannot be reached says so, then recovers", async ({ horizon, phone }) => {
  await horizon.addNow("Alpha");
  const page = await phone();
  await page.route("**/api/board", (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Horizon can’t be reached" })).toBeVisible();
  await page.unroute("**/api/board");
  await page.getByRole("button", { name: "Try again" }).tap();
  await expect(list(page, "Now", "To do")).toHaveText([/Alpha/]);
});

test("leaving with an unsaved change asks first, until it is discarded", async ({ horizon, desktop }) => {
  const page = await desktop();
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  await page.route("**/api/actions", (route) => route.abort());
  const add = async () => {
    await page.getByLabel("Add a task to Now").fill("Buy stamps");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("list", { name: "Unsaved changes" })).toContainText("Buy stamps");
  };
  await add();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("list", { name: "Unsaved changes" })).toHaveCount(0);
  await page.reload();
  expect(asked).toEqual([]);

  await add();
  await page.reload();
  expect(asked).toEqual(["beforeunload"]);
  expect((await horizon.board()).lists[0].open).toHaveLength(0);
});

test("a yearly date changed on another device is shown before saving over it", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "save_annual", name: "Robin Example", month: 5, day: 4 });
  const page = await desktop();
  await tab(page, "Annually").click();
  const annual = card(page, "Annually");
  await annual.getByRole("button", { name: "Edit Robin Example" }).click();
  const form = annual.getByRole("form", { name: "Edit Robin Example" });
  await form.getByLabel("Event name").fill("Robin A. Example");
  await horizon.act({ type: "save_annual", annualId: id, rev: 1, name: "Robin Example", month: 5, day: 6 });
  await form.getByRole("button", { name: "Save" }).click();

  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict.getByText("May 6")).toBeVisible();
  await expect(conflict.getByText("Robin A. Example", { exact: true })).toBeVisible();
  await conflict.getByRole("button", { name: "Apply my change" }).click();
  await expect(list(page, "Annually", "Yearly dates")).toHaveText([/Robin A. Example.*May 4/]);
});

test("an own change beside an open edit is not reported as someone else's", async ({ horizon, desktop }) => {
  const [estimate = "", id = ""] = await horizon.addNow("Get the estimate", "Alpha");
  await horizon.act({ type: "link", taskId: id, prereqId: estimate, rev: await horizon.rev(id) });
  const page = await desktop();
  await openTopic(page, "Soon", "Alpha");
  const dialog = await details(page, "Alpha");
  const text = dialog.getByRole("textbox", { name: "Task" });
  await text.fill("Alpha, reworded");
  await dialog.getByRole("button", { name: "Stop waiting" }).click();
  await expect(dialog.getByRole("button", { name: "Stop waiting" })).toHaveCount(0);
  await expect(dialog.getByText("This task changed since you started editing.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(list(page, "Alpha", "To do")).toHaveText([/Get the estimate/, /Alpha, reworded/]);
});

test("a completion without a recorded date says so", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  await horizon.act({ type: "complete", taskId: id, rev: (await horizon.task(id)).task.rev });
  const page = await desktop();
  await page.route(`**/api/tasks/${id}`, async (route) => {
    const response = await route.fetch();
    const detail = await response.json();
    delete detail.task.completedOn;
    await route.fulfill({ response, json: detail });
  });
  const dialog = await details(page, "Alpha");
  await expect(dialog).toContainText("Completed, with no date recorded, in Now");
});
