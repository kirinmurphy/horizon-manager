import { card, details, drag, expect, list, menu, openTopic, queue, tab, test } from "./horizon.ts";

test("a topic is made on the phone, filled, and shown in its list", async ({ phone }) => {
  const page = await phone();
  await tab(page, "Soon").tap();
  await card(page, "Soon").getByRole("button", { name: "New topic" }).tap();
  const dialog = page.getByRole("dialog", { name: "New topic in Soon" });
  await dialog.getByLabel("Name").fill("Home office");
  await dialog.getByRole("button", { name: "Create topic" }).tap();
  await expect(card(page, "Home office")).toBeVisible();
  for (const text of ["Measure the room", "Choose a lamp"]) {
    await page.getByLabel("Add a task to Home office").fill(text);
    await page.keyboard.press("Enter");
  }
  await expect(list(page, "Home office", "To do")).toHaveText([/Measure the room/, /Choose a lamp/]);
  await page.getByRole("button", { name: "‹ Soon" }).tap();
  await expect(list(page, "Soon", "Topics")).toHaveText([/Home office\s*2 to do · 2 can start/]);
  await expect(tab(page, "Soon 2 to do")).toBeVisible();
});

test("a topic's row says how much can start, and its next date", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "eventually", "Book the train", "Pack the bags");
  const [book = ""] = tasks;
  await horizon.act({ type: "create", text: "Print the tickets", home, prereqId: book, deadline: "2027-03-20" });
  const page = await desktop();
  await tab(page, "Eventually").click();
  // The date passes back to what has to come first.
  await expect(list(page, "Eventually", "Topics")).toHaveText([/3 to do · 2 can start · next date Mar 17/]);
  await openTopic(page, "Eventually", "Trip");
  // The tasks behind another are shown without asking.
  await expect(card(page, "Trip").getByRole("list", { name: "Waiting for Book the train" }).getByRole("listitem")).toHaveText([/Print the tickets/]);
});

test("a topic's task is put in Now, completed in either place, and undone", async ({ horizon, phone }) => {
  await horizon.topic("Home office", "soon", "Measure the room", "Choose a lamp");
  const page = await phone();
  await openTopic(page, "Soon", "Home office");
  await menu(page, "Measure the room", "Put in Now");
  const rows = list(page, "Home office", "To do");
  await expect(rows).toHaveText([/Measure the room\s*In Now/, /Choose a lamp/]);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).tap();
  await expect(rows.first()).not.toContainText("In Now");
  await menu(page, "Measure the room", "Put in Now");
  await expect(rows.first()).toContainText("In Now");

  await tab(page, "Now").tap();
  await expect(list(page, "Now", "To do")).toHaveText([/Measure the room\s*Home office/]);
  await page.getByRole("checkbox", { name: "Complete Measure the room" }).filter({ visible: true }).tap();
  await expect(list(page, "Now", "Completed")).toHaveText([/Measure the room/]);
  await tab(page, "Soon").tap();
  await expect(list(page, "Home office", "Completed")).toHaveText([/Measure the room/]);
  await page.getByRole("checkbox", { name: "Reopen Measure the room" }).filter({ visible: true }).tap();
  await tab(page, "Now").tap();
  await expect(list(page, "Now", "To do")).toHaveText([/Measure the room/]);

  await menu(page, "Measure the room", "Take out of Now");
  await expect(list(page, "Now", "To do")).toHaveCount(0);
  await tab(page, "Soon").tap();
  await expect(rows).toHaveCount(2);
});

