import { act, card, close, closeTopic, drag, expect, list, move, openTopic, panel, setLevel, tab, test, topicMenu, waiting } from "./horizon.ts";

test("a topic is made on the phone, filled, and shown in its list", async ({ phone }) => {
  const page = await phone();
  await tab(page, "Soon").tap();
  await card(page, "Soon").getByRole("button", { name: "Add topic" }).tap();
  const dialog = page.getByRole("dialog", { name: "New topic in Soon" });
  await dialog.getByLabel("Name").fill("Home office");
  await dialog.getByRole("button", { name: "Create topic" }).tap();
  await expect(card(page, "Home office")).toBeVisible();
  for (const text of ["Measure the room", "Choose a lamp"]) {
    await page.getByLabel("Add a task to Home office").fill(text);
    await page.keyboard.press("Enter");
  }
  await expect(list(page, "Home office", "To do")).toHaveText([/Measure the room/, /Choose a lamp/]);
  await closeTopic(page, "Home office");
  await expect(list(page, "Soon", "To do")).toHaveText([/^\s*Home office\s*⋯\s*⠿\s*$/]);
});

test("a topic is added to Next, and moved and dragged between the lists", async ({ horizon, desktop, phone }) => {
  await horizon.addNow("Alpha");
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await card(page, "Next").getByRole("button", { name: "Add topic" }).click();
  await page.getByRole("dialog", { name: "New topic in Next" }).getByLabel("Name").fill("Trip");
  await page.keyboard.press("Enter");
  await expect(card(page, "Trip")).toBeVisible();
  await page.getByLabel("Add a task to Trip").fill("Pack the bags");
  await page.keyboard.press("Enter");
  await expect(list(page, "Trip", "To do")).toHaveText([/Pack the bags/]);
  // A topic adds no topics.
  await expect(card(page, "Trip").getByRole("button", { name: "Add topic" })).toHaveCount(0);
  await move(page, "Pack the bags", "Next");
  await closeTopic(page, "Trip");
  await expect(rows).toHaveText([/Alpha/, /Trip/, /Pack the bags\s*Trip/]);
  await drag(page, row("Alpha"), row("Pack the bags"), 0.9);
  await expect(rows).toHaveText([/Trip/, /Pack the bags/, /Alpha/]);

  await drag(page, rows.first(), tab(page, "Eventually"), 0.5);
  await expect(rows).toHaveText([/Pack the bags/, /Alpha/]);
  await tab(page, "Eventually").click();
  const there = list(page, "Eventually", "To do");
  await drag(page, there.first(), tab(page, "Next"), 0.5);
  await expect(there).toHaveCount(0);
  await tab(page, "Next").click();
  await expect(rows).toHaveText([/Pack the bags/, /Alpha/, /^(?!.*Pack).*Trip/s]);

  const onPhone = await phone();
  const inNext = list(onPhone, "Next", "To do");
  await topicMenu(onPhone, "Trip");
  await expect(onPhone.getByRole("dialog").getByRole("button", { name: /^Move to/ })).toHaveText(["Move to Soon", "Move to Eventually"]);
  await onPhone.getByRole("button", { name: "Move to Soon" }).tap();
  await expect(inNext).toHaveCount(2);
  await onPhone.getByRole("button", { name: "Undo" }).tap();
  await expect(inNext).toHaveCount(3);
});

test("the box that adds has its buttons in one row, also on a phone", async ({ phone, desktop }) => {
  for (const page of [await phone(), await desktop()]) {
    for (const name of ["Next", "Soon", "Eventually"]) {
      await tab(page, name).click();
      const box = async (part: string) => {
        const found = await card(page, name).getByRole("button", { name: part, exact: true }).boundingBox();
        if (!found) throw new Error("not shown");
        return found;
      };
      const [add, topic] = [await box("Add"), await box("Add topic")];
      expect(topic.x).toBeGreaterThan(add.x + add.width);
      expect(Math.abs(topic.y - add.y)).toBeLessThan(1);
      const input = await card(page, name).getByLabel(`Add a task to ${name}`).boundingBox();
      expect(input?.width).toBeGreaterThan(130);
    }
  }
});

