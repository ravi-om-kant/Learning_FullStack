import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/**
 * Load E2E settings from `.env.e2e.local` (git-ignored). Template: `.env.e2e.example`.
 * Playwright's config runs in Node and does NOT read Vite's .env files, so we load this one ourselves.
 * `process.loadEnvFile` never overrides variables already set in the shell, so the shell wins.
 */
const E2E_ENV_FILE = ".env.e2e.local";
if (existsSync(E2E_ENV_FILE)) {
  process.loadEnvFile(E2E_ENV_FILE);
}

/**
 * ShopWave E2E configuration.
 * Docs: https://playwright.dev/docs/test-configuration
 *
 * Two servers are involved:
 *   - frontend (Vite)   -> http://localhost:5173   (what the browser opens)
 *   - backend  (Express) -> http://localhost:4000  (what the app calls via VITE_API_URL)
 *
 * Addresses come from `.env.e2e.local`, or from the shell, for example:
 *   E2E_BASE_URL=http://localhost:5174 npx playwright test
 */
const FRONTEND_URL = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const BACKEND_URL = process.env.E2E_API_ORIGIN ?? "http://localhost:4000";
const BACKEND_DIR =
  process.env.E2E_BACKEND_DIR ?? "../../NODE_JS/ecommerce-backend";

export default defineConfig({
  testDir: "./e2e",

  /* Tests are isolated (fresh browser context each), so files can run in parallel. */
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,

  /* 'list' prints progress in the terminal; the HTML report is written but not auto-opened. */
  reporter: [["list"], ["html", { open: "never" }]],

  use: {
    /* Lets tests write page.goto('/login'). This is the FRONTEND address, not VITE_API_URL. */
    baseURL: FRONTEND_URL,

    /* Keep evidence only when something fails. */
    trace: "retain-on-failure",
    screenshot: "only-on-failure",

    headless: false,
    launchOptions: { slowMo: 300 },
  },

  /**
   * Chromium is the default.
   * Edge is opt-in (E2E_EDGE=1): it drives the real Microsoft Edge installed on the machine.
   * On a managed Windows PC an admin policy can disable DevTools remote debugging and headless mode
   * for Edge, which makes Playwright unable to launch it. Keep it off by default so the normal run stays green.
   */
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    ...(process.env.E2E_EDGE
      ? [
          {
            name: "edge",
            use: { ...devices["Desktop Edge"], channel: "msedge" },
          },
        ]
      : []),
  ],

  /**
   * Start both servers before the tests, and reuse them if they are already running.
   * Playwright waits until each `url` answers with a success status.
   *
   * The backend needs PostgreSQL and Upstash Redis reachable (see its .env). That is why we wait
   * on /ready (database + redis check) and not /health (process only).
   */
  webServer: [
    {
      command: "npm run dev",
      cwd: BACKEND_DIR,
      url: `${BACKEND_URL}/ready`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "npm run dev -- --port 5173 --strictPort",
      url: FRONTEND_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
