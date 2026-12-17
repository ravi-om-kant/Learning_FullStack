# Concepts in `src/api/endpoints/auth.api.ts`

Basic to advanced. Each concept has a JavaScript/TypeScript reference, the place it appears in the file, and a short explanation.

---

## Basic

### 1. ES module imports and `import type`
```ts
import { baseApi } from "../baseApi";           // a value: exists at runtime
import type { LoginRequest } from "@/types/auth.types"; // a type: erased at compile time
```
- **Why it matters:** `import type` adds nothing to the bundle. Use it for interfaces and type aliases. `verbatimModuleSyntax` in our `tsconfig` requires it.
- **File:** lines 1-3.
- **Reference:** TypeScript handbook, "Type-Only Imports and Exports".

### 2. Path alias `@/`
- `@/` maps to `src/`, so `@/store/slices/authSlice` works from any depth.
- **File:** lines 2-3.
- **Reference:** `tsconfig.app.json` `paths` and `vite.config.ts` `resolve.alias`.

### 3. Functions as values
```ts
endpoints: (builder) => ({ ... })
```
The `endpoints` option is a function that receives a `builder` and returns an object. RTK Query calls it once and reads what comes back.
- **File:** line 6.
- **Reference:** MDN, "Functions" (first-class functions).

### 3b. `baseApi.injectEndpoints` (line 5)
```ts
export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({ ... }),
});
```
- **What it does:** `baseApi` is one shared API slice, created once with `createApi`. `injectEndpoints` adds endpoints to that same slice from another file. It returns the same API object, typed with the new hooks.
- **Why it exists:** each feature (auth, products, orders) owns its endpoints in its own file, and nobody edits one giant file. This is the RTK Query version of splitting a module by feature.
- **Gotcha:** the file must be imported somewhere that runs at startup. If nothing imports `auth.api.ts`, its endpoints and hooks never exist, and you get an error like "hook is not a function" at runtime.
- **Reference:** Redux Toolkit docs, `injectEndpoints`: https://redux-toolkit.js.org/rtk-query/api/created-api/injectEndpoints
- **Also read:** `createApi`: https://redux-toolkit.js.org/rtk-query/api/createApi

**Concepts to check:**
1. What does `createApi` create that `injectEndpoints` then extends?
2. Why would one big `createApi` call in one file be harder to maintain than several `injectEndpoints` calls?
3. What happens to `useLoginMutation` if `auth.api.ts` is never imported?

### 4. Destructuring
```ts
async onQueryStarted(_arg, { dispatch, queryFulfilled }) { ... }
const { data } = await queryFulfilled;
```
- Pulls named fields out of an object. The second parameter is an object with several fields, and `data` is one field of the result.
- The underscore in `_arg` is a convention for an unused parameter.
- **Reference:** MDN, "Destructuring assignment".

---

## Intermediate

### 5. Generics
```ts
builder.mutation<LoginResponse, LoginRequest>({ ... })
```
- The first type is the response, the second is the argument. The compiler checks `query(body)` against `LoginRequest`, and the hook's result against `LoginResponse`.
- **File:** lines 7, 22.
- **Reference:** TypeScript handbook, "Generics".

### 6. Mutation vs query
- **Query:** reads data (GET). The hook runs automatically and caches the result.
- **Mutation:** writes data (POST, PUT, DELETE). The hook returns a trigger function that you call yourself.
- **File:** `login` and `logout` are both mutations.

### 7. Declarative request descriptions
```ts
query: (body) => ({ url: "/auth/login", method: "POST", data: body }),
```
The `query` function returns a description. It doesn't send anything. The base query (`axiosBaseQuery`) sends it through Axios, so the request and response interceptors still run.
- **File:** line 8.
- **Why it matters:** the endpoint stays free of HTTP details and is easy to test.

