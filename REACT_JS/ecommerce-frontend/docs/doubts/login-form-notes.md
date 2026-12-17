# Login form: notes

**Solution provided on request.** The full login wiring (register, handleSubmit, unwrap, navigate, error and loading states) was given in chat after several rounds of hints.

## Concepts to review

- `register` vs `Controller`: `register` works with native inputs and shadcn's `Input`. `Controller` is for custom components that don't expose a native input.
- `handleSubmit(onSubmit)`: validates with the Zod schema first, then calls `onSubmit` with the validated values.
- `unwrap()`: converts an RTK Query result into a thrown error, so `try`/`catch` and navigation order matter.
- `location.state.from`: set by a protected route when it redirects to `/login`, so login can return the user to their page.
- Error handling: the mutation's `error` state drives the UI. A 401 means wrong credentials; anything else gets a generic message.

## Open items

- Confirm the `/register` route exists before adding a link to it.
- Align the password minimum with the backend's password policy.