test("archiving a topic of Next keeps its tasks there, but for those that wait", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "now", "Book the train");
  const [book = ""] = tasks;
  await horizon.act({ type: "create", text: "Pack the bags", home, prereqId: book });
  const page = await desktop();
  await topicMenu(page, "Trip", "Archive…");
  await expect(page.getByRole("dialog")).toContainText("Those that have to wait go to Soon.");
  await page.getByRole("button", { name: "Keep them" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Book the train/]);
  await expect(await waiting(page, "Soon")).toHaveText([/Pack the bags.*Waits for Book the train/]);
});

test("a topic's row gives its name, and the topic its waiting tasks", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "eventually", "Book the train", "Pack the bags");
  const [book = ""] = tasks;
  await horizon.act({ type: "create", text: "Print the tickets", home, prereqId: book, deadline: "2027-03-20" });
  const page = await desktop();
  await tab(page, "Eventually").click();
  await expect(list(page, "Eventually", "To do")).toHaveText([/^\s*Trip\s*⋯\s*⠿\s*$/]);
  await openTopic(page, "Eventually", "Trip");
  await expect(list(page, "Trip", "Waiting")).toHaveText([/Print the tickets.*Waits for Book the train/]);
});

test("a topic's task is put in Next, completed in either place, and undone", async ({ horizon, phone }) => {
  await horizon.topic("Home office", "soon", "Measure the room", "Choose a lamp");
  const page = await phone();
  await openTopic(page, "Soon", "Home office");
  await move(page, "Measure the room", "Next");
  const rows = list(page, "Home office", "To do");
  await expect(rows).toHaveText([/Measure the room\s*In Next/, /Choose a lamp/]);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).tap();
  await expect(rows.first()).not.toContainText("In Next");
  await move(page, "Measure the room", "Next");
  await expect(rows.first()).toContainText("In Next");
  await closeTopic(page, "Home office");

  await tab(page, "Next").tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Measure the room\s*Home office/]);
  await page.getByRole("checkbox", { name: "Complete Measure the room" }).filter({ visible: true }).tap();
  await expect(list(page, "Next", "Completed")).toHaveText([/Measure the room/]);
  await openTopic(page, "Soon", "Home office");
  await expect(list(page, "Home office", "Completed")).toHaveText([/Measure the room/]);
  await page.getByRole("checkbox", { name: "Reopen Measure the room" }).filter({ visible: true }).tap();
  await expect(rows).toHaveCount(2);
  await closeTopic(page, "Home office");
  await tab(page, "Next").tap();
  await expect(list(page, "Next", "To do")).toHaveText([/Measure the room/]);

  await move(page, "Measure the room", "Take out of Next");
  await expect(list(page, "Next", "To do")).toHaveCount(0);
  await openTopic(page, "Soon", "Home office");
  await expect(rows).toHaveCount(2);
});

test("a task in Next can go to a topic and stay in Next, or leave it", async ({ horizon, desktop }) => {
  const { id } = await horizon.topic("Errands", "soon");
  const [alpha = "", bravo = "", charlie = ""] = await horizon.addNow("Alpha", "Bravo", "Charlie");
  const page = await desktop();
  const dialog = page.getByRole("dialog");
  await act(page, "Alpha", "Move");
  await dialog.getByRole("option", { name: /^Errands/ }).click();
  await expect(list(page, "Next", "To do").first()).toHaveText(/Alpha\s*Errands/);
  await act(page, "Bravo", "Move");
  await dialog.getByLabel("Keep it in Next").uncheck();
  await dialog.getByRole("option", { name: /^Errands/ }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha/, /Charlie/]);
  await act(page, "Charlie", "Move");
  await dialog.getByRole("combobox", { name: "Move to" }).fill("Garden");
  await dialog.getByRole("option", { name: "Create the topic “Garden”" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Alpha/, /Charlie\s*Garden/]);
  expect((await horizon.task(alpha)).task).toMatchObject({ home: { kind: "topic", topicId: id }, inNow: true });
  expect((await horizon.task(bravo)).task.inNow ?? false).toBe(false);
  expect((await horizon.task(charlie)).task.topic).toBe("Garden");
});

