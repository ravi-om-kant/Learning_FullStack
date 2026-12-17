# Session bootstrap: why `isBootstrapped` exists

Notes for `src/store/slices/authSlice.ts`.

---

## 1. The problem

The access token lives in Redux memory only (never `localStorage`, to protect it from XSS). Memory is wiped on every page load or reload. So at startup:

```
accessToken = null
```

But `null` has two possible meanings:

| Meaning | Reality |
|---|---|
| "The user is logged out" | No session exists |
| "I haven't checked yet" | A valid refresh cookie may exist, and we haven't asked the server |

A single token check cannot tell these apart. If a route guard treats `null` as "logged out", it redirects a logged-in user to `/login` on every reload.

## 2. The fix: one extra flag

`isBootstrapped` answers one question: **has the startup session check finished?**

- `false`: still checking. Don't decide anything yet.
- `true`: the check is done, success or failure. Now the token can be trusted.

It is NOT "is someone logged in". It is "did we finish asking". That distinction explains most of the rules below.

## 3. The three states

| `isBootstrapped` | `accessToken` | Meaning | Guard action |
|---|---|---|---|
| `false` | `null` | Checking, unknown | Show a loading state |
| `true` | has a value | Logged in | Render the page |
| `true` | `null` | Logged out | Redirect to `/login` |

`false` with a token never occurs: a token only arrives from the check, and the check sets the flag.

Two booleans (the flag and the token) express three states. An alternative is one status field (`"unknown" | "authenticated" | "anonymous"`). Both are valid. The flag version is simpler when the token already exists.

## 4. Who changes the flag, and when

| Action | Effect on `isBootstrapped` |
|---|---|
| App starts | `false` (initial state) |
| Restore finishes (success OR failure) | `setBootstrapped()` sets `true` |
| Login succeeds | stays `true` (already checked at startup) |
| Logout / `clearAuth` | must stay `true` |

Rule: `setBootstrapped()` runs after the restore attempt ends, in both outcomes. If it only ran on success, a logged-out visitor would see a spinner forever.

## 5. Scenarios

**A. First visit, never logged in (no cookie).**
1. Flag `false`, token `null`: guard shows a spinner.
2. Restore calls refresh and gets 401. No token is stored.
3. `setBootstrapped()` runs: flag `true`, token `null`.
4. Guard redirects a protected URL to `/login`.

**B. Reload while logged in (valid refresh cookie).**
1. Flag `false`, token `null`: spinner (without the flag, the guard would redirect to `/login` here, which is the bug).
2. Refresh succeeds: `setAccessToken(token)`.
3. `setBootstrapped()`: flag `true`, token set.
4. Guard renders the page. The user never sees `/login`.

**C. Reload with an expired refresh cookie.**
Same as A: refresh fails, flag becomes `true`, token stays `null`, redirect to `/login`.

**D. Login from the login page.**
Flag is already `true` from startup. `setCredentials` stores the user and token. Guards allow the page.

**E. Normal logout.**
`clearAuth` empties the user and token. The flag must stay `true`.
- Bug if `clearAuth` returns plain `initialState`: the flag resets to `false`, the app looks like it is "checking" again, and guards show a spinner forever.
- Fix: return `{ ...initialState, isBootstrapped: true }`.

**F. Access token expires mid-session.**
The Axios interceptor refreshes it (single-flight) and `setAccessToken` stores the new one. The flag is untouched. If the refresh fails, `onLogout` runs `clearAuth` and redirects to `/login`.

**G. Slow network on startup.**
The refresh request takes 3 seconds. The flag stays `false` the whole time, so the guard shows a spinner instead of a wrong redirect. Consider a timeout so a dead network does not spin forever.

**H. Restore request errors (server down).**
Treat it like a failed restore: call `setBootstrapped()` anyway. Otherwise the UI hangs. Decide separately whether to show a "server unavailable" message.

**I. Two tabs.**
Each tab has its own memory, so each tab bootstraps on its own using the shared cookie. Logging out in one tab does not clear the other unless you add cross-tab sync (a later task).

## 6. Why not other approaches?

| Approach | Problem |
|---|---|
| Check only `accessToken !== null` | Cannot tell "unknown" from "logged out"; redirects on every reload |
| Store the token in `localStorage` | Any script (XSS) can read it; the plan forbids it |
| Persist Redux with `redux-persist` | Same XSS risk, and stale tokens |
| Render the app immediately and fix up later | Flash of the login page, plus wasted failing requests |

## 7. Code reference

```ts
interface AuthState {
  user: User | null;
  accessToken: string | null;
  isBootstrapped: boolean;
}

clearAuth() {
  return { ...initialState, isBootstrapped: true };
},

export const selectIsBootstrapped = (state: AuthRootState) =>
  state.auth.isBootstrapped;
```

Guard logic, in words:
1. `isBootstrapped` false: render a loading state.
2. `isBootstrapped` true and a token exists: render `<Outlet />`.
3. Otherwise: redirect to `/login`, remembering the page the user wanted.

## 8. Check yourself

- Why is "logged out" different from "haven't checked yet"?
- What would `clearAuth` do to the guard if it returned `initialState` unchanged?
- Why must `setBootstrapped()` run when the restore fails?
- Which of the three states can never occur, and why?
