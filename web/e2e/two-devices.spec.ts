import { act, card, close, expect, history, list, panel, setLevel, tab, test, waiting } from "./horizon.ts";

// These run the real program on the real clock.
test.use({ at: "" });

test("capture on the phone, plan on the desktop, check off on the phone", async ({ horizon, phone, desktop }) => {
  const onPhone = await phone();
  await onPhone.getByLabel("Add a task to Next").fill("Measure the office");
  await onPhone.keyboard.press("Enter");
  await expect(list(onPhone, "Next", "To do")).toHaveText([/Measure the office/]);
  await setLevel(onPhone, "Measure the office", "Priority");
  await expect(card(onPhone, "Next").getByText("(Priority)")).toBeAttached();

  const onDesktop = await desktop();
  await expect(list(onDesktop, "Next", "To do")).toHaveText([/Measure the office \(Priority\)/]);
  await act(onDesktop, "Measure the office", "Add a follow up task");
  await onDesktop.getByLabel("Follow-up task").fill("Order a desk");
  await expect(onDesktop.getByText("“Order a desk” waits for “Measure the office”")).toBeVisible();
  await onDesktop.getByRole("button", { name: "Add follow-up" }).click();
  await close(onDesktop.getByRole("dialog"));
  await expect(await waiting(onDesktop, "Soon")).toHaveText([/Order a desk/]);

  await onPhone.reload();
  await expect(list(onPhone, "Next", "To do")).toHaveCount(1);
  await onPhone.getByRole("checkbox", { name: "Complete Measure the office" }).tap();
  await expect(list(onPhone, "Next", "Completed")).toHaveText([/Measure the office/]);
  await tab(onPhone, "Soon").tap();
  await expect(list(onPhone, "Soon", "To do")).toHaveText([/Order a desk\s*Ready/]);

  await onDesktop.reload();
  await onDesktop.getByRole("checkbox", { name: "Reopen Measure the office" }).click();
  await expect(await waiting(onDesktop, "Soon")).toHaveText([/Order a desk/]);
  await expect(onDesktop.getByRole("checkbox", { name: "Complete Order a desk" }).and(onDesktop.locator(":enabled"))).toHaveCount(0);

  await tab(onDesktop, "Next").click();
  const dialog = await panel(onDesktop, "Measure the office");
  const past = await history(dialog);
  await expect(past.getByText(/^Completed/)).toHaveCount(1);
  await expect(past.getByText(/^Undid the completion/)).toHaveCount(1);

  const tasks = await horizon.get<unknown[]>("/api/tasks");
  expect(tasks).toHaveLength(2);
});

test("Undo right after completing or removing brings the task back", async ({ horizon, phone }) => {
  await horizon.addNow("Water the plants");
  const page = await phone();
  await page.getByRole("checkbox", { name: "Complete Water the plants" }).tap();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Water the plants/]);

  await act(page, "Water the plants", "Delete Task");
  await expect(list(page, "Next", "To do")).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Water the plants/]);
});

test("a stale edit keeps the draft and shows the latest version first", async ({ horizon, phone, desktop }) => {
  const [id = ""] = await horizon.addNow("Call the plumber");
  const [onPhone, onDesktop] = [await phone(), await desktop()];
  const draft = await panel(onPhone, "Call the plumber");
  await draft.getByRole("textbox", { name: "Task" }).fill("Call the plumber about the sink");

  const other = await panel(onDesktop, "Call the plumber");
  await other.getByRole("textbox", { name: "Task" }).fill("Call the electrician");
  await other.getByRole("button", { name: "Save" }).click();
  await expect(list(onDesktop, "Next", "To do")).toHaveText([/Call the electrician/]);

  await draft.getByRole("button", { name: "Save" }).click();
  const conflict = onPhone.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict.getByText("Call the electrician")).toBeVisible();
  await expect(conflict.getByText("Call the plumber about the sink")).toBeVisible();
  expect((await horizon.task(id)).task.text).toBe("Call the electrician");

  // Closing the question returns to the draft; nothing is lost or saved.
  await conflict.getByRole("button", { name: "Close" }).click();
  await expect(draft.getByRole("textbox", { name: "Task" })).toHaveValue("Call the plumber about the sink");
  await draft.getByRole("button", { name: "Save" }).click();
  await conflict.getByRole("button", { name: "Apply my change" }).click();
  await expect(list(onPhone, "Next", "To do")).toHaveText([/Call the plumber about the sink/]);
});

test("a stale reorder is refused until the owner has seen the new order", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  // The other device adds a task that this page has not loaded yet.
  await horizon.addNow("Delta");
  await page.getByRole("button", { name: "Charlie", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict.getByRole("listitem")).toHaveText(["Alpha", "Bravo", "Charlie", "Delta"]);
  await conflict.getByRole("button", { name: "Apply my change" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha/, /Charlie/, /Bravo/, /Delta/]);
});

test("a stale move of a yearly date is refused the same way", async ({ horizon, desktop }) => {
  const { planningDate } = await horizon.board();
  const day = new Date(Date.parse(planningDate) + 3 * 86_400_000);
  await horizon.act({ type: "save_annual", name: "Robin Birthday", month: day.getUTCMonth() + 1, day: day.getUTCDate(), notice: 10 });
  await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  await horizon.addNow("Charlie");
  await card(page, "Next").getByRole("button", { name: "Robin Birthday" }).press("Alt+ArrowUp");
  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict.getByRole("listitem")).toHaveText(["Alpha", "Bravo", "Charlie", "Robin Birthday"]);
  await conflict.getByRole("button", { name: "Apply my change" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha/, /Robin Birthday/, /Bravo/, /Charlie/]);
});

test("a change made while the Mac is asleep waits for a manual retry", async ({ horizon, phone }) => {
  const page = await phone();
  await horizon.stop();
  await page.getByLabel("Add a task to Next").fill("Buy stamps");
  await page.keyboard.press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Horizon can’t be reached");
  await expect(alert.getByRole("list", { name: "Unsaved changes" })).toContainText("Add “Buy stamps” to Next");

  await horizon.start();
  await alert.getByRole("button", { name: "Reconnect" }).tap();
  await expect(alert.getByText("can’t be reached")).toHaveCount(0);
  // Reconnecting alone replays nothing.
  expect((await horizon.board()).lists[0].open).toHaveLength(0);
  await alert.getByRole("button", { name: "Retry" }).tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Buy stamps/]);
  await expect(alert).toHaveCount(0);
});

test("retrying a change whose answer was lost does not repeat it", async ({ horizon, phone }) => {
  const page = await phone();
  let lose = true;
  await page.route("**/api/actions", async (route) => {
    if (!lose) return route.continue();
    lose = false;
    await route.fetch();
    await route.abort();
  });
  await page.getByLabel("Add a task to Next").fill("Renew the passport");
  await page.keyboard.press("Enter");
  await page.getByRole("alert").getByRole("button", { name: "Retry" }).tap();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(list(page, "Next", "To do")).toHaveCount(1);
  const [task] = (await horizon.board()).lists[0].open;
  expect((await horizon.task(task?.id ?? "")).history).toHaveLength(1);
});