### 8. `transformResponse`
```ts
transformResponse: (res: { data: LoginResponse }) => res.data,
```
A pure function that maps the raw response before it's cached. It unwraps the backend's `{ data: ... }` envelope.
- **File:** line 10.
- **Reference:** MDN, "Array/Object" transformations; the pattern is just a function that returns a new value.

### 9. Lifecycle hooks and `queryFulfilled`
```ts
async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
  const { data } = await queryFulfilled;
}
```
- `onQueryStarted` runs when the request begins.
- `queryFulfilled` is a promise. It resolves with `{ data }` on success and rejects on failure.
- **File:** lines 12-19, 24-32.
- **Reference:** RTK Query docs, "Streaming and lifecycle".

### 10. `try` / `catch` and deliberate swallowing
```ts
try { ... } catch { // nothing }
```
- An empty `catch` hides the error from this function. That's acceptable here because the component sees it through the mutation's `isError`.
- **File:** lines 13-18.
- **Rule of thumb:** only swallow an error when another layer handles it, and say so in a comment.

### 11. `try` / `finally`
```ts
try { await queryFulfilled; }
finally { dispatch(clearAuth()); dispatch(...resetApiState()); }
```
- `finally` runs whether the request succeeded or failed. The error still propagates to the caller, because there's no `catch`.
- **File:** lines 25-31.
- **Why:** logout must clear the session even when the server call fails, so the user is never stuck "logged in".

### 12. Action creators and `dispatch`
```ts
dispatch(setCredentials({ user: data.user, accessToken: data.accessToken }));
```
- `setCredentials` is an action creator generated by `createSlice`. It returns `{ type, payload }`. `dispatch` sends it to the store.
- **File:** lines 15, 29.
- **Reference:** Redux Toolkit, "createSlice".

### 13. Cache reset
```ts
dispatch(baseApi.util.resetApiState());
```
Clears all cached RTK Query data, so the next user doesn't see the previous user's orders or cart.
- **File:** line 30.

### 14. Generated hooks
```ts
export const { useLoginMutation, useLogoutMutation } = authApi;
```
RTK Query builds hooks named `use` + endpoint name + `Query` or `Mutation`. The mutation hook returns `[trigger, result]`.
- **File:** line 37.

---

## Advanced

### 15. Side effects in the endpoint vs the component
The store update lives in `onQueryStarted`, so every caller of `useLoginMutation` gets the session saved. If it lived in the component, one forgotten call site would leave the store wrong.
- **Trade-off:** the endpoint now has a side effect, so tests must check the store as well as the response.

### 16. Dependency direction and circular imports
- `auth.api.ts` imports `authSlice` (a value).
- `baseApi` must never import the store. The store imports `baseApi`.
- If `baseApi` imported the store, the two would import each other, and some values would be `undefined` at load time.
- **Question to answer:** why is `resetApiState` safe here, but the reverse import would break?

### 17. Ordering of side effects on logout
`clearAuth()` runs before `resetApiState()`. Ask what would happen if the cache were reset first and a component re-rendered in between.

### 18. Server-side logout and token revocation
The client clears its state, but the refresh token cookie is only invalidated if the backend revokes it. Check that `/auth/logout` deletes the refresh token row and clears the cookie.

### 19. Security model
- Access token: kept in Redux memory only. It's lost on refresh, which is why session restore is needed.
- Refresh token: HttpOnly cookie, not readable by JavaScript, so XSS can't steal it.
- **Question:** why must `clearAuth` run on every logout path, including the failed one?

### 20. Type contract with the backend
`LoginResponse` must match the backend's response shape. If the backend adds a field and the type doesn't, the compiler won't warn you. Consider where a single source of truth for these types should live.

---

## Check yourself

- What does `import type` remove from the output?
- Why does the `query` function not call Axios directly?
- Why is `finally` used for logout but `catch` for login?
- What breaks if `resetApiState` runs before `clearAuth`?
- Where would you check that `LoginResponse` matches the backend?
