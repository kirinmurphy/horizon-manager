import { card, details, expect, list, menu, reminder, tab, test } from "./horizon.ts";

// 1 March 2027 is a Monday.
test.use({ at: "2027-03-01T09:00:00Z" });

const TOUR = "Research a laptop";

test("the third carryover asks once, then waits quietly", async ({ horizon, desktop }) => {
  await horizon.addToday(TOUR);
  const page = await desktop();
  const prompt = page.getByRole("region", { name: "Is this still a priority?" });
  for (const day of ["02", "03"]) {
    horizon.setClock(`2027-03-${day}T09:00:00Z`);
    await page.reload();
    await expect(list(page, "Today", "To do")).toHaveText([new RegExp(TOUR)]);
    await expect(prompt).toHaveCount(0);
  }
  horizon.setClock("2027-03-04T09:00:00Z");
  // The prompt counts as seen only once the service has been told.
  const seen = page.waitForResponse("**/api/actions");
  await page.reload();
  await expect(prompt).toContainText(TOUR);
  await seen;

  horizon.setClock("2027-03-05T09:00:00Z");
  await page.reload();
  await expect(page.getByText("Reviews you skipped (1)")).toBeVisible();
  await expect(prompt).toHaveCount(0);
  await page.getByText("Reviews you skipped (1)").click();
  await page.getByRole("button", { name: "Defer to This Week" }).click();
  await expect(page.getByText("Reviews you skipped")).toHaveCount(0);
  await tab(page, "Week").click();
  await expect(list(page, "This Week", "To do")).toHaveText([new RegExp(TOUR)]);
});

test("a prompt is used up only once it is seen, and can come back", async ({ horizon, phone }) => {
  const [id = ""] = await horizon.addToday(TOUR);
  const page = await phone();
  const goTo = async (day: string) => {
    horizon.setClock(`2027-03-${day}T09:00:00Z`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(tab(page, "Today")).toHaveAttribute("data-card-key", `day:2027-03-${day}`);
  };
  const seen = async () => (await horizon.task(id)).history.filter((event) => event.action === "review_seen").length;
  const prompt = page.getByRole("region", { name: "Is this still a priority?" });
  await tab(page, "Week").tap();
  await goTo("04");
  await goTo("05");
  expect(await seen()).toBe(0);
  await tab(page, "Today").tap();
  await expect(prompt).toBeVisible();
  await expect.poll(seen).toBe(1);
  await prompt.getByText(TOUR).tap();
  await prompt.getByRole("button", { name: "Keep today" }).tap();
  await expect(prompt).toHaveCount(0);

  await goTo("08");
  await expect(prompt).toBeVisible();
  await expect.poll(seen).toBe(2);
  await goTo("09");
  await expect(page.getByText("Reviews you skipped (1)")).toBeVisible();
});

test("answering a prompt from the keyboard goes on to the next", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
  horizon.setClock("2027-03-04T09:00:00Z");
  const page = await desktop();
  const prompt = page.getByRole("region", { name: "Is this still a priority?" });
  const keep = prompt.getByRole("button", { name: "Keep today" });
  await expect(prompt).toContainText("Alpha");
  await expect(keep).toHaveCount(0);
  await reminder(page, "Alpha").focus();
  await page.keyboard.press("Enter");
  await expect(keep).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(keep).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(prompt.getByRole("listitem")).toHaveCount(1);
  await expect(reminder(page, "Bravo")).toBeFocused();
});

test("Tomorrow becomes Today by itself", async ({ horizon, phone }) => {
  await horizon.act({ type: "create", text: "Take the bus", card: { kind: "day", period: "2027-03-02" } });
  const page = await phone();
  await expect(list(page, "Today", "To do")).toHaveCount(0);
  horizon.setClock("2027-03-02T00:00:01Z");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(list(page, "Today", "To do")).toHaveText([/Take the bus/]);
  await expect(card(page, "Today").getByRole("list", { name: "Moved from here" })).toHaveCount(0);
});

