# Interview Questions: Session bootstrap and route guards

## Concepts

1. **Why can't you treat `accessToken === null` as "logged out" on page load?**
   Memory is wiped on reload, so `null` can also mean "not restored yet". A valid refresh cookie may exist.

2. **Why store the access token in memory and the refresh token in an HttpOnly cookie?**
   Memory is not reachable from `localStorage` scraping, and HttpOnly cookies cannot be read by JavaScript, which limits XSS damage.

3. **What is a tri-state value, and how can two booleans model it?**
   A value with three meaningful states. Two booleans give four combinations; one is impossible, leaving three.

4. **What is a flash of the login page, and how do you prevent it?**
   Redirecting before the session check ends. Prevent it by waiting for a "bootstrapped" signal.

5. **What goes wrong if a flag that means "check finished" is reset on logout?**
   The app looks like it is checking again, and guards spin forever.

## Project level

6. **Walk through what happens on a reload for a logged-in user.**
   Flag false and spinner, refresh with the cookie, store the token, set the flag, render the page.

7. **When must `setBootstrapped()` be dispatched, and why in both success and failure?**
   After the attempt ends. If only on success, logged-out visitors hang on the spinner.

8. **What should `clearAuth` return, and why not plain `initialState`?**
   Empty user and token with `isBootstrapped` still `true`.

9. **How would the guard handle a request that never completes?**
   Add a timeout to the restore call, then mark bootstrapped and treat it as logged out or show an error.

10. **Compare the two-boolean design with a single status union. When would you pick each?**
    Union reads clearly and scales to more states; booleans are simpler when the token already carries one signal.

11. **How would you keep multiple tabs in sync on logout?**
    `BroadcastChannel` or the `storage` event to notify other tabs, which then dispatch `clearAuth`.

12. **How does single-flight refresh interact with the startup restore?**
    Reuse the same shared refresh promise, so a request that fails at the same time does not start a second refresh.

13. **Why does the restore belong at app start and not inside each guard?**
    One check, one source of truth. Guards only read state; they do not make network calls.
