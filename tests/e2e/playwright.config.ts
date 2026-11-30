import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright configuration for custom-benchmark-eval end-to-end tests.
 *
 * baseURL is taken from PLAYWRIGHT_BASE_URL and defaults to the Vite dev
 * server (http://localhost:5173).
 */
export default defineConfig({
  testDir: "./",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
