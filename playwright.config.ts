import { defineConfig, devices } from "@playwright/test";
import { E2E_ENV, E2E_PORTS } from "./tests/e2e/env";

/**
 * End-to-end tests run the real production build against a local, in-memory Postgres that
 * speaks Neon's HTTP protocol (tests/support/neon-server.ts). The AI runs in mock mode and
 * photo storage is off, so no network services, secrets or production data are involved.
 */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false, // the tests share one database
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORTS.app}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node tests/e2e/start-db.ts",
      url: `http://127.0.0.1:${E2E_PORTS.db}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      // Build + start in one command so the build also sees only the test environment.
      command: `npm run build && npx next start -p ${E2E_PORTS.app} -H 127.0.0.1`,
      url: `http://127.0.0.1:${E2E_PORTS.app}/login`,
      env: E2E_ENV,
      reuseExistingServer: false,
      timeout: 300_000,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