test("tasks are dragged into a topic, and a topic to the other list", async ({ horizon, desktop }) => {
  await horizon.topic("Errands", "soon");
  await horizon.topic("Garden", "soon");
  await horizon.add({ kind: "soon" }, "Alpha");
  const page = await desktop();
  await tab(page, "Soon").click();
  const rows = list(page, "Soon", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await drag(page, row("Alpha"), row("Garden"), 0.5);
  await expect(rows).toHaveText([/Errands/, /Garden/]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/Errands/, /Garden/, /Alpha/]);

  await drag(page, row("Garden"), tab(page, "Eventually"), 0.5);
  await expect(rows).toHaveText([/Errands/, /Alpha/]);
  await tab(page, "Eventually").click();
  await expect(list(page, "Eventually", "To do")).toHaveText([/Garden/]);
});

test("topics and tasks are put in one order", async ({ horizon, desktop }) => {
  await horizon.topic("Errands", "soon");
  await horizon.topic("Garden", "soon");
  await horizon.add({ kind: "soon" }, "Alpha", "Bravo");
  const page = await desktop();
  await tab(page, "Soon").click();
  const rows = list(page, "Soon", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await drag(page, row("Bravo"), row("Garden"), 0.1);
  await expect(rows).toHaveText([/Errands/, /Bravo/, /Garden/, /Alpha/]);
  await drag(page, row("Errands"), row("Alpha"), 0.9);
  await expect(rows).toHaveText([/Bravo/, /Garden/, /Alpha/, /Errands/]);
  await drag(page, row("Garden"), row("Bravo"), 0.4);
  await expect(rows).toHaveText([/Garden/, /Bravo/, /Alpha/, /Errands/]);

  // The menus and the keyboard step over both kinds.
  await topicMenu(page, "Garden", "Move down");
  await expect(rows).toHaveText([/Bravo/, /Garden/, /Alpha/, /Errands/]);
  await page.getByRole("button", { name: "Alpha", exact: true }).press("Alt+ArrowUp");
  await expect(rows).toHaveText([/Bravo/, /Alpha/, /Garden/, /Errands/]);
  await page.reload();
  await tab(page, "Soon").click();
  await expect(rows).toHaveText([/Bravo/, /Alpha/, /Garden/, /Errands/]);

  // A task with a level goes above topics, until the owner puts one first.
  await setLevel(page, "Alpha", "Urgent");
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Garden/, /Errands/]);
  await drag(page, row("Garden"), row("Alpha"), 0.1);
  await expect(rows).toHaveText([/Garden/, /Alpha/, /Bravo/, /Errands/]);
  await setLevel(page, "Bravo", "Urgent");
  await expect(rows).toHaveText([/Garden/, /Bravo/, /Alpha/, /Errands/]);
  await topicMenu(page, "Garden", "Move to Eventually");
  await expect(rows).toHaveText([/Bravo/, /Alpha/, /Errands/]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/Garden/, /Bravo/, /Alpha/, /Errands/]);
  await topicMenu(page, "Garden", "Move down");
  await expect(rows).toHaveText([/Bravo/, /Garden/, /Alpha/, /Errands/]);
});

test("in Next, a topic goes above and below an urgent task of another list", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "now");
  await horizon.addNow("Alpha", "Bravo");
  await horizon.act({ type: "create", text: "Pay", home: { kind: "soon" }, deadline: "2027-03-03" });
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  const below = [/Pay/, /Trip/, /Alpha/, /Bravo/];
  const above = [/Trip/, /Pay/, /Alpha/, /Bravo/];
  await expect(rows).toHaveText(below);
  await drag(page, row("Trip"), row("Pay"), 0.1);
  await expect(rows).toHaveText(above);
  await drag(page, row("Trip"), row("Pay"), 0.9);
  await expect(rows).toHaveText(below);
  await topicMenu(page, "Trip", "Move up");
  await expect(rows).toHaveText(above);
  await topicMenu(page, "Trip", "Move down");
  await expect(rows).toHaveText(below);
});

