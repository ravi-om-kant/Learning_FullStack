# Playwright / E2E Testing - Interview Questions (ShopWave level)

Related notes: `docs/doubts/playwright-test-case-notes.md`

---

## Basics

**1. What is a Playwright test case?**
One `test()` block that opens the app, does what a user does, and asserts a visible result (arrange, act, assert).

**2. Unit vs component vs E2E: where does Playwright fit?**
Unit tests check one function, component tests check one component in a simulated DOM, and E2E tests run the whole app in a real browser. Playwright is E2E.

**3. What is a locator? Which would you prefer and why?**
How Playwright finds elements. Prefer `getByRole` and `getByLabel` over CSS selectors, because they match what the user perceives and double as an accessibility check.

**4. What is auto-waiting?**
Before an action, Playwright waits until the element is attached, visible, stable and enabled. It removes most manual sleeps.

**5. What is a web-first assertion? Why is `expect(await el.isVisible()).toBe(true)` worse?**
`await expect(el).toBeVisible()` retries until it passes or times out. The second form checks once and is flaky.

**6. What happens if you forget `await` on `page.click()`?**
The promise is not awaited, so the next step runs too early or the test ends before the click completes. Same JavaScript async rule.

## Isolation and structure

**7. What is a browser context and why does each test get one?**
An isolated profile (cookies, storage). It prevents one test's login or data from leaking into another.

**8. What is a fixture?**
Setup that Playwright injects into a test (`page`, `context`, `request`). You can define your own, for example a logged-in `adminPage`.

**9. How do you avoid logging in through the UI in every test?**
Log in once in a setup step and save `storageState`, then reuse it. The file contains cookies, so it must be git-ignored.

**10. What does `webServer` in the config do?**
Starts your dev server before the tests and waits for the URL. `reuseExistingServer` avoids starting a second one locally.

## Reliability

**11. How do you deal with flaky tests?**
Use web-first assertions, role-based locators, isolated data, no fixed sleeps, and `retries` only in CI. Use traces to find the cause instead of just retrying.

**12. What is the Trace Viewer?**
A recorded timeline of a run (DOM snapshots, network calls, console). With `trace: "on-first-retry"` you get it only for failing tests.

**13. How do you test an API-dependent page without the real backend?**
Intercept with `page.route()` and return a fixture response. Use it for error and slow-network cases, and keep some tests against the real backend.

## Project-specific

**14. Which ShopWave flows would you cover with E2E first?**
Login (success and 401), session survives reload, protected route redirect with return-to-page, admin-only route as a customer, logout.

**15. How would you test that the session survives a reload when the access token is only in memory?**
Log in, call `page.reload()`, and assert the user-specific UI is still shown (not `/login`). This only passes if the app refreshes the token from the HttpOnly cookie and loads `/users/me` at startup.

**16. How would you test the token-expired path?**
Intercept an API call with `page.route()` to return 401 `TOKEN_EXPIRED` once, then assert the request is retried after a single `/auth/refresh` call. This checks the single-flight refresh.

**17. Can Playwright read the HttpOnly refresh cookie?**
Yes, through the browser context (`context.cookies()`), because it is outside page JavaScript. That is why test code and `storageState` files must be treated as sensitive.

**18. How do you handle credentials in tests?**
Environment variables from an uncommitted file, dedicated test users, a test database. Never hard-code real passwords or commit `storageState`.

**19. How does the dev-only demo credentials block affect E2E?**
It exists only under `import.meta.env.DEV`. Tests against a production build must not depend on it.

## Process

**20. Where would E2E run in CI, and what is the cost trade-off?**
After build, against a started app and backend, on pull requests for a small smoke set, and the full suite on merge or nightly. E2E is slower and costlier than unit tests, so keep the number of tests small and the flows critical.

**21. What is the test pyramid and where does E2E sit?**
Many unit tests, fewer component/integration tests, and a small number of E2E tests at the top.

## Added after the auth tests were written

**22. Test code runs in Node but the app runs in the browser. How do you read app state from a test?**
`page.evaluate(fn)`: `fn` is serialised, runs in the browser, and returns plain JSON to Node. Variables are not shared, so pass inputs as the second argument.

**23. How do you read Redux state in an E2E test, and what is the security risk?**
Expose the store on `window` only when `import.meta.env.DEV` is true, so the production build strips it. The store holds the access token, so exposing it in production would let any injected script read it. Better still, assert visible behaviour when the UI allows it.

**24. Why should a helper return `hasToken: boolean` and not the token?**
Values returned from `page.evaluate` are saved in traces and reports, so a secret would leak into test artifacts.

**25. Why did the browser close right after login, and how do you keep it open?**
A test's browser context closes when the test function ends. Keep the test running (a wait loop with a raised `test.setTimeout`), or use `page.pause()` or `--debug`.

**26. Polling every 15 seconds vs `store.subscribe`: when would polling miss a bug?**
If the state is cleared and restored between two checks. `subscribe` runs on every dispatched action, so the recorder sees every change.

**27. What does `expect.poll` do and when do you use it?**
It retries any async function until the matcher passes or times out. Use it for values that are not page elements, such as Redux state set by an async mutation.

**28. `test.fixme` vs `test.skip`?**
Both do not run. `fixme` marks a known bug or missing feature you intend to fix, and it shows in the report. `skip` is for conditions such as "not on this OS".

**29. Why does `page.goto()` after login log the user out in this app?**
`goto` is a full page load, which discards JavaScript memory. The access token lives only in memory, so without a session-restore step (refresh cookie, then `/users/me`) the user is logged out. The E2E test "reload keeps me logged in" is the acceptance test for that feature.

**30. How do you generate one test per role without copy-paste?**
Loop over a list of cases and call `test(...)` inside the loop. Each iteration registers a separate test with its own name.

**31. Three timeouts in Playwright?**
Test (30 s default), expect (5 s default), and action/navigation timeouts. A test that waits on purpose must raise the test timeout.

**32. Why does a fresh browser context per test matter?**
Isolated cookies and storage, so tests do not depend on each other's login or data, and can run in parallel.
