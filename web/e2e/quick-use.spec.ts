import type { Page } from "@playwright/test";
import { card, details, expect, list, menu, openTopic, waiting, reminders, tab, test, typeDate } from "./horizon.ts";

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
    await page.getByRole("checkbox", { name: "Done: Sam Birthday is today" }).tap();
    const unsaved = page.getByRole("list", { name: "Unsaved changes" });
    await expect(unsaved).toBeVisible();
    horizon.setClock("2027-01-03T09:00:00Z");
    await horizon.start();
    await unsaved.getByRole("button", { name: "Retry" }).tap();
    await expect(unsaved).toHaveCount(0);
    horizon.setClock("2027-12-31T09:00:00Z");
    await page.reload();
    await expect(reminders(page, "Yearly dates")).toContainText("Sam Birthday");
  });
});

test("a refused follow-up keeps its form", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await menu(page, "Alpha", "Add a follow-up task…");
  await page.getByLabel("Follow-up task").fill("Bravo");
  await horizon.act({ type: "remove", taskId: id, rev: (await horizon.task(id)).task.rev });
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await expect(page.getByRole("status")).toContainText("Add “Bravo” after “Alpha”");
  await expect(page.getByLabel("Follow-up task")).toHaveValue("Bravo");
});

test("quick changes to one task are not mistaken for another device's", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  await slow(page, "**/api/board");
  await menu(page, "Alpha", "Highlight");
  await menu(page, "Alpha", "Soon");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tab(page, "Soon").click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Alpha \(high priority\)/]);
  expect((await horizon.task(id)).task).toMatchObject({ circled: true, home: { kind: "soon" } });
});

test("two outdated changes each get their question", async ({ horizon, desktop }) => {
  const ids = await horizon.addNow("Alpha", "Bravo");
  const page = await desktop();
  for (const id of ids) {
    await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, note: "By the door" });
  }
  await slow(page, "**/api/actions");
  await menu(page, "Alpha", "Highlight");
  await menu(page, "Bravo", "Highlight");
  const question = page.getByRole("dialog", { name: "Changed on another device" });
  for (const name of ["Alpha", "Bravo"]) {
    await expect(question.getByText(`Highlight “${name}”`)).toBeVisible();
    await question.getByRole("button", { name: "Apply my change" }).click();
  }
  await expect(card(page, "Next").getByText("(high priority)")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).toBeEnabled();
});

test("a typed date to ask again is saved once, when it is complete", async ({ horizon, desktop }) => {
  const [alpha = ""] = await horizon.addNow("Alpha");
  const bravo = await horizon.act({ type: "create", text: "Bravo", prereqId: alpha, delay: { kind: "days", n: 5 } });
  await horizon.act({ type: "complete", taskId: alpha, rev: await horizon.rev(alpha) });
  const page = await desktop();
  await tab(page, "Soon").click();
  const dialog = await details(page, "Bravo");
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

  await page.getByRole("button", { name: "Actions for Bravo" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Remove", exact: true }).focus();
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
  await menu(page, "Charlie", "Highlight");
  // Every save before it is slowed too.
  await expect(page.locator(".task.highlighted")).toHaveText(/Charlie/, { timeout: 15_000 });
  await tab(page, "Next").tap();
  await expect(list(page, "Next", "Completed")).toHaveCount(2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
