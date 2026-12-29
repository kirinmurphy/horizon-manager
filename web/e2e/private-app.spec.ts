import { readFileSync } from "node:fs";
import { details, expect, list, test } from "./horizon.ts";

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
  await horizon.addToday("Private errand");
  const page = await phone();
  const origins = new Set<string>();
  const cacheable: string[] = [];
  page.on("request", (request) => origins.add(new URL(request.url()).origin));
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/") && response.headers()["cache-control"] !== "no-store") cacheable.push(path);
  });
  await page.reload();
  await details(page, "Private errand");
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

test("long content fits the phone", async ({ horizon, phone }) => {
  await horizon.addToday("Pneumonoultramicroscopicsilicovolcanoconiosis".repeat(3), "A longer errand ".repeat(12));
  const page = await phone();
  await expect(list(page, "Today", "To do")).toHaveCount(2);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test("everything on the phone's main screen is big enough to tap", async ({ horizon, phone }) => {
  await horizon.addToday("Alpha");
  const page = await phone();
  await expect(list(page, "Today", "To do")).toHaveCount(1);
  // A checkbox is tapped through its label, which is larger than the box.
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a, input, summary")]
      .filter((control) => control.checkVisibility())
      .map((control) => ({ control, box: (control.closest("label") ?? control).getBoundingClientRect() }))
      .filter(({ box }) => Math.min(box.width, box.height) < 44)
      .map(({ control, box }) => `${control.ariaLabel ?? control.textContent}: ${box.width} x ${box.height}`),
  );
  expect(small).toEqual([]);
});

test("an export holds everything", async ({ horizon, desktop }) => {
  await horizon.addToday("Water the plants");
  await horizon.act({ type: "save_contact", name: "Kim Example" });
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export everything" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^horizon-export.*\.json$/);
  const saved = readFileSync(await download.path(), "utf8");
  for (const text of ["Water the plants", "Kim Example", "created"]) expect(saved).toContain(text);
});

test("clearing all history leaves the tasks alone", async ({ horizon, desktop }) => {
  const [id = ""] = await horizon.addToday("Keep this task");
  const page = await desktop();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Clear all history…" }).click();
  await page.getByRole("button", { name: "Clear all history", exact: true }).click();
  await expect(page.getByText("Recorded changes: 0. Tasks: 1.")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(list(page, "Today", "To do")).toHaveText([/Keep this task/]);
  expect((await horizon.task(id)).history).toHaveLength(0);
});