test("a task in Now can go to a topic and stay in Now, or leave it", async ({ horizon, desktop }) => {
  const { id } = await horizon.topic("Errands", "soon");
  const [alpha = "", bravo = "", charlie = ""] = await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const dialog = page.getByRole("dialog");
  await menu(page, "Alpha", "A topic…");
  await dialog.getByRole("button", { name: /^Errands/ }).click();
  await expect(list(page, "Now", "To do").first()).toHaveText(/Alpha\s*Errands/);
  await menu(page, "Bravo", "A topic…");
  await dialog.getByLabel("Keep it in Now").uncheck();
  await dialog.getByRole("button", { name: /^Errands/ }).click();
  await expect(list(page, "Now", "To do")).toHaveText([/Alpha/, /Charlie/]);
  await menu(page, "Charlie", "A topic…");
  await dialog.getByLabel("New topic").fill("Garden");
  await dialog.getByRole("button", { name: "Create and move" }).click();
  await expect(list(page, "Now", "To do")).toHaveText([/Alpha/, /Charlie\s*Garden/]);
  expect((await horizon.task(alpha)).task).toMatchObject({ home: { kind: "topic", topicId: id }, inNow: true });
  expect((await horizon.task(bravo)).task.inNow ?? false).toBe(false);
  expect((await horizon.task(charlie)).task.topic).toBe("Garden");
});

test("tasks are dragged into a topic, and topics are dragged into order and to the other list", async ({ horizon, desktop }) => {
  await horizon.topic("Errands", "soon");
  await horizon.topic("Garden", "soon");
  await horizon.add({ kind: "soon" }, "Alpha");
  const page = await desktop();
  await tab(page, "Soon").click();
  const topics = list(page, "Soon", "Topics");
  await drag(page, list(page, "Soon", "To do").filter({ hasText: "Alpha" }), topics.filter({ hasText: "Garden" }), 0.5);
  await expect(topics).toHaveText([/Errands/, /Garden\s*1 to do/]);
  await expect(list(page, "Soon", "To do")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Alpha/]);

  await drag(page, topics.filter({ hasText: "Garden" }), topics.filter({ hasText: "Errands" }), 0.1);
  await expect(topics).toHaveText([/Garden/, /Errands/]);
  await drag(page, topics.filter({ hasText: "Garden" }), tab(page, "Eventually"), 0.5);
  await expect(topics).toHaveText([/Errands/]);
  await tab(page, "Eventually").click();
  await expect(list(page, "Eventually", "Topics")).toHaveText([/Garden/]);
});

test("a topic's menu renames, moves and orders it", async ({ horizon, phone }) => {
  await horizon.topic("Errands", "soon");
  await horizon.topic("Garden", "soon");
  const page = await phone();
  await tab(page, "Soon").tap();
  const topics = list(page, "Soon", "Topics");
  await menu(page, "Garden", "Move up");
  await expect(topics).toHaveText([/Garden/, /Errands/]);
  await menu(page, "Garden");
  const dialog = page.getByRole("dialog", { name: "Garden" });
  await dialog.getByLabel("Name").fill("Vegetable beds");
  await dialog.getByRole("button", { name: "Rename" }).tap();
  await expect(topics).toHaveText([/Vegetable beds/, /Errands/]);
  await menu(page, "Vegetable beds", "Move to Eventually");
  await expect(topics).toHaveText([/Errands/]);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(topics).toHaveCount(2);
});

