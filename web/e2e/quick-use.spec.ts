import type { Page } from "@playwright/test";
import { card, details, expect, list, menu, openWaiting, queue, tab, test, typeDate } from "./horizon.ts";

async function slow(page: Page, path: string) {
  await page.route(path, async (route) => {
    await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });
}

test.describe("across midnight", () => {
  test.use({ at: "2027-03-01T23:50:00Z" });

  test("a refused retry keeps what was typed", async ({ horizon, phone }) => {
    const page = await phone();
    await horizon.stop();
    await page.getByLabel("Add a task to Today").fill("Buy stamps");
    await page.keyboard.press("Enter");
    const unsaved = page.getByRole("list", { name: "Unsaved changes" });
    await expect(unsaved).toContainText("Buy stamps");

    horizon.setClock("2027-03-02T00:10:00Z");
    await horizon.start();
    await unsaved.getByRole("button", { name: "Retry" }).tap();
    await expect(unsaved).toContainText("Add “Buy stamps” to Today: That card is in the past.");
    await unsaved.getByRole("button", { name: "Add to Today" }).tap();
    await expect(unsaved).toHaveCount(0);
    await expect(list(page, "Today", "To do")).toHaveText([/Buy stamps/]);
  });
});

test.describe("a birthday answered late", () => {
  test.use({ at: "2027-01-02T20:00:00Z" });

  test("still reminds next year", async ({ horizon, phone }) => {
    await horizon.act({ type: "save_birthday", name: "Sam Example", month: 1, day: 2 });
    const page = await phone();
    await horizon.stop();
    await page.getByRole("checkbox", { name: "Contacted: Sam Example" }).tap();
    const unsaved = page.getByRole("list", { name: "Unsaved changes" });
    await expect(unsaved).toBeVisible();
    horizon.setClock("2027-01-03T09:00:00Z");
    await horizon.start();
    await unsaved.getByRole("button", { name: "Retry" }).tap();
    await expect(unsaved).toHaveCount(0);
    horizon.setClock("2027-12-31T09:00:00Z");
    await page.reload();
    await expect(page.getByRole("region", { name: "Birthdays" })).toContainText("Sam Example");
  });
});

test("a refused follow-up keeps its form", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  const page = await desktop();
  await menu(page, "Alpha", "Add a follow-up task…");
  await page.getByLabel("Follow-up task").fill("Bravo");
  await horizon.act({ type: "remove", taskId: id, rev: (await horizon.task(id)).task.rev });
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await expect(page.getByRole("status")).toContainText("Add “Bravo” after “Alpha”");
  await expect(page.getByLabel("Follow-up task")).toHaveValue("Bravo");
});

test("quick changes to one task are not mistaken for another device's", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  const page = await desktop();
  await slow(page, "**/api/board");
  await menu(page, "Alpha", "Highlight");
  await menu(page, "Alpha", "Tomorrow");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tab(page, "Tomorrow").click();
  await expect(list(page, "Tomorrow", "To do")).toHaveText([/Alpha \(high priority\)/]);
  expect((await horizon.task(id)).task).toMatchObject({ circled: true, card: { period: "2027-03-04" } });
});

test("two outdated changes each get their question", async ({ horizon, desktop }) => {
  const ids = await horizon.addToday("Alpha", "Bravo");
  const page = await desktop();
  for (const id of ids) {
    await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, project: "Errands" });
  }
  await slow(page, "**/api/actions");
  await menu(page, "Alpha", "Highlight");
  await menu(page, "Bravo", "Highlight");
  const question = page.getByRole("dialog", { name: "Changed on another device" });
  for (const name of ["Alpha", "Bravo"]) {
    await expect(question.getByText(`Highlight “${name}”`)).toBeVisible();
    await question.getByRole("button", { name: "Apply my change" }).click();
  }
  await expect(card(page, "Today").getByText("(high priority)")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeEnabled();
});

test("a typed check-in date is saved once, when it is complete", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  await horizon.act({
    type: "add_condition",
    taskId: id,
    rev: (await horizon.task(id)).task.rev,
    text: "the estimate",
    checkin: "2099-03-05",
  });
  const page = await desktop();
  await openWaiting(page, "Today");
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Check in on").focus();
  await typeDate(page, "12", "24", "2098");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Changed a check-in")).toHaveCount(1);
  expect((await horizon.task(id)).task.blockers?.[0]?.checkin).toBe("2098-12-24");
});

test("a typed date opens the week that holds it", async ({ desktop }) => {
  const page = await desktop();
  await tab(page, "Week").click();
  const input = page.getByLabel("Go to date from Week");
  await input.focus();
  await typeDate(page, "12", "24", "2098");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("2098-12-22");
  await expect(card(page, "Week of Dec 22")).toBeVisible();
});

test("the keyboard keeps its place", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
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

  await page.getByRole("button", { name: "Actions for Bravo" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Remove", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(card(page, "Today").getByRole("heading", { name: "Today" })).toBeFocused();
});

test("saving one setting keeps another device's change to a different one", async ({ horizon, desktop }) => {
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Days before a birthday to remind me").fill("5");
  await horizon.act({ type: "settings", settings: { weekDays: 10 } });
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved");
  expect((await horizon.board()).settings).toMatchObject({ weekDays: 10, birthdayLead: 5 });
});

test("tasks ticked off in quick succession are all completed", async ({ horizon, phone }) => {
  const [alpha = ""] = await horizon.addToday("Alpha", "Bravo");
  await horizon.act({ type: "create", text: "Charlie", card: (await horizon.board()).cards[0].card, prereqId: alpha });
  const page = await phone();
  await slow(page, "**/api/actions");
  await slow(page, "**/api/board");
  await page.getByRole("checkbox", { name: "Complete Alpha" }).tap();
  await page.getByRole("checkbox", { name: "Complete Bravo" }).tap();
  // Completing Alpha changes Charlie too, which is still this page's own doing.
  await queue(page, "Today", "Alpha");
  await menu(page, "Charlie", "Highlight");
  await expect(list(page, "Today", "Completed")).toHaveCount(2);
  await expect(page.locator(".task.highlighted")).toHaveText(/Charlie/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
