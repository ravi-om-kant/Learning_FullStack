# Interview Questions: Auth API layer (RTK Query + Redux + Axios)

Two groups. Part A covers concepts in general. Part B covers this project. Answers are short; the reasoning matters more than the wording.

---

## Part A: Concepts

1. **What is the difference between `import` and `import type`? Why does `verbatimModuleSyntax` matter?**
   Type-only imports are erased. Without `import type`, a type import may leave a runtime import behind or fail under strict module settings.

2. **What is a closure? Give an example from a module-level variable.**
   A function that keeps access to variables from the scope where it was defined. Module variables persist across calls, which is how single-flight refresh works.

3. **Explain `async`/`await` and what `await` does to control flow.**
   `await` pauses the function until the promise settles. On rejection it throws at that line, so `try`/`catch` can handle it.

4. **Does `return promise` inside `try` in an `async` function catch the promise's rejection?**
   No. You need `return await promise` (or a plain `await`) for the `catch` to see it.

5. **What does `finally` guarantee, and what happens to the error if there is no `catch`?**
   `finally` runs on success and failure. If there is no `catch`, the error propagates to the caller.

6. **What is a mutation vs a query? Which one caches its result?**
   A query reads and caches. A mutation writes and returns a trigger function.

7. **Why would you return a request description instead of calling `fetch` or `axios` directly?**
   It separates what to request from how to send it, so interceptors, retries and tests apply in one place.

8. **What is `transformResponse` for?**
   It maps the raw response before caching, for example unwrapping an envelope.

9. **How do generics help with API types?**
   They tie the argument type and the response type to the endpoint, so mistakes are caught at compile time.

10. **What is the difference between Redux state and RTK Query cache?**
    Redux state is client state the app owns. The RTK Query cache is server data with a lifecycle (fetch, cache, invalidate).

11. **Why must the access token not be stored in `localStorage`?**
    Any script on the page can read `localStorage`, so an XSS bug can steal the token.

12. **What is single-flight, and why does it matter?**
    One shared request for concurrent callers. Without it, many expired requests trigger many refreshes at once, which can revoke tokens.

---

## Part B: This project

13. **Walk through `auth.api.ts`. What happens from the moment `useLoginMutation` is called until the user is logged in?**
    The hook calls the endpoint's `query`. `axiosBaseQuery` sends it through Axios. On success, `transformResponse` unwraps the envelope, then `onQueryStarted` dispatches `setCredentials`.

14. **Why is the store update in `onQueryStarted` and not in the component?**
    Every caller gets the session saved. It's one place to get right.

15. **Why does logout use `finally`?**
    The session must be cleared even when the server call fails, so the user is never stuck logged in.

16. **What would go wrong if `resetApiState` were dispatched before `clearAuth`?**
    Discuss the order: a re-render in between could refetch with the old token, or a component could read the previous user's data.

17. **The refresh token is an HttpOnly cookie. How does the client use it, and what does the client never see?**
    The client sends it automatically with `withCredentials`. JavaScript can't read it, so the client never sees the value.

18. **After a page reload, the access token is gone. How does the app restore the session?**
    Call the refresh endpoint on startup, using the cookie, before the first route guard decides.

19. **How would you test `auth.api.ts`?**
    Mock the base query, check that the right request description is produced, and check the store after the mutation resolves.

20. **The login endpoint swallows errors in `catch`. What does the component see, and how would it show an error?**
    The mutation's error state (`isError`, `error`). The component reads it from the hook result.

21. **Where would you put a single source of truth for types shared with the backend?**
    A shared contract package or generated types from an OpenAPI spec, so the frontend and backend can't drift apart.

22. **How do you prevent a circular import between the store and the API layer?**
    One-way dependencies: the store imports `baseApi`, and `baseApi` never imports the store. Side effects go through injected endpoints.

23. **What changes if the backend logout endpoint fails?**
    The client still clears local state. Discuss the risk: the refresh cookie may stay valid on the server.

24. **How would you handle two tabs logging out at once?**
    Discuss a `storage` event or `BroadcastChannel` to sync logout across tabs. This is a design question, not something to build now.

25. **How would you scale the refresh flow to 1 million users in one region?**
    Single-flight refresh, a short refresh window, rate limits on `/auth/refresh`, and monitoring of refresh failures.

---

## Model answer hints (use to check yourself, not to memorize)

- For question 4, think about where the `catch` block sits relative to the `return`.
- For question 16, think about what a component reads first after a re-render.
- For question 22, draw the import arrows and find the cycle.