test("undoing a topic's move or archiving puts it back in its place", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Errands", "soon", "Buy stamps");
  const [stamps = ""] = tasks;
  await horizon.act({ type: "complete", taskId: stamps, rev: await horizon.rev(stamps) });
  await horizon.topic("Garden", "soon");
  await horizon.topic("Trip", "soon");
  const page = await desktop();
  await tab(page, "Soon").click();
  const topics = list(page, "Soon", "Topics");
  await menu(page, "Garden", "Move to Eventually");
  await expect(topics).toHaveText([/Errands/, /Trip/]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(topics).toHaveText([/Errands/, /Garden/, /Trip/]);
  await page.getByRole("button", { name: "Archive Errands" }).click();
  await expect(topics).toHaveText([/Garden/, /Trip/]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(topics).toHaveText([/Errands/, /Garden/, /Trip/]);
});

test("archiving offers no Undo when another device added a task that was kept", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Errands", "soon", "Buy stamps");
  const [stamps = ""] = tasks;
  await horizon.act({ type: "complete", taskId: stamps, rev: await horizon.rev(stamps) });
  const page = await desktop();
  await tab(page, "Soon").click();
  await expect(page.getByRole("button", { name: "Archive Errands" })).toBeVisible();
  await horizon.add(home, "Return the parcel");
  await page.getByRole("button", { name: "Archive Errands" }).click();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByRole("status")).toContainText("Archived “Errands”");
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("the keyboard keeps its place as topics open and go away", async ({ horizon, desktop }) => {
  const page = await desktop();
  await tab(page, "Soon").click();
  await page.getByRole("button", { name: "New topic" }).press("Enter");
  await page.getByRole("dialog").getByLabel("Name").fill("Trip");
  await page.keyboard.press("Enter");
  await expect(card(page, "Trip").getByRole("heading", { name: "Trip" })).toBeFocused();

  await card(page, "Trip").getByRole("button", { name: "Actions for Trip" }).press("Enter");
  await page.getByRole("button", { name: "Move to Eventually" }).press("Enter");
  await expect(card(page, "Soon").getByRole("heading", { name: "Soon", exact: true })).toBeFocused();

  const { tasks } = await horizon.topic("Bicycle", "soon", "Collect it");
  const [collect = ""] = tasks;
  await horizon.act({ type: "complete", taskId: collect, rev: await horizon.rev(collect) });
  await page.reload();
  await tab(page, "Soon").click();
  await card(page, "Soon").getByRole("button", { name: "Bicycle", exact: true }).press("Enter");
  await expect(card(page, "Bicycle").getByRole("heading", { name: "Bicycle" })).toBeFocused();
  await page.getByRole("button", { name: "‹ Soon" }).press("Enter");
  await expect(card(page, "Soon").getByRole("button", { name: "Bicycle", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Archive topic" }).press("Enter");
  await expect(card(page, "Soon").getByRole("heading", { name: "Soon", exact: true })).toBeFocused();
});

test("the keyboard follows a task to its list", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Pay the bill", home: { kind: "soon" }, deadline: "2027-03-02" });
  const page = await desktop();
  const dialog = await details(page, "Pay the bill");
  await dialog.getByRole("button", { name: "Show in Soon" }).press("Enter");
  await expect(card(page, "Soon").getByRole("heading", { name: "Soon", exact: true })).toBeFocused();
});

test("a finished topic is archived with one press, and restored from Settings", async ({ horizon, desktop }) => {
  await horizon.topic("Bicycle", "soon", "Collect it");
  const page = await desktop();
  await openTopic(page, "Soon", "Bicycle");
  await page.getByRole("checkbox", { name: "Complete Collect it" }).click();
  await expect(card(page, "Bicycle")).toContainText("Everything here is done.");
  await card(page, "Bicycle").getByRole("button", { name: "Archive topic" }).click();
  await expect(card(page, "Soon")).toBeVisible();
  await expect(list(page, "Soon", "Topics")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog").getByText("Archived topics").click();
  await page.getByRole("button", { name: "Restore Bicycle" }).click();
  await expect(page.getByRole("button", { name: "Restore Bicycle" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "‹ Soon" }).click();
  await list(page, "Soon", "Topics").getByRole("button", { name: "Archive Bicycle" }).click();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Soon", "Topics")).toHaveText([/Bicycle\s*All done/]);
});

test("archiving a topic with open tasks asks where they go", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  await horizon.topic("Garden", "soon", "Plant the beans");
  const page = await desktop();
  await tab(page, "Soon").click();
  const question = page.getByRole("dialog", { name: "This topic still has open tasks" });
  await menu(page, "Trip", "Archive…");
  await expect(question).toContainText("2 tasks are not done");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(list(page, "Soon", "Topics")).toHaveCount(2);
  await menu(page, "Trip", "Archive…");
  await question.getByRole("button", { name: "Keep them" }).click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Book the train/, /Pack the bags/]);
  await menu(page, "Garden", "Archive…");
  await question.getByRole("button", { name: "Remove it" }).click();
  await expect(list(page, "Soon", "Topics")).toHaveCount(0);
  await expect(list(page, "Soon", "To do")).toHaveCount(2);
});

test("archiving never removes a task that was not in the question", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "soon", "Book the train");
  const page = await desktop();
  await tab(page, "Soon").click();
  const question = page.getByRole("dialog", { name: "This topic still has open tasks" });
  await menu(page, "Trip", "Archive…");
  await expect(question).toContainText("One task is not done");
  const [added = ""] = await horizon.add(home, "Added on the phone");
  await question.getByRole("button", { name: "Remove it" }).click();
  await expect(question).toContainText("2 tasks are not done");
  expect((await horizon.task(added)).task.status).toBe("open");
  await question.getByRole("button", { name: "Remove them" }).click();
  await expect(list(page, "Soon", "Topics")).toHaveCount(0);
  for (const id of [...tasks, added]) expect((await horizon.task(id)).task.status).toBe("archived");
});

