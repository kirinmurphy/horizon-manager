import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: "list",
  use: {
    actionTimeout: 5_000,
    screenshot: "only-on-failure",
    // Set this to use a Chromium that is already on the machine instead of
    // the one `npx playwright install chromium` downloads.
    launchOptions: { executablePath: process.env.HORIZON_E2E_CHROMIUM || undefined },
  },
});
