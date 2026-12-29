import type { Page } from "@playwright/test";
import type { People } from "../src/api.ts";
import { card, details, expect, list, menu, openWaiting, tab, test } from "./horizon.ts";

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

test("a birthday draft is not saved over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const id = await horizon.act({ type: "save_birthday", name: "Robin Example", month: 5, day: 4 });
  await horizon.act({ type: "save_birthday", name: "Sam Example", month: 6, day: 1 });
  const page = await desktop();
  await page.getByRole("button", { name: "People" }).click();
  const birthdays = page.getByRole("region", { name: "Birthdays" });
  await birthdays.getByRole("button", { name: "Edit Robin Example’s birthday" }).click();
  const form = birthdays.getByRole("listitem").filter({ has: page.getByLabel("Name") });
  await form.getByLabel("Name").fill("Robin A. Example");

  const { birthdays: saved } = await horizon.get<People>("/api/people");
  for (const person of saved) {
    const change = person.id === id ? { name: person.name, day: 6 } : { name: "Sam B. Example", day: 1 };
    await horizon.act({ type: "save_birthday", personId: person.id, rev: person.rev, month: person.month, ...change });
  }
  await refresh(page);
  await expect(birthdays).toContainText("Sam B. Example");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(conflictOn(page).getByText("Robin Example, May 6")).toBeVisible();
});

test("a wait is not changed over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const [first = "", second = ""] = await horizon.addToday("Alpha", "Bravo");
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
  const [id = ""] = await horizon.addToday("Alpha");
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
  const { contacts } = await horizon.get<People>("/api/people");
  await horizon.act({ type: "save_contact", personId: id, rev: contacts[0]?.rev, name: "Kim B. Example" });
  await page.getByRole("checkbox", { name: "Contacted: Get in touch with Kim Example" }).click();
  await page.getByRole("button", { name: "Apply my change" }).click();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("checkbox", { name: "Contacted: Get in touch with Kim B. Example" })).not.toBeChecked();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a late save leaves the next dialog and its text open", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
  const page = await desktop();
  const release = await holdNextChange(page);
  await menu(page, "Alpha", "Add a follow-up task…");
  await page.getByLabel("Follow-up task").fill("Charlie");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  const dialog = await details(page, "Bravo");
  await dialog.getByRole("textbox", { name: "Task" }).fill("Bravo, reworded");
  release();
  await expect(card(page, "Today").getByRole("button", { name: "waiting for Alpha", includeHidden: true })).toHaveCount(1);
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Bravo, reworded");
});

test("a setting typed while another is being saved stays", async ({ desktop }) => {
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  const release = await holdNextChange(page);
  const lead = page.getByLabel("Days before a birthday to remind me");
  await lead.fill("5");
  await page.getByRole("button", { name: "Save settings" }).click();
  await lead.fill("9");
  release();
  await expect(page.getByRole("status")).toContainText("Settings saved");
  await expect(lead).toHaveValue("9");
});

test("a review answer saved by a retry counts as answered", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Paint the fence", card: { kind: "month", period: "2027-03-01" } });
  const page = await desktop();
  await tab(page, "Month").click();
  await page.getByRole("button", { name: "Review this month" }).click();
  await page.route("**/api/actions", (route) => route.abort(), { times: 1 });
  const review = page.getByRole("dialog", { name: "Review this month" });
  await review.getByRole("button", { name: "Keep this month" }).click();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(review).toContainText("That is everything on this card.");
});

test("a prompt behind a dialog is not used up", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  for (const day of ["04", "05", "06"]) {
    horizon.setClock(`2027-03-${day}T09:00:00Z`);
    await refresh(page);
  }
  await expect(page.getByText("Keep?")).toHaveCount(1);
  const seen = async () => (await horizon.task(id)).history.filter((event) => event.action === "review_seen").length;
  expect(await seen()).toBe(0);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect.poll(seen).toBe(1);
});

test("a conflict shows a deadline whose time alone was changed", async ({ horizon, desktop }) => {
  const { cards } = await horizon.board();
  const id = await horizon.act({ type: "create", text: "Alpha", card: cards[0].card, deadline: "2027-03-20", deadlineTime: "09:00" });
  const page = await desktop();
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Time").fill("17:00");
  await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, project: "Office" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(conflictOn(page).getByText("17:00")).toBeVisible();
});

test("Escape during a drag does not open the task", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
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

test("the months of a birthday can be told apart in every language", async ({ horizon, browser }) => {
  const context = await browser.newContext({ locale: "ja-JP" });
  const page = await context.newPage();
  await page.goto(horizon.url);
  await page.getByRole("button", { name: "People" }).click();
  const months = await page.getByRole("combobox", { name: "Month" }).getByRole("option").allTextContents();
  expect(new Set(months).size).toBe(12);
  await context.close();
});

test("a check-in date is not saved over a newer version the page has loaded", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Alpha");
  await horizon.act({ type: "add_condition", taskId: id, rev: (await horizon.task(id)).task.rev, text: "the estimate" });
  const page = await desktop();
  await openWaiting(page, "Today");
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Check in on").fill("2027-03-12");
  await horizon.act({ type: "edit", taskId: id, rev: (await horizon.task(id)).task.rev, text: "Alpha from the phone" });
  await refresh(page);
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Alpha from the phone");
  await dialog.getByRole("button", { name: "Save date" }).click();
  await expect(conflictOn(page)).toBeVisible();
  await expect(list(page, "Today", "Waiting")).toHaveCount(1);
});