test("in Next, a task dropped below a topic does not take the topic along", async ({ horizon, desktop }) => {
  await horizon.addNow("Alpha", "Bravo");
  await horizon.topic("Trip", "now");
  await horizon.addNow("Call");
  await horizon.act({ type: "create", text: "Pay", home: { kind: "soon" }, deadline: "2027-03-04" });
  const page = await desktop();
  await setLevel(page, "Alpha", "Priority");
  await setLevel(page, "Bravo", "Priority");
  const rows = list(page, "Next", "To do");
  const row = (text: string) => rows.filter({ hasText: text });
  await expect(rows).toHaveText([/Alpha/, /Bravo/, /Pay/, /Trip/, /Call/]);
  await drag(page, row("Alpha"), row("Trip"), 0.9);
  await expect(rows).toHaveText([/Bravo/, /Alpha/, /Pay/, /Trip/, /Call/]);
});

test("a topic's ring closes as its tasks are done", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  const page = await desktop();
  await tab(page, "Soon").click();
  const row = list(page, "Soon", "To do");
  const share = row.locator(".ring .part");
  await expect(row.getByRole("img", { name: "0 of 2 done" })).toBeVisible();
  await expect(share).toHaveCount(0);
  await expect(row.getByRole("checkbox")).toHaveCount(0);
  for (const [task, name, part] of [
    ["Book the train", "1 of 2 done", "50 100"],
    ["Pack the bags", "2 of 2 done", "100 100"],
  ] as const) {
    await openTopic(page, "Soon", "Trip");
    await page.getByRole("checkbox", { name: `Complete ${task}` }).click();
    await expect(page.getByRole("checkbox", { name: `Reopen ${task}` })).toBeVisible();
    await closeTopic(page, "Trip");
    await expect(row.getByRole("img", { name })).toBeVisible();
    await expect(share).toHaveAttribute("stroke-dasharray", part);
  }
});

test("dialogs opened from a topic return to it", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  const topic = card(page, "Trip");
  const book = topic.getByRole("button", { name: "Book the train", exact: true });
  await book.press("Enter");
  await expect(page.getByRole("dialog", { name: "Task" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(book).toBeFocused();
  await setLevel(page, "Book the train", "Priority");
  await expect(topic.getByText("(Priority)")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a link dropped in a topic asks nothing once the topic is closed", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Trip", "soon", "Alpha", "Bravo");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/tasks/${tasks[0]}`, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(`**/api/tasks/${tasks[0]}`);
  const rows = list(page, "Trip", "To do");
  await drag(page, rows.nth(1), rows.nth(0), 0.4);
  await asked;
  await page.keyboard.press("Escape");
  await expect(card(page, "Trip")).toHaveCount(0);
  const answered = page.waitForResponse(`**/api/tasks/${tasks[0]}`);
  release();
  await answered;
  // The question would open with the next frame.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a link dropped among linked tasks asks nothing once they are closed", async ({ horizon, desktop }) => {
  const [paint = "", hooks = ""] = await horizon.addNow("Paint the wall", "Buy hooks");
  const shelf = await horizon.act({ type: "create", text: "Hang the shelf", home: { kind: "soon" }, prereqId: paint });
  await horizon.act({ type: "link", taskId: shelf, prereqId: hooks, rev: await horizon.rev(shelf) });
  const page = await desktop();
  await page.getByRole("button", { name: "1 waiting for Paint the wall" }).click();
  const rows = list(page, "Linked tasks", "To do");
  await expect(rows).toHaveCount(2);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const address = `**/api/tasks/${paint}`;
  await page.route(address, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(address);
  await drag(page, rows.filter({ hasText: "Buy hooks" }), rows.filter({ hasText: "Paint the wall" }), 0.4);
  await asked;
  await page.keyboard.press("Escape");
  await expect(card(page, "Linked tasks")).toHaveCount(0);
  const answered = page.waitForResponse(address);
  release();
  await answered;
  // The question would open with the next frame.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a long topic scrolls while the box that adds to it stays in reach", async ({ horizon, phone, desktop }) => {
  const names = Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`);
  await horizon.topic("Trip", "soon", ...names);
  for (const page of [await phone(), await desktop()]) {
    await openTopic(page, "Soon", "Trip");
    const last = list(page, "Trip", "To do").last();
    await expect(page.getByLabel("Add a task to Trip")).toBeInViewport({ ratio: 1 });
    await expect(list(page, "Trip", "To do")).toHaveCount(names.length);
    await expect(last).not.toBeInViewport();
    await card(page, "Trip").evaluate((popup) => popup.scrollTo(0, popup.scrollHeight));
    const row = await last.boundingBox();
    const box = await page.locator("dialog .capture").boundingBox();
    const popup = await card(page, "Trip").boundingBox();
    if (!row || !box || !popup) throw new Error("not shown");
    expect(row.y + row.height).toBeLessThanOrEqual(box.y + 0.5);
    expect(box.y + box.height).toBeCloseTo(popup.y + popup.height, 0);
  }
});

test("the keyboard never lands behind the title or the add box of a long topic", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", ...Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`));
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  await expect(list(page, "Trip", "To do")).toHaveCount(30);
  /** Whether what has focus is in one of the rows, and can be seen there. */
  const focused = () =>
    page.evaluate(() => {
      const control = document.activeElement;
      if (!control?.closest("[data-row]")) return null;
      const box = control.getBoundingClientRect();
      const seen = [box.top + 2, box.bottom - 2].every((y) => control.contains(document.elementFromPoint(box.left + box.width / 2, y)));
      return { name: control.ariaLabel ?? control.textContent, seen };
    });
  const start = { Tab: "Complete Errand 1", "Shift+Tab": "Errand 30" };
  for (const key of ["Tab", "Shift+Tab"] as const) {
    await page.getByRole(key === "Tab" ? "checkbox" : "button", { name: start[key], exact: true }).focus();
    let rows = 0;
    for (let at = await focused(); at; at = await focused()) {
      rows++;
      // The browser can take a moment to scroll to it.
      if (!at.seen) await expect.poll(async () => (await focused())?.seen, { message: `${key} to ${at.name}` }).toBe(true);
      await page.keyboard.press(key);
    }
    expect(rows, key).toBe(60);
  }
});