test("what is typed for a topic is still there after the topic moves", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Book the train");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  await page.getByLabel("Add a task to Trip").fill("Pack the bags");
  await menu(page, "Trip", "Move to Eventually");
  await openTopic(page, "Eventually", "Trip");
  await expect(page.getByLabel("Add a task to Trip")).toHaveValue("Pack the bags");
});

test("a task waiting for a removed topic's task is offered only tasks that stay", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  const [train = ""] = tasks;
  const [water = ""] = await horizon.add({ kind: "soon" }, "Water the plants", "Call the neighbor");
  await horizon.act({ type: "link", taskId: water, prereqId: train, rev: await horizon.rev(water) });
  const page = await desktop();
  await tab(page, "Soon").click();
  await menu(page, "Trip", "Archive…");
  await page.getByRole("button", { name: "Remove them" }).click();
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByLabel("Wait for another task instead").check();
  await expect(question.getByRole("list").getByRole("button")).toHaveText([/Call the neighbor/]);
  await question.getByRole("button", { name: /Call the neighbor/ }).click();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(list(page, "Soon", "Topics")).toHaveCount(0);
  await expect(await queue(page, "Soon", "Call the neighbor")).toHaveText([/Water the plants/]);
});

test("deleting an archived topic asks first and keeps its completed tasks", async ({ horizon, desktop }) => {
  const { id, tasks } = await horizon.topic("Bicycle", "soon", "Collect it");
  const [collect = ""] = tasks;
  await horizon.act({ type: "complete", taskId: collect, rev: await horizon.rev(collect) });
  await horizon.act({ type: "archive_topic", topicId: id, rev: 1 });
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog").getByText("Archived topics").click();
  await page.getByRole("button", { name: "Delete Bicycle permanently" }).click();
  await page.getByRole("button", { name: "Delete topic permanently" }).click();
  await expect(page.getByRole("button", { name: "Restore Bicycle" })).toHaveCount(0);
  expect((await horizon.task(collect)).task).toMatchObject({ status: "done", home: { kind: "soon" } });
});

test("a topic renamed on another device is shown before saving over it", async ({ horizon, phone }) => {
  const { id } = await horizon.topic("Errands", "soon");
  const page = await phone();
  await tab(page, "Soon").tap();
  await menu(page, "Errands");
  const dialog = page.getByRole("dialog", { name: "Errands" });
  await dialog.getByLabel("Name").fill("Town errands");
  await horizon.act({ type: "save_topic", topicId: id, rev: 1, name: "Shopping" });
  await dialog.getByRole("button", { name: "Rename" }).tap();
  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict).toContainText("Shopping, in Soon");
  await expect(conflict).toContainText("Town errands");
  await conflict.getByRole("button", { name: "Apply my change" }).tap();
  await expect(list(page, "Soon", "Topics")).toHaveText([/Town errands/]);
});