test("a column left on a later card returns to Today overnight", async ({ horizon, phone }) => {
  await horizon.act({ type: "create", text: "Old work", card: { kind: "day", period: "2027-03-02" } });
  await horizon.act({ type: "save_birthday", name: "Sam Example", month: 3, day: 2 });
  const page = await phone();
  await page.getByRole("button", { name: "Later than Today" }).tap();
  await expect(page.getByRole("button", { name: "Back to Today" })).toBeVisible();
  for (const day of ["02", "03"]) {
    horizon.setClock(`2027-03-${day}T00:00:01Z`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(list(page, "Today", "To do")).toHaveText([/Old work/]);
    await expect(page.getByRole("button", { name: "Back to Today" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Birthdays" })).toHaveCount(day === "02" ? 1 : 0);
  }
});

test("a completed task from a past day reopens on Today", async ({ horizon, phone }) => {
  await horizon.addToday("Send the parcel");
  const page = await phone();
  await page.getByRole("checkbox", { name: "Complete Send the parcel" }).tap();
  await expect(list(page, "Today", "Completed")).toHaveCount(1);
  horizon.setClock("2027-03-03T09:00:00Z");
  await page.reload();
  await expect(list(page, "Today", "Completed")).toHaveCount(0);

  await page.getByRole("button", { name: "Earlier than Today" }).tap();
  await page.getByRole("button", { name: "Earlier than Yesterday" }).tap();
  await expect(list(page, "Mon, Mar 1", "Completed")).toHaveText([/Send the parcel/]);
  await expect(page.getByLabel(/^Add a task/).filter({ visible: true })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Reopen Send the parcel" }).tap();
  await page.getByRole("button", { name: "Back to Today" }).tap();
  await expect(list(page, "Today", "To do")).toHaveText([/Send the parcel/]);
});

test("work released after its day asks for a new one", async ({ horizon, desktop }) => {
  const [visit = ""] = await horizon.addToday("Visit the site");
  await horizon.act({
    type: "create",
    text: "Compare quotes",
    card: { kind: "day", period: "2027-03-01" },
    prereqId: visit,
    deadline: "2027-03-02",
  });
  horizon.setClock("2027-03-03T09:00:00Z");
  const page = await desktop();
  await page.getByRole("checkbox", { name: "Complete Visit the site" }).click();
  const available = page.getByRole("region", { name: "Newly available" });
  await expect(available).toContainText("Compare quotes");
  await available.getByText("Compare quotes").click();
  await expect(available).toContainText("Was planned for Mon, Mar 1");
  await expect(available).toContainText("Overdue since yesterday");
  await available.getByRole("button", { name: "Tomorrow" }).click();
  await page.getByRole("button", { name: "Move anyway" }).click();
  await expect(available).toHaveCount(0);
  await tab(page, "Tomorrow").click();
  await expect(list(page, "Tomorrow", "To do")).toHaveText([/Compare quotes/]);
});

test("the owner can review a whole month at any time", async ({ horizon, desktop }) => {
  for (const text of ["Paint the fence", "Clean the gutters"]) {
    await horizon.act({ type: "create", text, card: { kind: "month", period: "2027-03-01" } });
  }
  const page = await desktop();
  await tab(page, "Month").click();
  await page.getByRole("button", { name: "Review this month" }).click();
  const review = page.getByRole("dialog", { name: "Review this month" });
  await review.getByRole("button", { name: "Keep this month" }).first().click();
  await expect(review.getByText("Paint the fence")).toHaveCount(0);
  await review.getByRole("button", { name: "Defer to Someday" }).click();
  await expect(review).toContainText("That is everything on this card.");
  await review.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "This Month", "To do")).toHaveText([/Paint the fence/]);
  await tab(page, "Someday").click();
  await expect(list(page, "Someday", "To do")).toHaveText([/Clean the gutters/]);
});

test("a birthday shows two days before and on the day only", async ({ horizon, phone }) => {
  const page = await phone();
  await page.getByRole("button", { name: "People" }).tap();
  const people = page.getByRole("dialog", { name: "People" }).getByRole("region", { name: "Birthdays" });
  await people.getByLabel("Name").fill("Robin Example");
  await people.getByLabel("Month").selectOption("3");
  await people.getByLabel("Day").fill("3");
  await people.getByRole("button", { name: "Add birthday" }).tap();
  await expect(people.getByRole("listitem")).toContainText(["Robin Example, March 3"]);

  const reminder = card(page, "Today").getByRole("region", { name: "Birthdays" });
  await page.reload();
  await expect(reminder).toContainText("Robin Example’s birthday is Wed, Mar 3");
  horizon.setClock("2027-03-02T09:00:00Z");
  await page.reload();
  await expect(card(page, "Today")).toBeVisible();
  await expect(reminder).toHaveCount(0);
  horizon.setClock("2027-03-03T09:00:00Z");
  await page.reload();
  await expect(reminder).toContainText("Robin Example’s birthday is today");
  await reminder.getByRole("checkbox", { name: "Contacted: Robin Example" }).tap();
  await expect(reminder).toHaveCount(0);
});

test("a check-in reminds without ending the wait", async ({ horizon, desktop }) => {
  await horizon.addToday("Compare quotes");
  const page = await desktop();
  await menu(page, "Compare quotes", "Wait for something else…");
  await page.getByLabel("Waiting for").fill("the estimate");
  await page.getByLabel("Remind me to check in").check();
  await expect(page.getByLabel("Check in on")).toHaveValue("2027-03-05");
  await page.getByRole("button", { name: "Start waiting" }).click();
  await expect(page.getByText("1 waiting on something else")).toBeVisible();

  horizon.setClock("2027-03-05T09:00:00Z");
  await page.reload();
  const checkin = page.getByRole("region", { name: "Check in" });
  await expect(checkin).toContainText("Any news on the estimate?");
  await checkin.getByText("Any news on the estimate?").click();
  await checkin.getByRole("button", { name: "Ask again Fri, Mar 12" }).click();
  await expect(checkin).toHaveCount(0);
  await expect(page.getByText("Still waiting from earlier cards (1)")).toBeVisible();
});

test("restoring an older backup brings back an erased task", async ({ horizon, desktop }) => {
  await horizon.addToday("Old secret plan");
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByRole("status").getByText("Backup saved")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  const dialog = await details(page, "Old secret plan");
  await dialog.getByRole("button", { name: "Delete permanently…" }).click();
  await expect(dialog.getByText(/Backups that still contain it are kept until Mar 31, 2027/)).toBeVisible();
  await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await expect(list(page, "Today", "To do")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  const backups = page.getByRole("region", { name: "Backups" });
  await backups.getByRole("listitem").filter({ hasText: "Made by you" }).getByRole("button", { name: /^Restore the backup/ }).click();
  await expect(backups).toContainText("tasks you deleted permanently since then come back");
  await backups.getByRole("button", { name: "Restore this backup" }).click();
  await expect(page.getByRole("status").getByText("Backup restored")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Old secret plan/]);
});

test("Today keeps each reminder to one line until it is opened", async ({ horizon, phone }) => {
  const today = { kind: "day", period: "2027-03-01" } as const;
  await horizon.act({ type: "create", text: "Research a laptop", card: today });
  await horizon.act({ type: "create", text: "File the form", card: { kind: "someday" }, deadline: "2027-03-04", confirm: true });
  await horizon.act({ type: "save_contact", name: "Kim Example", flagged: true });
  horizon.setClock("2027-03-04T09:00:00Z");
  const page = await phone();
  const now = card(page, "Today");
  const review = now.getByRole("region", { name: "Is this still a priority?" });
  const deadlines = now.getByRole("region", { name: "Deadlines" });
  await expect(reminder(page, "Research a laptop")).toContainText("Keep?");
  await expect(reminder(page, "File the form")).toContainText("Due today");
  await expect(review.getByRole("button")).toHaveCount(0);
  await expect(deadlines.getByRole("button")).toHaveCount(0);

  // A person has only one answer, so it needs no opening.
  const people = now.getByRole("region", { name: "Get in touch" });
  await expect(people).toContainText("Get in touch with Kim Example");
  await people.getByRole("checkbox", { name: "Contacted: Get in touch with Kim Example" }).tap();
  await expect(people).toHaveCount(0);

  await reminder(page, "File the form").tap();
  await deadlines.getByRole("button", { name: "Change deadline" }).tap();
  const task = page.getByRole("dialog", { name: "Task" });
  await task.getByLabel("Deadline").fill("");
  await task.getByRole("button", { name: "Save" }).tap();
  await expect(deadlines).toHaveCount(0);
});

test("a review can choose another card, or remove with Undo", async ({ horizon, desktop }) => {
  await horizon.addToday("Alpha", "Bravo");
  horizon.setClock("2027-03-04T09:00:00Z");
  const page = await desktop();
  const prompt = page.getByRole("region", { name: "Is this still a priority?" });
  await reminder(page, "Alpha").click();
  await prompt.getByRole("button", { name: "Choose another card" }).click();
  await prompt.getByRole("button", { name: "Next Week" }).click();
  await expect(prompt.getByRole("listitem")).toHaveCount(1);
  await tab(page, "Someday").click();
  await expect(page.getByRole("region", { name: "Planned for later" })).toContainText("Next Week (1)");
  await tab(page, "Today").click();

  await reminder(page, "Bravo").click();
  await prompt.getByRole("button", { name: "Remove" }).click();
  await expect(list(page, "Today", "To do")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Bravo/]);
});

test("a deadline set in the details brings the task to Today", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Renew the lease", card: { kind: "month", period: "2027-03-01" } });
  const page = await desktop();
  await tab(page, "Month").click();
  const dialog = await details(page, "Renew the lease");
  await dialog.getByLabel("Deadline").fill("2027-03-03");
  await dialog.getByLabel("Time").fill("14:30");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card(page, "This Month").getByRole("list", { name: "Moved from here" })).toContainText("Brought to Today");
  await tab(page, "Today").click();
  await expect(list(page, "Today", "To do")).toContainText(["Due Wednesday"]);
});
