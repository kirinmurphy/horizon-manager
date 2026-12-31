import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { card, closeTopic, expect, history, list, openReminders, openTopic, panel, tab, test, topicMenu, type Horizon } from "./horizon.ts";

test("the app can be installed and opens on its own", async ({ horizon }) => {
  const page = await (await fetch(horizon.url)).text();
  expect(page).toContain('rel="manifest"');
  expect(page).toContain('rel="apple-touch-icon"');
  const manifest = await horizon.get<{ name: string; display: string; start_url: string; icons: { src: string }[] }>(
    "/manifest.webmanifest",
  );
  expect(manifest).toMatchObject({ name: "Horizon", display: "standalone", start_url: "/" });
  for (const icon of [...manifest.icons, { src: "/icon-180.png" }]) {
    const response = await fetch(new URL(icon.src, horizon.url));
    expect(response.status, icon.src).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^image\//);
  }
});

test("nothing personal leaves the service or stays in the browser", async ({ horizon, phone }) => {
  const links = ["https://maps.google.com/?q=park", "https://www.youtube.com/watch?v=abc", "https://example.com/desks"];
  await horizon.act({ type: "create", text: "Private errand", home: { kind: "now" }, note: links.join(" and ") });
  const page = await phone();
  const origins = new Set<string>();
  const cacheable: string[] = [];
  page.on("request", (request) => origins.add(new URL(request.url()).origin));
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/") && response.headers()["cache-control"] !== "no-store") cacheable.push(path);
  });
  await page.reload();
  const dialog = await panel(page, "Private errand");
  // Showing links loads nothing from the sites they name.
  await expect(dialog.getByRole("list", { name: "Links in the note" }).getByRole("link")).toHaveCount(3);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
  await page.getByRole("button", { name: "Settings" }).tap();
  await expect(page.getByText(/^Recorded changes: 1/)).toBeVisible();

  expect([...origins]).toEqual([horizon.url]);
  expect(cacheable).toEqual([]);
  const stored = await page.evaluate(async () => ({
    caches: await caches.keys(),
    databases: await indexedDB.databases(),
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    local: localStorage.length,
    session: sessionStorage.length,
    cookies: document.cookie,
  }));
  expect(stored).toEqual({ caches: [], databases: [], workers: 0, local: 0, session: 0, cookies: "" });
});

/** A little of everything that a list can show, with long names. */
async function fill(horizon: Horizon) {
  const long = "Pneumonoultramicroscopicsilicovolcanoconiosis".repeat(3);
  const { home, tasks } = await horizon.topic(long, "soon", long, "A longer errand ".repeat(12));
  const [first = ""] = tasks;
  await horizon.act({
    type: "edit",
    taskId: first,
    rev: await horizon.rev(first),
    deadline: "2027-03-04",
    note: `https://example.com/${long} https://youtu.be/a https://maps.apple.com/b`,
  });
  await horizon.act({ type: "move", taskId: first, rev: await horizon.rev(first), home: { kind: "now" } });
  await horizon.act({ type: "create", text: `Then ${long}`, home, prereqId: first });
  await horizon.addNow("Alpha");
  const waits = await horizon.act({ type: "create", text: "Compare offers", home: { kind: "soon" }, deadline: "2027-03-05" });
  const [asked = ""] = await horizon.add({ kind: "soon" }, `Ask for ${long}`);
  await horizon.act({ type: "link", taskId: waits, prereqId: asked, rev: await horizon.rev(waits), delay: { kind: "days", n: 1 } });
  await horizon.act({ type: "complete", taskId: asked, rev: await horizon.rev(asked) });
  await horizon.act({ type: "save_annual", name: long, month: 3, day: 4 });
  const finished = await horizon.topic("Bicycle", "soon", "Collect it");
  const [collect = ""] = finished.tasks;
  await horizon.act({ type: "complete", taskId: collect, rev: await horizon.rev(collect) });
  return long;
}