test("Escape ends a drag in a topic, and leaves the topic open", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Alpha", "Bravo");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  const rows = list(page, "Trip", "To do");
  const [from, to] = [await rows.nth(1).boundingBox(), await rows.nth(0).boundingBox()];
  if (!from || !to) throw new Error("nothing to drag");
  await page.mouse.move(from.x + 80, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 80, to.y + 3, { steps: 3 });
  // The moving copy is above the popup, not behind it.
  await expect(card(page, "Trip").locator(".carried")).toHaveText("Bravo");
  await page.keyboard.press("Escape");
  await expect(page.locator(".carried")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(rows).toHaveText([/Alpha/, /Bravo/]);
});

test("a topic's menu renames, moves and orders it", async ({ horizon, phone }) => {
  await horizon.topic("Errands", "soon");
  await horizon.topic("Garden", "soon");
  const page = await phone();
  await tab(page, "Soon").tap();
  const topics = list(page, "Soon", "To do");
  await topicMenu(page, "Garden", "Move up");
  await expect(topics).toHaveText([/Garden/, /Errands/]);
  await topicMenu(page, "Garden");
  const dialog = page.getByRole("dialog", { name: "Garden" });
  await dialog.getByLabel("Name").fill("Vegetable beds");
  await dialog.getByRole("button", { name: "Rename" }).tap();
  await expect(topics).toHaveText([/Vegetable beds/, /Errands/]);
  await topicMenu(page, "Vegetable beds", "Move to Eventually");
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
  const topics = list(page, "Soon", "To do");
  await topicMenu(page, "Garden", "Move to Eventually");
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
  const soon = card(page, "Soon");
  await soon.getByRole("button", { name: "Add topic" }).press("Enter");
  await expect(page.getByRole("dialog").getByLabel("Name")).toBeFocused();
  await page.keyboard.type("Trip");
  await page.keyboard.press("Enter");
  await expect(card(page, "Trip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(soon.getByRole("button", { name: "Add topic" })).toBeFocused();

  await soon.getByRole("button", { name: "Actions for Trip" }).press("Enter");
  await page.getByRole("button", { name: "Move to Eventually" }).press("Enter");
  await expect(tab(page, "Soon")).toBeFocused();

  const { tasks } = await horizon.topic("Bicycle", "soon", "Collect it");
  const [collect = ""] = tasks;
  await horizon.act({ type: "complete", taskId: collect, rev: await horizon.rev(collect) });
  await page.reload();
  await tab(page, "Soon").click();
  const bicycle = soon.getByRole("button", { name: "Bicycle", exact: true });
  await bicycle.press("Enter");
  await expect(card(page, "Bicycle")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bicycle).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Archive topic" }).press("Enter");
  await expect(tab(page, "Soon")).toBeFocused();
});

test("the keyboard follows a task to its list", async ({ horizon, desktop }) => {
  await horizon.act({ type: "create", text: "Pay the bill", home: { kind: "soon" }, deadline: "2027-03-02" });
  const page = await desktop();
  const dialog = await panel(page, "Pay the bill");
  await dialog.getByRole("button", { name: "Show in Soon" }).press("Enter");
  await expect(tab(page, "Soon")).toBeFocused();
});

test("the keyboard stays on a task that starts to wait", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Trip", "soon", "Alpha", "Bravo", "Charlie");
  const [alpha = ""] = tasks;
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  await card(page, "Trip").getByRole("button", { name: "Alpha", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Link to a task to do first" }).press("Enter");
  await page.getByRole("dialog").last().getByRole("button", { name: /^Charlie/ }).press("Enter");
  await page.getByRole("button", { name: "Link them" }).press("Enter");
  await expect(page.getByRole("list", { name: "Waits for" }).getByRole("button", { name: "Charlie", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(await waiting(page, "Trip")).toHaveText([/Alpha.*Waits for Charlie/]);
  await expect(page.locator(`[data-row="${alpha}"] :focus`)).toHaveCount(1);
});

test("an empty topic starts with a plus that leads to its add box", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon");
  const page = await desktop();
  await tab(page, "Soon").click();
  const row = list(page, "Soon", "To do").filter({ hasText: "Trip" });
  await expect(row.getByRole("img")).toHaveCount(0);
  await row.getByRole("button", { name: "Add the first task to Trip" }).click();
  await expect(card(page, "Trip").getByRole("textbox", { name: "Add a task to Trip" })).toBeFocused();
  await page.keyboard.type("Pack the bags");
  await page.keyboard.press("Enter");
  await expect(list(page, "Trip", "To do")).toHaveText([/Pack the bags/]);
  await page.keyboard.press("Escape");
  await expect(row.getByRole("img", { name: "0 of 1 done" })).toBeVisible();
  await expect(row.getByRole("button", { name: /^Add the first task/ })).toHaveCount(0);
});

test("the badge of an archived topic is not a button", async ({ horizon, desktop }) => {
  const { id, home, tasks } = await horizon.topic("Bicycle", "soon", "Collect it");
  const [collect = ""] = tasks;
  await horizon.act({ type: "move", taskId: collect, rev: await horizon.rev(collect), home: { kind: "now" } });
  const page = await desktop();
  await page.getByRole("checkbox", { name: "Complete Collect it" }).filter({ visible: true }).click();
  const done = list(page, "Next", "Completed");
  await expect(done.getByRole("button", { name: "Open the topic Bicycle" })).toBeVisible();
  const { topic } = await horizon.get<{ topic: { rev: number } }>(`/api/topics/${home.topicId}`);
  await horizon.act({ type: "archive_topic", topicId: id, rev: topic.rev });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(done.getByRole("button", { name: "Open the topic Bicycle" })).toHaveCount(0);
  await expect(done).toHaveText([/Collect it.*Bicycle/]);
});

test("a finished topic is archived with one press, and restored from the Archive", async ({ horizon, desktop }) => {
  await horizon.topic("Bicycle", "soon", "Collect it");
  const page = await desktop();
  await openTopic(page, "Soon", "Bicycle");
  await page.getByRole("checkbox", { name: "Complete Collect it" }).click();
  await expect(card(page, "Bicycle")).toContainText("Everything here is done.");
  await card(page, "Bicycle").getByRole("button", { name: "Archive topic" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(list(page, "Soon", "To do")).toHaveCount(0);

  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page.getByRole("dialog").getByText("Archived topics").click();
  await page.getByRole("button", { name: "Restore Bicycle" }).click();
  await expect(page.getByRole("button", { name: "Restore Bicycle" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close" }).click();
  // It was open when it was archived, but does not open by itself.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await list(page, "Soon", "To do").getByRole("button", { name: "Archive Bicycle" }).click();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Bicycle\s*All done/]);
});

test("archiving a topic with open tasks asks where they go", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  await horizon.topic("Garden", "soon", "Plant the beans");
  const page = await desktop();
  await tab(page, "Soon").click();
  const question = page.getByRole("dialog", { name: "This topic still has open tasks" });
  await topicMenu(page, "Trip", "Archive…");
  await expect(question).toContainText("2 tasks are not done");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(list(page, "Soon", "To do")).toHaveCount(2);
  await topicMenu(page, "Trip", "Archive…");
  await question.getByRole("button", { name: "Keep them" }).click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Garden/, /Book the train/, /Pack the bags/]);
  await topicMenu(page, "Garden", "Archive…");
  await question.getByRole("button", { name: "Remove it" }).click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Book the train/, /Pack the bags/]);
});

test("archiving never removes a task that was not in the question", async ({ horizon, desktop }) => {
  const { home, tasks } = await horizon.topic("Trip", "soon", "Book the train");
  const page = await desktop();
  await tab(page, "Soon").click();
  const question = page.getByRole("dialog", { name: "This topic still has open tasks" });
  await topicMenu(page, "Trip", "Archive…");
  await expect(question).toContainText("One task is not done");
  const [added = ""] = await horizon.add(home, "Added on the phone");
  await question.getByRole("button", { name: "Remove it" }).click();
  await expect(question).toContainText("2 tasks are not done");
  expect((await horizon.task(added)).task.status).toBe("open");
  await question.getByRole("button", { name: "Remove them" }).click();
  await expect(list(page, "Soon", "To do")).toHaveCount(0);
  for (const id of [...tasks, added]) expect((await horizon.task(id)).task.status).toBe("archived");
});

test("what is typed for a topic is still there after the topic moves", async ({ horizon, desktop }) => {
  await horizon.topic("Trip", "soon", "Book the train");
  const page = await desktop();
  await openTopic(page, "Soon", "Trip");
  await page.getByLabel("Add a task to Trip").fill("Pack the bags");
  await closeTopic(page, "Trip");
  await topicMenu(page, "Trip", "Move to Eventually");
  await openTopic(page, "Eventually", "Trip");
  await expect(page.getByLabel("Add a task to Trip")).toHaveValue("Pack the bags");
});

test("a task waiting for a removed topic's task is offered only tasks that stay", async ({ horizon, desktop }) => {
  const { tasks } = await horizon.topic("Trip", "soon", "Book the train", "Pack the bags");
  const [train = ""] = tasks;
  const [water = ""] = (await horizon.topic("Garden", "soon", "Water the plants", "Call the neighbor")).tasks;
  await horizon.act({ type: "link", taskId: water, prereqId: train, rev: await horizon.rev(water) });
  const page = await desktop();
  await tab(page, "Soon").click();
  await topicMenu(page, "Trip", "Archive…");
  await page.getByRole("button", { name: "Remove them" }).click();
  const question = page.getByRole("dialog", { name: "Other tasks are waiting for this" });
  await question.getByLabel("Wait for another task instead").check();
  await expect(question.getByRole("list").getByRole("button")).toHaveText([/Call the neighbor/]);
  await question.getByRole("button", { name: /Call the neighbor/ }).click();
  await question.getByRole("button", { name: "Continue" }).click();
  await expect(list(page, "Soon", "To do")).toHaveText([/Garden/]);
  await openTopic(page, "Soon", "Garden");
  await expect(await waiting(page, "Garden")).toHaveText([/Water the plants/]);
});

test("deleting an archived topic asks first and keeps its completed tasks", async ({ horizon, desktop }) => {
  const { id, tasks } = await horizon.topic("Bicycle", "soon", "Collect it");
  const [collect = ""] = tasks;
  await horizon.act({ type: "complete", taskId: collect, rev: await horizon.rev(collect) });
  await horizon.act({ type: "archive_topic", topicId: id, rev: 1 });
  const page = await desktop();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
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
  await topicMenu(page, "Errands");
  const dialog = page.getByRole("dialog", { name: "Errands" });
  await dialog.getByLabel("Name").fill("Town errands");
  await horizon.act({ type: "save_topic", topicId: id, rev: 1, name: "Shopping" });
  await dialog.getByRole("button", { name: "Rename" }).tap();
  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict).toContainText("Shopping, in Soon");
  await expect(conflict).toContainText("Town errands");
  await conflict.getByRole("button", { name: "Apply my change" }).tap();
  await expect(list(page, "Soon", "To do")).toHaveText([/Town errands/]);
});

test("a note changed on another device is shown before saving over it", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Alpha");
  const page = await desktop();
  const dialog = await panel(page, "Alpha");
  await dialog.getByLabel("Note").fill("Ring twice");
  await horizon.act({ type: "edit", taskId: id, rev: await horizon.rev(id), note: "Use the side door" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const conflict = page.getByRole("dialog", { name: "Changed on another device" });
  await expect(conflict).toContainText("Use the side door");
  await expect(conflict).toContainText("Ring twice");
  await conflict.getByRole("button", { name: "Keep the latest version" }).click();
  expect((await horizon.task(id)).task.note).toBe("Use the side door");
});

test("a row shows that its note has links, and the task lists them", async ({ horizon, desktop }) => {
  await horizon.act({
    type: "create",
    text: "Visit the museum",
    home: { kind: "now" },
    note: "https://maps.google.com/?q=museum, https://www.youtube.com/watch?v=a, https://www.instagram.com/b/ and https://example.com/c.",
  });
  await horizon.act({ type: "create", text: "Choose a lamp", home: { kind: "now" }, note: "Warm light" });
  const page = await desktop();
  const rows = list(page, "Next", "To do");
  await expect(rows).toHaveText([/Visit the museum \(has links\)/, /Choose a lamp \(has a note\)/]);
  await rows.getByRole("button", { name: "Choose a lamp" }).first().click();
  await expect(page.getByRole("dialog", { name: "Task" }).getByLabel("Note")).toHaveValue("Warm light");
  await page.getByRole("button", { name: "Close" }).click();
  await rows.getByRole("button", { name: "Visit the museum" }).first().click();
  const links = page.getByRole("dialog", { name: "Task" }).getByRole("list", { name: "Links in the note" }).getByRole("link");
  await expect(links).toHaveText([/Google Maps/, /YouTube/, /Instagram/, /example.com/]);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener.*noreferrer/);
  }
});

test("a topic open on one device closes when another archives it", async ({ horizon, desktop }) => {
  const { id } = await horizon.topic("Errands", "soon", "Alpha");
  const page = await desktop();
  await openTopic(page, "Soon", "Errands");
  await horizon.act({ type: "archive_topic", topicId: id, rev: 1, choice: "keep" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(list(page, "Soon", "To do")).toHaveText([/Alpha/]);
});

test("waiting tasks are in the order they can be done", async ({ horizon, phone }) => {
  const { tasks } = await horizon.topic("Trip", "soon", "Pack the bags", "Book the train", "Choose the dates");
  const [pack = "", book = "", choose = ""] = tasks;
  await horizon.act({ type: "link", taskId: pack, prereqId: book, rev: await horizon.rev(pack) });
  await horizon.act({ type: "link", taskId: book, prereqId: choose, rev: await horizon.rev(book) });
  const [calendar = ""] = (await horizon.topic("School", "soon", "Ask for the calendar")).tasks;
  await horizon.act({ type: "link", taskId: choose, prereqId: calendar, rev: await horizon.rev(choose) });
  const page = await phone();
  await openTopic(page, "Soon", "Trip");
  await expect(list(page, "Trip", "Waiting")).toHaveText([
    /Choose the dates.*Waits for Ask for the calendar/,
    /Book the train.*Waits for Choose the dates/,
    /Pack the bags.*Waits for Book the train/,
  ]);
  await expect(card(page, "Trip").getByRole("button", { name: "Pack the bags", exact: true })).toHaveCount(1);
});

test("a follow-up joins the topic of the task before it", async ({ horizon, desktop }) => {
  await horizon.topic("Home office", "soon", "Measure the room");
  const page = await desktop();
  await openTopic(page, "Soon", "Home office");
  await act(page, "Measure the room", "Add a follow up task");
  await page.getByLabel("Follow-up task").fill("Order the desk");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await close(page.getByRole("dialog", { name: "Task" }));
  await expect(await waiting(page, "Home office")).toHaveText([/Order the desk/]);
});
