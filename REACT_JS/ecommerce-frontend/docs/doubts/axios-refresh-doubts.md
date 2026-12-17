# Doubts and Answers (ShopWave frontend)

Every question raised in our sessions, with the answer I gave. Grouped by topic.

---

## A. Errors and tooling

### A1. "How can I fix this console error?" (`runtime.lastError`)
It comes from a browser extension, not from our code. Disable extensions one by one in an incognito window to find the one causing it.

### A2. "lucide-react: what is it and how do we use it?"
It's an icon library. Install is already done. Import icons as React components, e.g. `import { ShoppingCart } from "lucide-react"`, and use them as `<ShoppingCart className="h-4 w-4" />`.

### A3. "What is shadcn, how do I use it, and remove the default UI."
shadcn/ui is not a package you import from. It copies component source into `src/components/ui/`, where you own and edit the code. It's built on Radix primitives, styled with Tailwind, and uses `cva` for variants. The default demo UI was removed.

### A4. "Why is there no MUI? Which styling are we using?"
We use Tailwind CSS v4 (via `@tailwindcss/vite`) plus shadcn/ui components. MUI is not in the project, by choice, so the stack stays one styling system.

### A5. "How do I enable React DevTools and Redux DevTools?"
- Redux DevTools: `configureStore` turns it on automatically in development. You need the browser extension.
- React DevTools: install the browser extension. It shows the grey icon only when the page is loaded in a browser where the extension is allowed.

### A6. "React DevTools shows grey on localhost:5173."
In one browser it was blocked by managed-browser policy (a "Policy" badge appeared). It works in the other browser. This is a browser or IT policy issue, not an app bug.

---

## B. Routing and project structure

### B1. "Check my routes. What routes do I have to implement?"
I reviewed the route tree and listed the missing pages. The approach was to implement one route at a time, checking each against the plan.

### B2. "How should I proceed with protected routes?"
Use a layout route: `<Route element={<ProtectedRoute />}>` wrapping the child routes, with `<Outlet />` rendering the matched child. This keeps the guard in one place.

### B3. "What is `index.tsx` in the routes folder for?"
It holds the route configuration: the mapping from URL paths to page components and guards. It's a config file, not a page.

### B4. "Should I move BrowserRouter into index.tsx?"
Yes, into `main.tsx`, the app entry point. `BrowserRouter` has to wrap the whole app, and it was placed inside a `div` earlier, which broke `Link`s.

### B5. "Why do we use `@/` now instead of `./`?"
`@/` is an alias for `src/`, so imports work from any folder depth and don't break when files move. `./` is only for files in the same folder. The alias is set in `tsconfig.app.json` and `vite.config.ts`.

### B6. "Import all the components in the route elements."
Each route element points at a page component from `src/pages/`. For now each page is a stub function, created with the `rfce` snippet.

### B7. "Check the folder structure for Redux and what should I name things?"
Layout:
- `store/` with `index.ts`, `hooks.ts`, `slices/authSlice.ts`, `slices/cartUiSlice.ts`
- `api/` with `axiosClient.ts`, `axiosBaseQuery.ts`, `baseApi.ts`, `endpoints/*.api.ts`
- `hooks/useAuth.ts`, `types/`

### B8. "Why did you create `axiosBaseQuery` and the `endpoint` folder?"
- `axiosBaseQuery.ts` is an adapter. RTK Query expects a `baseQuery` function, and this one runs requests through the Axios client, so the interceptors (auth header, refresh) still apply.
- `endpoints/*.api.ts` holds each feature's endpoints, added to `baseApi` with `injectEndpoints`. This keeps one API slice, split across files.

### B9. "What is `axiosClient` for?"
It's one configured Axios instance: base URL, cookies enabled, request interceptor adding the token, response interceptor handling 401 with refresh. Every API call goes through it.

---

## C. State management decisions

### C1. "Should I use Redux or Zustand? Can I use Redux in this app?"
Yes. The decision: Redux Toolkit for client state and RTK Query for server state. Zustand + TanStack Query is documented in `PLAN.md` as the alternative. The team knows Redux, which was the deciding factor.

### C2. "Is this a learning project or production?"
Production. It goes to real users in real time, so the code and decisions follow production standards.

### C3. "For an e-commerce app, how should it be? What about future growth?"
Separate server data (products, orders: RTK Query) from client state (cart drawer, auth session: Redux slices). That split keeps growth manageable.

### C4. "How do we decide, and how do we think about server data vs client state?"
Ask: does this data live on the server and can it go stale? If yes, it's server state (RTK Query). If it only exists in the browser, it's client state (a slice).

### C5. "The app will reach 1 million users from one region. What should I do?"
Main points: single-flight token refresh (no refresh stampede), CDN for static assets, pagination on lists, caching (Redis on the backend), read replicas for the database, lazy-loaded routes, and monitoring.

