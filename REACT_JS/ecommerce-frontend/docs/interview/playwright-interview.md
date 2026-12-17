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
