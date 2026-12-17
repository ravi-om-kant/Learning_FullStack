# Playwright - How It Works (beginner guide, ShopWave)

> Written for someone new to Playwright. Read it with the real files open:
> `playwright.config.ts`, `e2e/helpers/auth.ts`, `e2e/auth.spec.ts`, `e2e/session-watch.spec.ts`.
> Short definitions live in `playwright-test-case-notes.md`. This file explains **how it works and why the code is shaped this way**.
> Official docs: https://playwright.dev/docs/intro

---

## 1. The one idea that explains everything: two worlds

```
 NODE (your test file)                         BROWSER (your React app)
 ---------------------                         ------------------------
 test("...", async ({ page }) => {   <--->     window, document, React, Redux store
    await page.click(...)            commands  localStorage, cookies
 })                                  & results
```

- Your **test code runs in Node**. It never runs inside the page.
- The **app runs in a real browser** that Playwright started and controls.
- They talk through a protocol (Chromium's DevTools protocol). Each `await page.something()` sends one command and waits for the answer.

Consequences you will meet again and again:

| Situation | Why |
|---|---|
| You cannot just `import { store }` in a test | The store lives in the browser's memory, not in Node |
| `page.evaluate(fn)` exists | It is the bridge: `fn` is sent to the browser, runs there, and the **returned value** (must be plain JSON) comes back |
| A variable from the test is "undefined" inside `evaluate` | The function is serialised. Variables are not shared. Pass them as the 2nd argument |
| Everything is `async` / `await` | Every command is a network-style round trip. This is plain JavaScript Promise behaviour |

JavaScript reference: `evaluate` is like sending a function's source text over `postMessage`. Closures do **not** survive the trip, which is the same reason a function sent to a Web Worker cannot see your local variables.

## 2. Life of a test run

```
npx playwright test
   |
   1. loads playwright.config.ts            (Node)
   2. webServer: starts backend + frontend  (waits until /ready and :5173 answer)
   3. starts worker processes               (parallel, one per CPU by default)
   4. per TEST: opens a NEW browser context (like a fresh incognito profile) + a new page
   5. runs your test function
   6. test function ENDS  ->  context and page are CLOSED   <-- why your window vanished
   7. writes the report (playwright-report/), keeps trace/screenshot only for failures
```

- **Browser** = the program (Chromium). **Context** = one isolated profile (cookies, storage). **Page** = one tab.
- A fresh context per test is why tests cannot affect each other.
- Step 6 answers "why did it close right after login": the test had nothing left to do. To keep it open, the test must still be running (see section 8).

## 3. The three timeouts (a very common confusion)

| Timeout | Default | Applies to | Change it |
|---|---|---|---|
| **Test** | 30 s | the whole test function | `test.setTimeout(ms)` |
| **Expect** | 5 s | each `await expect(...)` retry window | `expect(x, { timeout })` or config `expect.timeout` |
| **Action / navigation** | no limit for actions unless set; navigation has its own | `click`, `fill`, `goto` | config `use.actionTimeout` |

A test that waits on purpose (like the session watch) must raise the **test** timeout, or it dies at 30 s.

## 4. Locators, auto-wait, and web-first assertions

**Locator** = a description of *how to find* an element, resolved again at every use (not a stored element). Preferred order:

| Use | Example | Why |
|---|---|---|
| Role | `page.getByRole('button', { name: 'Sign in' })` | Matches what a user and a screen reader perceive |
| Label | `page.getByLabel('Email')` | Matches a form field by its `<label>` |
| Text | `page.getByText('Invalid email or password.')` | For plain content |
| Test id | `page.getByTestId('...')` | Last resort, needs `data-testid` in the app |
| CSS / XPath | `page.locator('.btn-primary')` | Avoid: breaks when styling changes |

Two safety features:

- **Auto-wait (actionability):** before `click()` or `fill()`, Playwright waits until the element is attached, visible, stable (not animating), enabled and not covered. You rarely need to wait by hand.
- **Strictness:** if a locator matches **more than one** element, an action throws "strict mode violation" instead of clicking a random one. Fix it by making the locator more specific.

**Web-first assertions** retry until they pass or time out:

```ts
await expect(page.getByRole('alert')).toHaveText('Invalid email or password.'); // retries for up to 5 s
```

vs. the flaky way: `expect(await el.isVisible()).toBe(true)` checks **once**, right now.

`expect.poll(fn)` is the same retry idea for **any** value, not only page elements (we use it to wait for the Redux state to be set).

JavaScript reference: `expect(...).toHaveText` retrying is like a `setInterval` that re-checks a condition and clears itself on success or timeout.

## 5. Reading the Redux state from a test

Problem: the store is a variable inside your bundle, and Redux DevTools is a browser extension that Playwright's Chromium does not have.

Solution used here (`src/store/index.ts`):

```ts
if (import.meta.env.DEV) {
  Object.assign(window, { __store: store });
}
```

- `import.meta.env.DEV` is `true` only on the Vite dev server. In a production build Vite replaces it with `false` and removes the block. **Verified:** a production build into a temp folder has 0 occurrences of `__store`.
- Why this matters for security: the store holds the access token. If it were on `window` in production, any injected script (XSS) could read it.
- In the test, `readAuth(page)` runs `page.evaluate(...)`, reads `window.__store.getState().auth`, and returns a **safe summary**:
  `{ hasToken, hasUser, role, email }`. It never returns the token itself, because values returned from `evaluate` are saved inside traces and reports.

The alternative is a **black-box** test (assert only what the user sees). That is better in principle, but ShopWave's Home page is a stub and nothing on screen shows "logged in" yet, so the store hook is the practical choice for now. When the Navbar shows the user's name, prefer asserting that.

## 6. Walkthrough of `e2e/auth.spec.ts`

| Test | What it proves | Key lines |
|---|---|---|
| wrong password | A 401 shows the message from `Login.tsx` and no session exists | `getByRole('alert')` (Login renders `role="alert"`), `readAuth` shows no token |
| admin / customer logs in | Landing URL is `/` and Redux holds token + user + the right role | `toHaveURL('/')`, `expect.poll(() => readAuth(page)).toMatchObject({...})`. Generated from a list with a `for` loop, one test per role |
| logged-out user opens `/account/orders` | `ProtectedRoute` redirects to `/login` | `page.goto` with no login |
| `test.fixme` return to the wanted page | Documents a gap: `ProtectedRoute` does not pass `state={{ from }}` | Not run. Remove `.fixme` when the guard is fixed |

`test.fixme` vs `test.skip`: both do not run. `fixme` means "this is a known bug or missing feature I intend to fix", and it is shown in the report.

## 7. Why `page.goto()` after login is a trap

`page.goto()` is a **full page load**. A full load throws away JavaScript memory, and your access token lives only in memory. Until the session-restore step exists (refresh + `/users/me` on app start), a reload logs you out, so a test that logs in and then does `page.goto('/account/orders')` will be redirected to `/login`.

That is not a Playwright problem, it is the missing feature. Use the "reload keeps me logged in" test as the acceptance test for that feature.

## 8. Keeping the browser open: `e2e/session-watch.spec.ts`

Goal: log in, keep the window open 5 to 10 minutes, and prove the auth state is never cleared.

How it works:

1. Log in and wait until Redux really has a token and a user.
2. `startAuthRecorder(page)` runs inside the browser: it calls `store.subscribe(...)`, which fires on **every** dispatched action, and logs each change of `{hasToken, hasUser}`.
3. `page.on('load', ...)` counts full page loads (a reload would wipe the token).
4. A `while` loop waits `E2E_WATCH_INTERVAL_SECONDS`, reads the state, and asserts: token present, user present, 0 reloads.
5. At the end, it checks that **every recorded state** was "logged in".

Why both polling **and** the recorder? Polling every 15 s can miss a state that was cleared and restored between two checks. The recorder sees every change.

Run it:

```bash
npm run test:e2e:watch        # 10 minutes, values from .env.e2e.watch
```

- It is skipped in the normal `npm run test:e2e` (no `E2E_WATCH_MINUTES` there).
- Shell values win over the file, so a quick trial is: `E2E_WATCH_MINUTES=0.5 E2E_WATCH_INTERVAL_SECONDS=10 npm run test:e2e:watch` in Git Bash.
- `waitForTimeout` is normally discouraged (wait for a condition instead). Here, time itself is what is under test.
- The backend access token lives 15 minutes (`ACCESS_TOKEN_TTL_SECONDS=900`), so a 5 to 10 minute watch must stay logged in with no refresh.

**What the trial showed (2026-12-17, 30 s run):** state stayed `hasToken=true, role=ADMIN, loads=0`, and the recorder held exactly one state. A separate temporary test confirmed the helpers do notice a reload (`hasToken:false`, empty recorder).

## 9. Ways to look at a test while it runs

| Tool | Command | Use it for |
|---|---|---|
| UI mode | `npm run test:e2e:ui` | Best for learning: run a test, click a step, see the page at that step |
| Headed | already on (`headless: false`) | See the real window |
| Debug | `npx playwright test --debug` | Inspector, step by step, no timeouts |
| Pause | `await page.pause()` in a test | Stop at one line and look around, then Resume |
| Trace | kept on failure; `npx playwright show-trace <trace.zip>` | Replays a failed run with DOM, network and console |
| Report | `npm run test:e2e:report` | HTML summary of the last run |

## 10. Map of this project's E2E files

| File | Role |
|---|---|
| `playwright.config.ts` | Where tests are, base URL, servers to start, browser projects, trace/screenshot rules |
| `.env.e2e.local` (git-ignored) | URLs and test accounts, loaded by the config |
| `.env.e2e.watch` | Minutes and interval for the watch test only |
| `e2e/smoke.spec.ts` | Checks the setup itself (backend ready, login page renders) |
| `e2e/helpers/auth.ts` | `accounts`, `submitLogin`, `readAuth`, `startAuthRecorder`, `readAuthLog` |
| `e2e/auth.spec.ts` | Login and route-guard tests |
| `e2e/session-watch.spec.ts` | Long "state stays present" test |
| `e2e/example.spec.ts` | Playwright's own sample (tests playwright.dev). Safe to delete |

## 11. Reading common errors

| Message | Meaning | Fix |
|---|---|---|
| `strict mode violation: ... resolved to 2 elements` | Locator is too broad | Add a role, name or scope |
| `Timeout 5000ms exceeded` on `expect` | The condition never became true within 5 s | Check the real page in UI mode. Is the text different? Is the request failing? |
| `Test timeout of 30000ms exceeded` | The whole test took too long | `test.setTimeout`, or find the slow step |
| `window.__store is missing` | App not in dev mode, or page not loaded yet | Use `npm run dev`, not `preview` |
| `Missing E2E_ADMIN_EMAIL` | `.env.e2e.local` incomplete | Copy from `.env.e2e.example` |
| `DevTools remote debugging is disallowed by the system admin` | Edge blocked by company policy | Use the bundled Chromium for now |
| `Error: http://localhost:5173 is already used` | Another Vite instance on another port | Stop it, or reuse (config does `reuseExistingServer`) |

## 12. Exercises (try these before asking)

1. In `auth.spec.ts`, change the expected error text to something wrong. Run in UI mode. What does the failure show you?
2. Add a test: a customer logs in, then opens `/admin` by **clicking** (no link exists yet, so think about what you would need), and ends up on `/`.
3. Which assertion would you add to the watch test so that a silent token **refresh** (new token string, same user) is also detected? Hint: what must the helper return, and what must it never return?
4. Why does the wrong-password test also call `readAuth`? What bug could it catch that the error message alone would not?
5. Make `ProtectedRoute` pass `state={{ from: location.pathname }}`, then remove `.fixme`. Does it pass?

## 13. Security notes

- Test accounts are local seed users, stored in `.env.e2e.local` (ignored by git).
- Never put real credentials in test files or committed env files.
- Never return tokens from `page.evaluate`. They end up in traces.
- `window.__store` is development only. Keep the `import.meta.env.DEV` guard.
- `storageState` files (saved logins) contain cookies. If you add one later, keep it under `playwright/.auth/` (git-ignored).
