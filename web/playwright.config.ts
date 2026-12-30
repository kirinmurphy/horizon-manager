import { defineConfig } from "@playwright/test";

const ci = Boolean(process.env.CI);
// Chromium unless this names another, such as webkit, the engine of the iPhone.
const browserName = (process.env.HORIZON_E2E_BROWSER || "chromium") as "chromium" | "webkit";

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  forbidOnly: ci,
  // On GitHub each failure is also shown on the line that failed.
  reporter: ci ? [["list"], ["github"]] : "list",
  use: {
    browserName,
    actionTimeout: 5_000,
    screenshot: "only-on-failure",
    trace: ci ? "retain-on-failure" : "off",
    // Set this to use a Chromium that is already on the machine instead of
    // the one `npx playwright install chromium` downloads.
    launchOptions: { executablePath: (browserName === "chromium" && process.env.HORIZON_E2E_CHROMIUM) || undefined },
  },
});