test("a note changed on another device is shown before saving over it", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await details(page, "Alpha");
  await dialog.getByLabel("Note").fill("Ring twice");
  await horizon.act({ type: "edit", taskId: id, rev: await horizon.rev(id), note: "Use the side door" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict).toContainText("Use the side door");
  await expect(conflict).toContainText("Ring twice");
  await conflict.getByRole("button", { name: "Keep the latest version" }).click();
  expect((await horizon.task(id)).task.note).toBe("Use the side door");
});

test("a row shows what its note links to", async ({ horizon, desktop }) => {
  await horizon.act({
    type: "create",
    text: "Visit the museum",
    home: { kind: "now" },
    note: "https://maps.google.com/?q=museum, https://www.youtube.com/watch?v=a, https://www.instagram.com/b/ and https://example.com/c.",
  });
  await horizon.act({ type: "create", text: "Choose a lamp", home: { kind: "now" }, note: "Warm light" });
  const page = await desktop();
  const rows = list(page, "Now", "To do");
  await expect(rows.first().getByRole("link")).toHaveCount(3);
  for (const kind of ["Google Maps", "YouTube", "Instagram"]) {
    const link = rows.getByRole("link", { name: `${kind} for Visit the museum` });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener.*noreferrer/);
  }
  await rows.getByRole("button", { name: "Note on Choose a lamp" }).click();
  await expect(page.getByRole("dialog", { name: "Task" }).getByLabel("Note")).toHaveValue("Warm light");
  await page.getByRole("button", { name: "Close" }).click();
  const dialog = await details(page, "Visit the museum");
  await expect(dialog.getByRole("list", { name: "Links in the note" }).getByRole("link")).toHaveCount(4);
});

test("a topic open on one device closes when another archives it", async ({ horizon, desktop }) => {
  const { id } = await horizon.topic("Errands", "soon", "Alpha");
  const page = await desktop();
  await openTopic(page, "Soon", "Errands");
  await horizon.act({ type: "archive_topic", topicId: id, rev: 1, choice: "keep" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card(page, "Soon")).toBeVisible();
  await expect(list(page, "Soon", "To do")).toHaveText([/Alpha/]);
});

test("tasks sit under the one they wait for, even if that one waits too", async ({ horizon, phone }) => {
  const { tasks } = await horizon.topic("Trip", "soon", "Pack the bags", "Book the train", "Choose the dates");
  const [pack = "", book = "", choose = ""] = tasks;
  await horizon.act({ type: "link", taskId: pack, prereqId: book, rev: await horizon.rev(pack) });
  await horizon.act({ type: "link", taskId: book, prereqId: choose, rev: await horizon.rev(book) });
  await horizon.act({ type: "add_condition", taskId: choose, rev: await horizon.rev(choose), text: "the school calendar" });
  const page = await phone();
  await openTopic(page, "Soon", "Trip");
  await expect(card(page, "Trip")).toContainText("1 waiting on something else");
  await expect(page.getByRole("button", { name: "2 waiting for Choose the dates" })).toHaveAttribute("aria-expanded", "true");
  await expect(await queue(page, "Trip", "Choose the dates")).toHaveText([/Book the train/, /Pack the bags/]);
  await expect(card(page, "Trip").getByRole("button", { name: "Actions for Pack the bags" })).toHaveCount(1);
});

test("a follow-up joins the topic of the task before it", async ({ horizon, desktop }) => {
  await horizon.topic("Home office", "soon", "Measure the room");
  const page = await desktop();
  await openTopic(page, "Soon", "Home office");
  await menu(page, "Measure the room", "Add a follow-up task…");
  await page.getByLabel("Follow-up task").fill("Order the desk");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await expect(await queue(page, "Home office", "Measure the room")).toHaveText([/Order the desk/]);
});
