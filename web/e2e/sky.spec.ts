import { expect, test } from "./horizon.ts";

test("the header goes from the sun to the moon as the day ends", async ({ horizon, desktop }) => {
  const page = await desktop();
  const [sun, moon] = [page.locator(".logo .sun"), page.locator(".logo .moon")];
  await expect(sun).toBeVisible();
  await expect(moon).toHaveCount(0);

  horizon.setClock("2027-03-03T23:00:00Z");
  // The page looks at the clock again when the owner comes back to it.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(moon).toBeVisible();
  await expect(sun).toHaveCount(0);
});