/** Shows each screen in turn. */
async function* screens(page: Page, topic: string) {
  for (const name of ["Next", "Soon", "Eventually", "Annually"] as const) {
    await tab(page, name).click();
    await expect(card(page, name)).toBeVisible();
    if (name === "Next") await openReminders(page, "Held up");
    yield name;
  }
  await openTopic(page, "Soon", topic);
  await expect(list(page, topic, "To do").first()).toBeVisible();
  yield "a topic";
  await closeTopic(page, topic);
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page.getByRole("dialog").getByText("Archived topics").click();
  await expect(page.getByRole("dialog").getByText("None")).toBeVisible();
  yield "the Archive";
}

test("long content fits the phone", async ({ horizon, phone }) => {
  const topic = await fill(horizon);
  const page = await phone();
  for await (const screen of screens(page, topic)) {
    const overflow = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll("dialog")].map((part) => part.scrollWidth - part.clientWidth),
    );
    expect(Math.max(...overflow), screen).toBe(0);
  }
});

test("everything on the phone is big enough to tap", async ({ horizon, phone }) => {
  const topic = await fill(horizon);
  const page = await phone();
  for await (const screen of screens(page, topic)) {
    // A checkbox is tapped through its label, which is larger than the box.
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, a, input, select, summary")]
        .filter((control) => control.checkVisibility())
        .map((control) => ({ control, box: (control.closest("label") ?? control).getBoundingClientRect() }))
        .filter(({ box }) => Math.min(box.width, box.height) < 43.9)
        .map(({ control, box }) => `${control.ariaLabel ?? control.textContent}: ${box.width} x ${box.height}`),
    );
    expect(small, screen).toEqual([]);
  }
});

test("a long name leaves a topic's Close button whole", async ({ horizon, phone }) => {
  const name = "Plan the summer holiday with the whole family in Portugal";
  await horizon.topic(name, "now");
  const page = await phone();
  const close = page.getByRole("button", { name: "Close" });
  const title = page.getByRole("dialog").getByRole("heading").first();
  for (const open of [() => topicMenu(page, name), () => page.getByRole("button", { name, exact: true }).tap()]) {
    await open();
    const [button, text] = [await close.boundingBox(), await title.boundingBox()];
    expect(button?.width).toBeGreaterThanOrEqual(43.9);
    expect((text?.x ?? 0) + (text?.width ?? 0)).toBeLessThanOrEqual(button?.x ?? 0);
    await close.tap();
  }
});

test("an export holds everything", async ({ horizon, desktop }) => {
  await horizon.addNow("Water the plants");
  await horizon.act({ type: "save_annual", name: "Kim Birthday", month: 5, day: 4 });
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export everything" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^horizon-export.*\.json$/);
  const saved = readFileSync(await download.path(), "utf8");
  for (const text of ["Water the plants", "Kim Birthday", "created"]) expect(saved).toContain(text);
});

test("clearing all history leaves the tasks alone", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addNow("Keep this task");
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Clear all history…" }).click();
  await page.getByRole("button", { name: "Clear all history", exact: true }).click();
  await expect(page.getByText("Recorded changes: 0. Tasks: 1.")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Keep this task/]);
  expect((await horizon.task(id)).history).toHaveLength(0);
});

test("restoring an older backup brings back an erased task", async ({ horizon, desktop }) => {
  await horizon.addNow("Old secret plan");
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByRole("status").getByText("Backup saved")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  const dialog = await panel(page, "Old secret plan");
  await history(dialog);
  await dialog.getByRole("button", { name: "Delete permanently…" }).click();
  await expect(dialog.getByText(/Backups that still contain it are kept until Apr 2, \d/)).toBeVisible();
  await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await expect(list(page, "Next", "To do")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  const backups = page.getByRole("region", { name: "Backups" });
  await backups.getByRole("listitem").filter({ hasText: "Made by you" }).getByRole("button", { name: /^Restore the backup/ }).click();
  await expect(backups).toContainText("tasks you deleted permanently since then come back");
  await backups.getByRole("button", { name: "Restore this backup" }).click();
  await expect(page.getByRole("status").getByText("Backup restored")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Next", "To do")).toHaveText([/Old secret plan/]);
});
