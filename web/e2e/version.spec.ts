import type { Page } from "@playwright/test";
import { expect, tab, test } from "./horizon.ts";

const footer = (page: Page) => page.getByRole("contentinfo");

/** Has the page ask the service again, as it does when the owner returns to it. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test.describe("a merge late in the evening", () => {
  test.use({ build: { version: "0.4.2", mergedAt: "2027-03-02T03:30:00Z" } });

  test("is shown with its version and its day where the owner plans", async ({ horizon, phone, desktop }) => {
    await horizon.act({ type: "settings", settings: { timeZone: "America/New_York" } });
    for (const page of [await phone(), await desktop()]) {
      for (const name of ["Next", "Soon", "Eventually", "Annually"]) {
        await tab(page, name).click();
        await expect(footer(page)).toHaveText("Version 0.4.2 · March 1");
      }
    }
  });
});

test.describe("a merge from long ago", () => {
  test.use({ build: { version: "0.4.2", mergedAt: "2026-03-01T12:00:00Z" } });

  test("is shown with its year", async ({ desktop }) => {
    await expect(footer(await desktop())).toHaveText("Version 0.4.2 · March 1, 2026");
  });
});

test.describe("a development build", () => {
  test.use({ build: { version: "0.4.2", development: true } });

  test("says so, without a date", async ({ desktop }) => {
    await expect(footer(await desktop())).toHaveText("Development build of 0.4.2");
  });
});

test("a page left open during an update offers to reload", async ({ horizon, desktop }) => {
  const page = await desktop();
  await expect(footer(page)).toHaveText(/^Version 0\.3\.0 · /);
  await comeBack(page);
  const reload = footer(page).getByRole("button", { name: "Reload" });
  await expect(reload).toHaveCount(0);

  await horizon.stop();
  horizon.build = { version: "0.5.0", commit: "b".repeat(40) };
  await horizon.start();
  await comeBack(page);
  await expect(footer(page)).toHaveText("Now running 0.5.0. Reload");
  await reload.click();
  await expect(footer(page)).toHaveText(/^Version 0\.5\.0 · /);
  await expect(reload).toHaveCount(0);

  // Merged documents can bring another commit without another version.
  await horizon.stop();
  horizon.build = { version: "0.5.0", commit: "c".repeat(40) };
  await horizon.start();
  await comeBack(page);
  await expect(footer(page)).toHaveText("Now running 0.5.0. Reload");
});

test("the footer scrolls clear of the add box on a phone", async ({ horizon, phone }) => {
  await horizon.addNow(...Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`));
  const page = await phone();
  await expect(footer(page)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const box = page.getByLabel("Add a task to Next").locator("..");
  const gap = async () => {
    const [text, add] = [await footer(page).getByText(/^Version/).evaluate(bottomOfText), await box.boundingBox()];
    return (add?.y ?? 0) - text;
  };
  await expect.poll(gap).toBeGreaterThanOrEqual(0);

  // It is the end of the page, after the last task.
  const last = await page.getByRole("button", { name: "Errand 30", exact: true }).boundingBox();
  const start = await footer(page).boundingBox();
  expect(start?.y).toBeGreaterThanOrEqual((last?.y ?? Infinity) + (last?.height ?? 0));
});

test("the last task scrolls clear of the add box when the version cannot be loaded", async ({ horizon, phone }) => {
  await horizon.addNow(...Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`));
  const page = await phone();
  await page.route("**/api/health", (route) => route.abort());
  await page.reload();
  const last = page.getByRole("button", { name: "Errand 30", exact: true });
  await expect(last).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const box = page.getByLabel("Add a task to Next").locator("..");
  const gap = async () => {
    const [task, add] = [await last.boundingBox(), await box.boundingBox()];
    return (add?.y ?? 0) - ((task?.y ?? Infinity) + (task?.height ?? 0));
  };
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  await expect(footer(page)).toHaveText("");
});

/** Where the words end, without the space kept free below them. */
function bottomOfText(element: Element): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().bottom;
}