### C6. "Why did you uninstall Zustand and TanStack?"
So the project has one state approach. Keeping both would mean two places for the same data and confusing decisions.

### C7. "Update PLAN.md keeping Zustand as an alternative."
Done. Redux is the choice, Zustand is recorded as the documented alternative with its trade-offs.

---

## D. Redux auth slice

### D1. "What naming convention and reducers should I use in authSlice?"
- Slice name: `"auth"`
- Reducers as verbs: `setCredentials`, `setAccessToken`, `clearAuth`
- Selectors as `selectX`: `selectCurrentUser`, `selectAccessToken`, `selectIsAuthenticated`, `selectIsAdmin`

### D2. "Explain selectors. Why are they created? What is `state`?"
A selector is a function that reads a value from the store. `state` is the whole Redux state object, typed as `AuthRootState`. The selector picks one field so components only re-render when that field changes.

### D3. "What is the difference between `useSelector` and `selectCurrentUser`?"
`selectCurrentUser` is the function that says which field to read. `useSelector` is the React hook that runs that function and subscribes the component. You pass the selector to `useSelector`.

### D4. "Why are selectors in the slice file and not inside reducers?"
Reducers change state and must be pure. Selectors only read. Putting a selector inside `reducers` makes it an action creator, which is wrong. Selectors go outside `createSlice`.

### D5. "Why is there a syntax error on `selectIsAdmin`?"
The selector was written inside the reducers object with broken syntax. It was moved outside `createSlice` and corrected.

### D6. "Is this what production code looks like?"
The corrected slice is production-style: typed state, typed payloads, selectors separate from reducers, no hardcoded values.

### D7. "Why are enums written as objects?"
`erasableSyntaxOnly` in `tsconfig` forbids native TypeScript `enum`. The alternative is a `const` object plus a type alias: `export const UserRole = {...} as const` and `export type UserRole = ...`.

### D8. "Create a type for User based on ecommerce-backend, and create enums."
Done. `src/types/user.types.ts` mirrors the backend user shape (without `passwordHash` and `avatarKey`, which the backend never sends). `src/types/enums.ts` has `UserRole` and `UserStatus`, matching the backend enums.

---

## E. Auth, token refresh and Axios

### E1. "Explain the response interceptor line by line."
Walked through line by line. Summary: on success pass through; on failure check for an expired token on a non-excluded endpoint that hasn't been retried; if yes, wait for the shared refresh, update the header, and resend the request; if the refresh fails, log out.

### E2. "Which concept is `refreshAccessToken` using? Is it closure?"
Yes, closure. It reads and writes module-level variables (`refreshPromise`, `handlers`) after the module has finished loading.

### E3. "What will be the output if `refreshPromise = null` runs in `finally`? Does returning `refreshPromise` conflict with it?"
No conflict. `return` runs before `finally`, so callers already hold the promise. Setting the variable to `null` only affects future calls.

### E4. "How does `refreshPromise` work with `.then` and `.finally`?"
`.then` maps the response to a token. `.finally` runs after either outcome and clears the variable so the next expiry can start a new refresh.

### E5. "Does `return` cause the logout?"
No. `catch` runs only when something inside `try` throws. A successful `return` skips `catch`. See the notes file for the example.

### E6. "The retry in the try block: what's the issue?"
The retry was inside `try`, so the code structure implied a failed retry would log out. I later corrected myself: in an `async` function `return promise` doesn't pass the rejection to `catch`, so the original code didn't have that bug. The structure is still clearer with the retry after the `try`.

### E7. "Why is the retry outside the try?"
So only a failed refresh triggers `onLogout()`. A failed retry should reach the caller without logging the user out.

### E8. "What does `getToken` do?"
It's a callback passed to `registerAuthHandlers`. It returns the current access token from the store, or `null`. The request interceptor calls it before every request.

### E9. "Why does the request interceptor overwrite the header on retry?"
The retry goes through `clientApi` again, so the request interceptor runs and sets the header from `getToken()`. That only gives the new token if the store has already been updated by `onRefreshed`.

### E10. "Why does the code fail after I pasted text into the file?"
A plain text line inside the function body (not in a comment) is invalid TypeScript. It was removed. Lesson: keep notes inside `//` or `/* */`.

---

## F. Next steps

### F1. "What is next?" / "What do I have to do?"
The current order: fix the retry structure (done), create `store/index.ts`, `store/hooks.ts`, `cartUiSlice.ts`, wire the Provider in `main.tsx`, call `registerAuthHandlers` once at startup, rename and fix `useAuth`, fix the route guards, restore the session on page load, then build `Login.tsx`.

### F2. "Check my file and tell me the issue."
Checked the interceptor. The logic was correct; the issue was pasted text on line 109.

---

## Check yourself

- Why does `return` not trigger the `catch` block?
- Why must `selectIsAdmin` live outside `reducers`?
- What breaks if `registerAuthHandlers` is never called?
