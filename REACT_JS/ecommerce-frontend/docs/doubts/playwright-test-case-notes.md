# Playwright Test Case - Notes

> Doubt asked: "What is a Playwright test case?"
> Official docs: https://playwright.dev/docs/intro

---

## 1. What is Playwright?

A tool (made by Microsoft) that drives a **real browser** (Chromium, Firefox, WebKit) from code.
It lets you write **end-to-end (E2E) tests**: the test behaves like a user and checks what the user sees.

## 2. What is a test case?

One `test("name", async ({ page }) => { ... })` block. It has three parts:

| Part | Meaning | Example |
|---|---|---|
| Arrange | Get the app into a starting state | `page.goto("/login")` |
| Act | Do what a user does | `fill`, `click` |
| Assert | Check the visible result | `expect(...).toBeVisible()` |

### Example (ShopWave Login, wrong password)

```ts
import { test, expect } from "@playwright/test";

test("shows an error for a wrong password", async ({ page }) => {
  await page.goto("http://localhost:5173/login");

  await page.getByLabel("Email").fill("admin@shopwave.test");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: /sign in/i }).click();

  await expect(page.getByText("Invalid email or password.")).toBeVisible();
});
```

The label and button text must match the real UI.

## 3. Key terms

| Term | Meaning |
|---|---|
| **Locator** | How Playwright finds an element (`getByRole`, `getByLabel`, `getByText`). Prefer these over CSS classes because they match what a user sees and survive restyling. |
| **Auto-wait** | Playwright waits until an element is visible and enabled before acting. Avoid fixed `sleep`/`waitForTimeout`. |
| **Web-first assertion** | `await expect(locator).toBeVisible()` retries until it passes or times out. A plain `expect(await locator.isVisible())` checks once and is flaky. |
| **Fixture** | Setup injected into a test, for example `page`, `context`, `request`. |
| **Browser context** | An isolated browser profile (own cookies and storage). Each test gets a fresh one, so tests do not leak state into each other. |
| **`playwright.config.ts`** | Base URL, browsers, retries, and `webServer` (starts Vite before the tests). |
| **Trace viewer** | A recorded timeline (DOM snapshots, network, console) of a failed run. |

## 4. How it differs from other tests (JavaScript reference)

| Type | Tool | Scope |
|---|---|---|
| Unit | Vitest | One function or reducer, for example `clearAuth()` |
| Component | Vitest + Testing Library | One component in a simulated DOM (jsdom) |
| E2E | Playwright | Whole app, real browser, real backend |

Every Playwright call that talks to the browser is async. That is the same `async/await` and Promise behaviour as in JavaScript, so a missing `await` means the step is not waited for and the test is flaky.

## 5. Why it matters for ShopWave auth

The access token lives only in Redux memory, and the refresh token is an HttpOnly cookie. This is hard to verify by hand and easy to verify in E2E:

1. Login works, and the user lands on `from` (the page they were trying to open).
2. After login and `page.reload()`, the user is still logged in (session restore and `isBootstrapped`).
3. A logged-out user who opens a protected route is redirected to `/login`.
4. A `CUSTOMER` cannot open an admin route.
5. Logout clears the session, and the Back button does not show private data.

Test 2 will fail until the restore-session step is built. That failing test is the proof the feature is needed.

## 6. Setup outline (for later)

```bash
npm init playwright@latest
```

Minimal `playwright.config.ts` ideas:
- `use.baseURL: "http://localhost:5173"`
- `webServer: { command: "npm run dev", url: "http://localhost:5173", reuseExistingServer: true }`
- `retries` only in CI
- `trace: "on-first-retry"`

The backend (localhost:4000) must be running with the seed accounts.

## 7. Credentials in tests

- Read credentials from environment variables (for example `process.env.E2E_ADMIN_EMAIL`), not from source files.
- Keep them in an uncommitted `.env.e2e`.
- Prefer a dedicated test user and test database over real accounts.
- Log in once in a setup project and reuse `storageState`. Note that `storageState` saves cookies, so it holds the refresh cookie. Add that file to `.gitignore`.

## 8. Common mistakes

- Missing `await` before an action or assertion.
- Using `waitForTimeout(3000)` instead of a web-first assertion.
- Selecting by CSS class or by position instead of role or label.
- Tests that depend on each other's data or order.
- Testing against a shared database with changing data.

## 9. ShopWave configuration (code provided on request)

The generated config was changed for two servers (see `playwright.config.ts`):

| Setting | Generated | Now | Why |
|---|---|---|---|
| `use.baseURL` | `process.env.VITE_API_URL` | `http://localhost:5173` (env override `E2E_BASE_URL`) | `VITE_API_URL` is the API (`:4000/api/v1`), not the page. The Playwright config runs in Node and does not read Vite's `.env`, so it was also `undefined`. |
| `webServer` | commented out | array: backend `npm run dev` (waits on `/ready`) + frontend `npm run dev -- --port 5173 --strictPort` | Tests need both servers. `/ready` checks Postgres and Redis, `/health` only checks the process. `--strictPort` fails instead of silently moving to 5174, which would break `baseURL`. |
| `projects` | 5 browsers | `chromium` only | Each test ran 5 times. Edge and Chrome also need those browsers installed. |
| `trace` / `screenshot` | `on-first-retry` / none | `retain-on-failure` / `only-on-failure` | Locally `retries` is 0, so a trace on retry never happened. |
| `reporter` | `html` | `list` + `html` with `open: 'never'` | Terminal output, and the browser report does not pop up. |

Other changes:
- `tsconfig.node.json` `include` now has `playwright.config.ts` and `e2e`, so the editor knows Node's `process`.
- `package.json` scripts: `test:e2e`, `test:e2e:ui`, `test:e2e:report`.
- `e2e/smoke.spec.ts`: checks the backend `/ready` and that `/login` renders. It tests the setup, not business logic.

Things to remember:
- The backend `.env` has `RATE_LIMIT_SCALE=10` (dev only). Many login tests in a row can still hit rate limits, so reuse a saved login (`storageState`) later.
- `reuseExistingServer` is true locally (use the servers you already started) and false in CI (always start fresh).
- The backend directory is a relative path (`../../NODE_JS/ecommerce-backend`). Override it with `E2E_BACKEND_DIR` if the folders move.

## 10. Link to Postman

Postman CLI can wrap Playwright runs (`postman application test`) to capture the API traffic the tests make and check it against an API contract. This is optional and separate from writing the tests.
