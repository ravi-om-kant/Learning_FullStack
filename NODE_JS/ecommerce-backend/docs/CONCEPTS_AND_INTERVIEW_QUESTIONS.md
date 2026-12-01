# Concepts and Interview Questions: ShopWave Backend

This guide explains the ideas behind the ShopWave backend and gives you interview questions with model answers.

**How to use it**

1. Read a concept, then open the file named in *Where in this project*. Reading the real code is the fastest way to learn it.
2. For the interview questions, answer out loud first, then compare with the model answer. Good answers name a trade-off, not just a definition.
3. Each part is linked to [`SYSTEM_DESIGN.md`](SYSTEM_DESIGN.md), which explains the design decisions.

---

## Part A: Core concepts

### A1. Layered architecture and the modular monolith

**What:** Code is split into layers with one-way dependencies: HTTP routes call services, services call the database and providers. A *modular monolith* is one deployable app whose code is split into modules with clear boundaries.

**Why:** Checkout needs stock, orders, payments and coupons in one ACID transaction. That is simple in one database and hard across microservices. Clear module boundaries keep the option to split later.

**Where in this project:** `src/routes.ts`, `src/modules/*`. Each module has routes, a service, and schemas. Only the module that owns a table writes to it.

**Pitfall:** Routes that contain business rules, and services that read `req` or `res`. Both make the logic hard to test and reuse.

### A2. Request lifecycle and middleware order

**What:** Express runs middleware in the order it is registered. Each middleware either calls `next()` or ends the response. Error handlers are registered last and take four arguments.

**Where in this project:** `src/app.ts`. The order matters: request ID first (so every log line has one), then logging, then security headers and CORS, then the webhook route with its raw body, then the JSON parser, then rate limits, then the API, then 404, then the error handler.

**Pitfall:** A middleware that forgets `next()` makes every request hang. This project had exactly that bug in `rateLimitByIp`, and the smoke test caught it. Learn to read the request path in order.

### A3. Validation at the boundary

**What:** Check every input once, where it enters, against an explicit schema. Reject unknown fields.

**Why:** Unvalidated input leads to injection, crashes, and *mass assignment*, where a client sets fields such as `role` that it should never control.

**Where in this project:** zod schemas in `*.schemas.ts` and in the `*.routes.ts` files. `z.strictObject` rejects unknown keys. The `parseOrThrow` helper in `src/lib/validation.ts` turns failures into 422 responses.

### A4. Error handling: a stable contract

**What:** Expected failures (not found, invalid coupon, insufficient stock) use typed errors with a status code and a stable machine-readable code. Unexpected failures are logged with a request ID and returned as a generic 500.

**Where in this project:** `src/lib/errors.ts` (`AppError`, `Errors`), `src/middleware/errorHandler.ts`.

**Why it matters:** The client branches on `error.code`, not on message text. Messages can change. Codes must not.

### A5. Configuration and fail-fast startup

**What:** The twelve-factor approach: configuration lives in the environment. The app validates it at startup and refuses to run with bad values.

**Where in this project:** `src/config/env.ts`. A production build refuses the mock payment provider and a weak JWT secret.

### A6. Authentication vs authorization

**Authentication (AuthN)** answers *who are you?* **Authorization (AuthZ)** answers *what may you do?* They are separate steps. The project authenticates in `src/middleware/authenticate.ts`, and authorizes in `src/middleware/authorize.ts` and inside services.

### A7. Password storage

**What:** Never store passwords. Store a *slow, salted, memory-hard* hash. Argon2id is the current recommendation. Its parameters set the memory and time cost.

**Why not SHA-256 or MD5?** They are fast. Attackers can test billions of guesses per second on GPUs. A password hash should be slow on purpose.

**Where in this project:** `src/modules/auth/password.ts`. The OWASP minimum is 19 MiB of memory, 2 iterations, parallelism 1.

**Timing equalization:** for an unknown email, the code still runs a full hash check. Otherwise a fast reply reveals that the account does not exist.

### A8. JSON Web Tokens (JWT)

**What:** A JWT is `header.payload.signature`, each part base64url-encoded. The payload holds claims: `sub` (subject), `iat` (issued at), `exp` (expires), `iss` (issuer), `aud` (audience), `jti` (token ID), plus custom claims such as `sid` and `role`.

**Important facts**

- A JWT is *signed, not encrypted*. Anyone can read the payload, so never put secrets in it.
- Pin the algorithm on verification. Accepting `alg: none`, or letting the token choose its own algorithm, is a classic vulnerability.
- Symmetric (HS256) signing uses one shared secret. Asymmetric (RS256, EdDSA) signing lets other services verify without being able to sign.
- A valid JWT cannot be revoked by the server, which is why the access token is short-lived and each session has a revocation flag in Redis.

**Where in this project:** `src/modules/auth/tokens.ts`.

### A9. Refresh tokens: rotation and reuse detection

**What:** The access token is short (15 minutes). The refresh token is long and *opaque* (a random string, not a JWT). Every refresh returns a new refresh token and invalidates the old one. If an old token is presented again, someone copied it. End the session.

**Why:** Stealing a long-lived token would otherwise give permanent access. Rotation limits the damage, and reuse detection turns a theft into a visible event. RFC 9700 (OAuth 2.0 Security Best Current Practice) recommends this.

**Where in this project:** `src/modules/auth/sessions.ts` (`rotateRefreshToken`). Tokens are stored only as SHA-256 hashes, so a database leak does not reveal usable tokens.

### A10. Sessions and revocation

**Session:** one device's login, with a row in `sessions`. A session can be listed, revoked, or ended for everyone.

**The stateless problem:** JWTs cannot be deleted. The project sets a flag `auth:revoked:{sessionId}` in Redis when a session ends. Each request checks that flag, so revocation takes effect at once.

**Trade-off:** that check is one Redis call per request. Redis being down then blocks authenticated requests. That is the fail-closed choice (A24).

### A11. Cookies: HttpOnly, Secure, SameSite

- **HttpOnly:** JavaScript cannot read the cookie. This protects it from cross-site scripting (XSS).
- **Secure:** sent only over HTTPS.
- **SameSite:** controls cross-site sending. `Strict` never sends it cross-site. `Lax` sends it on top-level navigation. `None` requires `Secure` and allows cross-site use.

Cross-site request forgery (CSRF) exploits a browser sending cookies automatically. `SameSite=Strict` plus a narrow `Path` is the defence used for the refresh cookie (`src/modules/auth/auth.routes.ts`). XSS is a different problem: the script runs inside your site, and `HttpOnly` limits what it can steal.

### A12. Authorization: RBAC, ownership, and IDOR

**RBAC (role-based access control):** roles map to permissions (`product:update:own`). Routes require a permission.

**Ownership:** a permission is not enough. A seller may edit *their* products. Check the resource owner in the service layer.

**IDOR (insecure direct object reference):** changing `/orders/123` to `/orders/124` and reading someone else's order. The fix is an ownership check on every access. In this project a non-owner gets **404**, not 403, so the response does not reveal that the order exists.

**Where in this project:** `src/rbac/permissions.ts`, `src/modules/catalog/catalog.service.ts` (`canManageProduct`), `src/modules/orders/orders.service.ts` (`ownOrder`).

### A13. Rate limiting

**What:** Limit how many requests a client can make in a time window.

**Algorithms**

- *Fixed window:* simple counter per minute. Allows bursts at window edges.
- *Sliding window:* smoother, counts requests across the last N seconds.
- *Token bucket:* refills at a steady rate and allows short bursts.

**Keys:** per IP (defends against floods), per account or email (defends against password guessing from many IPs), per phone number (stops SMS pumping).

**Where in this project:** `src/redis/rateLimit.ts` uses `@upstash/ratelimit` (sliding window), shared across API instances through Redis.

**Decision:** the limiter *fails open* (see A24).

### A14. Brute force, lockout, and enumeration

- **Brute force:** many guesses against one account. Lock after N failures (here: 5 failures locks the email for 15 minutes).
- **Credential stuffing:** leaked username and password pairs tried across sites. Rate limits by IP and by account help.
- **User enumeration:** the API reveals which emails are registered. Defences: identical responses, identical timing, and sending a notice email instead of an error.

Note the trade-off: a lockout can be abused to lock out a real user. Many systems add a CAPTCHA or a delay instead.

### A15. One-time codes (OTP)

**Design:** random 6-digit code, stored only as an HMAC, with a 5-minute TTL and an attempt counter. After five wrong attempts the code is deleted.

**Why an atomic counter:** if you read the counter, compare, and write it back, parallel guesses can race past the limit. `INCR` is atomic.

**Real-world caveat:** SMS is not a strong second factor. SIM swapping and SMS-pumping fraud exist. Prefer TOTP or passkeys for high-value accounts.

**Where in this project:** `src/modules/auth/otp.ts`.

### A16. Redis: data structures and patterns

| Structure | Commands | Used for here |
|---|---|---|
| String | `GET`, `SET … NX EX`, `INCR`, `DEL` | Cache entries, idempotency locks, OTP, counters |
| Hash | `HINCRBY`, `HGETALL`, `HDEL` | The cart: product ID to quantity |
| Sorted set | `ZADD`, `ZRANGE` | (Not used. Good for leaderboards and time-based queues) |

**Useful facts**

- `SET key value NX EX seconds` is an atomic "create if absent, with expiry". It is the basis of simple locks.
- `INCR` is atomic, so concurrent increments never lose updates.
- `KEYS *` scans everything and blocks the server. Use `SCAN`.
- A TTL (time to live) makes data expire by itself, which bounds memory and staleness.

**Upstash specifics:** Upstash exposes Redis over HTTP (REST). Each command is an HTTP request, so each call costs network latency (tens to hundreds of milliseconds, depending on the region). Batch with pipelines where you can. The `automaticDeserialization` option controls whether the SDK parses JSON for you. This project turns it off and handles JSON itself.

**Where in this project:** `src/redis/*`, `src/modules/cart/cart.service.ts`.

### A17. Caching strategies

- **Cache-aside:** read cache, on a miss read the database and fill the cache. This is what the project uses (`src/redis/cache.ts`).
- **Write-through:** write to the cache and the database together.
- **Write-behind:** write to the cache, persist later. Faster, but risky.

**Invalidation** is the hard part ("there are only two hard things in computer science: cache invalidation and naming things"). Options used here:

1. TTL: stale data disappears after 60 to 300 seconds at most.
2. Explicit delete when the source changes (product detail pages).
3. **Versioned keys:** every list key contains a catalog version. Bumping the version makes all old keys unreachable at once, without a `KEYS` scan.

**Negative caching:** caching "not found" stops repeated database hits, but it can hide newly created items. The project never caches a 404 (`getPublishedProductBySlug` throws instead of returning null).

**Stampede:** when a popular key expires, many requests miss at once. Mitigations: request coalescing, probabilistic early refresh, or TTL jitter.

### A18. PostgreSQL: types, constraints, indexes

- **Constraints are your last line of defence.** `CHECK (stock >= 0)` holds even if the code has a bug. `UNIQUE (user_id, idempotency_key)` makes duplicate orders impossible.
- **Partial unique index:** `UNIQUE (user_id) WHERE is_default` allows one default address per user. (`src/db/schema/identity.ts`.)
- **Foreign key actions:** `ON DELETE CASCADE` (child rows go away with the parent), `SET NULL`, `RESTRICT` (block deletion). Choose deliberately.
- **Money as integer cents** (A21). `timestamptz` stores UTC instants. `uuid` ids do not leak order volume.
- **Indexes** speed up reads and slow down writes. Index the columns in `WHERE`, `JOIN` and `ORDER BY`. Composite index order matters: `(status, created_at)` helps `WHERE status = ? ORDER BY created_at`.
- **`EXPLAIN ANALYZE`** shows the real query plan. Use it before adding indexes.

### A19. Transactions, isolation, and locks

**ACID:** atomic (all or nothing), consistent (constraints hold), isolated (concurrent transactions do not interfere, to a degree), durable (committed data survives a crash).

**Isolation levels:** PostgreSQL's default is `READ COMMITTED`. Each statement sees data committed before it started. Lost updates can still happen with read-modify-write, which is why the project uses conditional writes and row locks.

**Row locks:** `SELECT … FOR UPDATE` locks rows until the transaction ends. `FOR UPDATE SKIP LOCKED` skips rows another transaction has locked, which is how queue workers avoid contention.

**Deadlocks:** two transactions each wait for a lock the other holds. Avoid them by always locking in the same order. Checkout locks product rows sorted by ID.

**Advisory locks:** application-defined locks in PostgreSQL. `pg_try_advisory_xact_lock(key)` lets one worker run a sweep while others skip it.

**Where in this project:** `src/modules/orders/orders.service.ts` (checkout locks, `expireUnpaidOrders`), `src/modules/outbox/worker.ts`.

### A20. Pessimistic vs optimistic concurrency

- **Pessimistic:** lock first, then change (`FOR UPDATE`). Simple, correct, slower under heavy contention.
- **Optimistic:** change only if nothing changed since you read it. Implemented as `UPDATE … WHERE version = ?` or `WHERE status = ?`, then check the row count.

The order state machine uses the optimistic form (`changeOrderStatus` only updates when the status is still the expected one).

### A21. Money

**Never use floating point for money.** `0.1 + 0.2 !== 0.3`. Store integers in the smallest unit (cents). Round in one defined place, and document the rule. This project rounds percent discounts down, rounds tax half up, and does all arithmetic in cents (`src/lib/money.ts`).

### A22. Idempotency

**Definition:** an operation is idempotent when doing it twice has the same effect as doing it once.

**HTTP:** `GET`, `PUT` and `DELETE` are idempotent by definition. `POST` is not, so clients need a mechanism.

**Idempotency keys (Stripe's pattern):** the client sends a unique key. The server stores the result for a while and replays it for the same key. A different body with the same key is an error.

**Three layers in this project**

1. Client to checkout: `Idempotency-Key` in Redis (24 hours), backed by a unique database constraint.
2. Provider to webhook: a unique `(provider, event_id)` row.
3. Worker to providers: handlers designed to tolerate repeats.

### A23. Payments: intents, webhooks, and money movement

- A **payment intent** represents one attempt to collect money. It has states such as requires action, succeeded, or failed.
- **Webhooks** deliver outcomes asynchronously. Your order must not depend on the browser returning from the payment page.
- Providers **retry** webhooks, so handlers must be idempotent (A22).
- **Verify signatures** on the raw body (A25).
- **Refunds** are separate operations, and they also need idempotency keys.
- **PCI scope:** never store card numbers. Use the provider's hosted fields or payment elements, so card data never reaches your servers.

**Where in this project:** `src/modules/payments/*`.

### A24. Failure policy: fail open or fail closed

When a dependency such as Redis is down, decide what happens:

| Feature | Choice | Reason |
|---|---|---|
| Product cache | Fail open (go to the database) | Slower, but correct |
| Rate limiter | Fail open | Availability matters more during a short outage |
| Session revocation check | Fail closed | Without it, a revoked session could keep working |
| Checkout idempotency | Fail closed | Without it, duplicate orders become possible |
| Cart | Fail closed (503) | Cannot guarantee a consistent cart |

State the choice and its reason for each feature. Interviewers look for this.

### A25. Webhook signatures and replay protection

**Scheme (Stripe-style):** header `t=<timestamp>,v1=<HMAC-SHA256(timestamp + "." + raw body)>`.

- The HMAC proves the sender knows the secret, and that the body was not changed.
- The timestamp limits replay. This project uses a 5-minute window, matching Stripe's libraries.
- Compare signatures in **constant time** (`crypto.timingSafeEqual`). A normal string comparison leaks timing information.
- Verify the **raw bytes**. Re-serializing parsed JSON can change whitespace or key order and break the check.

**Where in this project:** `src/modules/payments/signature.ts`, with unit tests in `tests/unit.test.ts`.

### A26. The transactional outbox

**Problem (dual write):** you need to update the database *and* send an email. If you send first and the transaction fails, the email is wrong. If you commit first and the process crashes before sending, the email is lost.

**Solution:** write the message to an `outbox_messages` table in the *same transaction* as the change. A separate worker reads the table and delivers each message.

**Guarantee:** at-least-once delivery. Duplicates are possible after a crash, so consumers must be idempotent.

**Where in this project:** `src/modules/outbox/outbox.ts` (enqueue), `src/modules/outbox/worker.ts` (claim, deliver, retry).

### A27. Background job design

- **Lease (visibility timeout):** a claimed message is hidden for a fixed time. If the worker dies, the message reappears.
- **Claiming with `FOR UPDATE SKIP LOCKED`:** many workers can run safely.
- **Retries with exponential backoff and jitter:** wait 2, 4, 8 seconds… up to a cap, plus random jitter, so retries from many messages do not hit the provider in a burst.
- **Dead letter:** after the maximum attempts, park the message for a human to inspect. This project exposes `GET /admin/outbox/failed` and a retry endpoint.
- **Poison messages:** messages that always fail. Without a dead letter they block the queue or retry forever.

### A28. State machines

Model an entity's life as explicit states and allowed transitions. Encode the transitions in one place (`ORDER_TRANSITIONS`), and reject anything else. Side effects (restock, refund, email) belong to a transition, so no code path can skip them.

**Where in this project:** `src/modules/orders/order-state.ts`. The diagram is in `SYSTEM_DESIGN.md`, section 6.9.

### A29. File uploads

**Risks:** disguised file types (a script named `photo.jpg`), huge files (memory exhaustion), path traversal (`../../etc/passwd`), metadata leaks (GPS in EXIF), and malicious payloads inside image formats.

**Defences used here**

1. Size and count limits (multer).
2. Magic bytes: check the file signature, not the extension or the `Content-Type` header.
3. Re-encode to WebP. This removes metadata and anything that is not pixel data.
4. Random names (UUID), never the client's file name.
5. Storage keys validated so they cannot leave the storage root (`LocalStorageDriver.resolve`).
6. Private files (invoices) are never served statically. They are streamed after an authorization check.

**Production:** use S3 or R2 with **presigned URLs** for direct uploads, and a CDN for public images.

**Decompression bombs:** a tiny file can declare huge dimensions. `limitInputPixels` in sharp stops this.

### A30. Email delivery

- **SMTP** is the protocol. Providers offer SMTP or HTTP APIs.
- **Deliverability:** SPF, DKIM and DMARC DNS records tell receivers the mail is genuine. Without them, mail lands in spam.
- **Templates:** escape user data in HTML. A user named `<script>` must appear as text (see `src/modules/notifications/templates.ts`).
- **Transactional vs marketing:** keep password resets and receipts separate from promotions, and honour unsubscribe rules for marketing.

### A31. SMS and phone numbers

- Use **E.164** format (`+14155550123`) everywhere. Validate it with a regex and store it normalized.
- Keep SMS costs in mind: rate-limit per number and per IP, because attackers trigger SMS to pump fees.

### A32. Logging and observability

- **Structured logs** (JSON) are searchable. Include a **request ID** in every line.
- **Redact secrets:** the logger removes authorization headers, cookies, passwords and tokens (`src/lib/logger.ts`).
- **The three pillars:** logs (what happened), metrics (how much, how fast), traces (where time went across services).
- **Log levels:** error for failures that need action, warn for degraded behaviour, info for business events, debug for development.

### A33. Health checks

- **Liveness:** "is the process alive?" Cheap, with no dependency calls. A failing liveness probe restarts the container.
- **Readiness:** "can it serve traffic?" Checks the database and Redis. A failing readiness probe removes the instance from the load balancer, without restarting it.

Mixing the two causes restart loops when a database is briefly slow. This project has `/health` and `/ready` for that reason.

### A34. Graceful shutdown

On `SIGTERM` (the signal orchestrators send), stop accepting connections, let in-flight requests finish, stop background workers, close database pools, then exit. Abrupt exits can leave half-written work. See `src/server.ts` and `src/worker.ts`.

### A35. CORS and security headers

- **CORS** is a browser rule that lets a page on one origin read responses from another. It does not protect the server. Use an allowlist. Never combine `Access-Control-Allow-Origin: *` with credentials.
- **Helmet** sets headers such as `Strict-Transport-Security`, `X-Content-Type-Options`, and a Content-Security-Policy.

### A36. OWASP Top 10: how this project maps

| Risk | Project control |
|---|---|
| A01 Broken access control | RBAC, ownership checks, 404 for hidden resources, admin routes behind permissions |
| A02 Cryptographic failures | Argon2id, TLS in production, hashed tokens, secrets from the environment |
| A03 Injection | Parameterized queries only (Drizzle), strict zod input |
| A04 Insecure design | Threat model in `SYSTEM_DESIGN.md`, state machines, idempotency |
| A05 Security misconfiguration | Helmet, validated config, production guards |
| A06 Vulnerable components | `npm audit` in CI |
| A07 Authentication failures | Lockout, rate limits, rotation, MFA-ready design |
| A08 Integrity failures | Webhook HMAC, upload re-encoding |
| A09 Logging failures | Structured logs, audit trail, redaction |
| A10 SSRF | No user-controlled URLs are fetched by the server (Textbelt and Twilio URLs are fixed) |

### A37. Testing strategy

- **Unit tests:** pure logic (money, signatures, state machine). Fast and deterministic.
- **Integration tests:** HTTP through the real app, real PostgreSQL, real Redis. They catch wiring bugs that unit tests miss. This project's suite is mostly integration.
- **Isolation:** each test resets the database. Redis keys carry a per-run prefix. Each client gets its own rate-limit bucket.
- **Concurrency tests:** two checkouts for the last unit. Only a test with real concurrency proves the locking.
- **Flaky tests:** usually shared state, timing, or real network calls. Remove all three.

### A38. Node.js event loop

Node runs JavaScript on one thread and does I/O asynchronously. A CPU-heavy loop (for example, a large synchronous hash) blocks every request. Password hashing and image processing run in native code. Keep request handlers free of long synchronous work.

### A39. TypeScript essentials

- **`strict: true`** enables strict null checks and more.
- **`noUncheckedIndexedAccess`** makes `arr[0]` typed as `T | undefined`. It catches real bugs, and it is why destructuring like `const [{ total }] = …` needed a default in this project.
- **Narrowing:** `if (!row) throw …` tells the compiler `row` exists afterwards.
- **Discriminated unions:** `{ kind: 'replay' } | { kind: 'acquired' }` lets `switch` check every case.
- **ESM with NodeNext:** imports end in `.js` even though the source is `.ts`. This is the modern module format and what this project uses.

### A40. REST API design

- **Resources and verbs:** `GET /orders/:id`, `POST /orders/:id/cancel`. Use nouns for resources and verbs for actions.
- **Status codes:** 200/201 success, 204 no content, 400 malformed, 401 not authenticated, 403 authenticated but not allowed, 404 not found (or hidden), 409 conflict with current state, 422 well-formed but invalid, 429 rate limited, 503 temporarily unavailable.
- **Pagination:** offset (`page`, `limit`) is simple and allows jumping to pages, but gets slow on deep pages. Keyset (cursor) pagination scales better.
- **Versioning:** `/api/v1` in the path is explicit and easy to route.
- **Envelopes:** `{ data, meta }` for success, `{ error }` for failures. Consistency matters more than the exact shape.

### A41. Docker and CI basics

- **Multi-stage Dockerfile:** build tools stay in the build stage. The runtime image has only production dependencies and compiled code.
- **Non-root user:** the container runs as `node`, so an exploit has fewer privileges.
- **Health checks:** Docker can restart unhealthy containers.
- **CI:** every push runs type checks, tests against a real PostgreSQL service container, and a dependency audit.

### A42. Consistency, CAP, and eventual consistency

In a distributed system during a network partition you choose between consistency and availability (CAP). Within one PostgreSQL database you get strong consistency. The outbox and webhooks make other systems **eventually consistent**: an email may be sent a few seconds after the order is paid. Design the user experience for that delay, and make every consumer idempotent.

---

## Part B: Interview questions and model answers

Answer out loud before reading the model answer.

### B1. Node.js and Express

**1. Why does one slow synchronous function slow every request in Node?**
Node runs JavaScript on a single thread. While a synchronous function runs, the event loop cannot process other callbacks, so every request waits. Move CPU-heavy work to worker threads, native code, or a queue.

**2. How does Express 5 handle errors thrown inside async handlers?**
Express 5 forwards rejected promises from handlers and middleware to the error-handling middleware. Express 4 needed `try/catch` or a wrapper for that.

**3. What is the difference between `app.use` and `router.get`?**
`app.use` runs for every request whose path starts with the mount point, whatever the method. `router.get` runs only for GET requests on that exact path. Route-level middleware (passing `authenticate` to one route) is more precise than router-level `use`.

**4. Why must webhook routes come before `express.json()`?**
Signature verification needs the exact bytes the sender transmitted. After the JSON parser runs, the raw bytes are gone.

**5. What does `trust proxy` do, and why does it matter for rate limits?**
When the app runs behind a load balancer, `req.ip` is the proxy's address unless `trust proxy` is set. With it set, Express reads the client address from `X-Forwarded-For`. Trust it only when a proxy you control sets that header, otherwise clients can spoof their IP and bypass per-IP limits.

**6. How would you make an Express app shut down cleanly on a deploy?**
Handle `SIGTERM`. Call `server.close()` to stop new connections and wait for in-flight requests. Stop background timers and workers, close database pools, then exit. Set a timeout so a stuck request cannot block the deploy forever.

**7. Liveness vs readiness: what is the difference and why have both?**
Liveness says the process is alive, so restart it if not. Readiness says it can serve traffic, so route traffic only when true. Coupling them causes restart loops during database blips.

### B2. TypeScript

**8. What does `noUncheckedIndexedAccess` change?**
Array and index-signature reads are typed `T | undefined`. You must handle the missing case, which prevents `undefined` surprises at runtime.

**9. What is a discriminated union and where would you use one?**
A union of object types sharing a literal field, such as `kind`. `switch (result.kind)` then narrows the type in each branch. The idempotency decision in this project works that way.

**10. Why use `import type`?**
It guarantees the import is erased at compile time. It avoids accidental runtime imports and makes dependency graphs clearer.

**11. What is the difference between `unknown` and `any`?**
`any` turns off checking. `unknown` requires you to narrow the value before use. Prefer `unknown` for external data.

### B3. Authentication and sessions

**12. Why are access tokens short-lived?**
A stolen access token works until it expires, and the server cannot revoke a JWT directly. A short lifetime bounds the damage. The project uses 15 minutes plus a revocation flag per session.

**13. Explain refresh token rotation. What does reuse detection protect against?**
Each refresh issues a new refresh token and invalidates the used one. If a used token appears again, someone has a copy, so the whole session is revoked. The attacker's token and the victim's token both stop working, and the victim must sign in again.

**14. Why store refresh tokens hashed?**
If the database leaks, hashes cannot be used directly. Refresh tokens are high-entropy, so a fast hash such as SHA-256 is safe. Passwords need a slow hash because humans choose weak passwords.

**15. Why is the session lifetime absolute here?**
Rotation does not extend the session. The user signs in again after the absolute lifetime. This limits how long a stolen session can live, even if it is used regularly.

**16. How do you log a user out of every device?**
Mark all their sessions revoked in the database, and set a revocation flag for each session id so existing access tokens stop working immediately. Document that a JWT-only design cannot do this without a server-side check.

**17. What is the difference between a session cookie and a JWT in a cookie?**
A session cookie holds an opaque id that the server looks up. A JWT in a cookie carries its own claims and is verified by signature. Both can be revoked only with server state. The choice is mostly about scaling and where state lives.

**18. How would you implement "remember me"?**
A long-lived refresh token in an HttpOnly, Secure, SameSite cookie, with rotation and reuse detection. The access token stays short.

**19. Why does login return the same message for a wrong password and an unknown email?**
To prevent user enumeration. Also keep the timing similar, by running a hash check even when the user does not exist.

**20. How would you add MFA (multi-factor authentication)?**
A second factor after the password, for example a TOTP code, a WebAuthn passkey, or a verified phone. Store the TOTP secret encrypted, issue a short-lived "MFA pending" state until the second factor passes, and allow recovery codes.

### B4. Authorization

**21. Difference between authentication and authorization, with an example.**
Authentication: the request is from Chris. Authorization: Chris may read order 17 but not order 18.

**22. What is IDOR and how do you prevent it?**
Insecure direct object reference: a user changes an id in the URL to access someone else's object. Prevent it with an ownership check on every access, not just a check that the user is logged in.

**23. Why return 404 instead of 403 for another user's order?**
403 confirms the order exists. 404 reveals nothing. It is a common and defensible choice for private resources.

**24. How would you design permissions for sellers who should edit only their own products?**
Use permissions with an `own` suffix plus a service-level check comparing the product's `seller_id` with the caller. Avoid putting the check only in the UI.

**25. RBAC vs ABAC?**
RBAC maps roles to permissions. ABAC decides from attributes of the user, resource and context (for example, "same department and office hours"). ABAC is more flexible and harder to reason about. Many systems start with RBAC plus ownership checks, as this project does.

### B5. Security

**26. What is a timing attack, and where does it apply?**
An attacker measures response time to learn secrets, for example byte by byte when comparing a token. Use constant-time comparison (`timingSafeEqual`) for secrets and hashes.

**27. Why is MD5 or SHA-256 wrong for passwords?**
They are fast, so attackers test billions of guesses. Use Argon2id, bcrypt, or scrypt, which are deliberately slow and memory-hard.

**28. What is a salt, and does Argon2 need you to add one?**
A random value stored with each hash, so identical passwords produce different hashes and precomputed tables do not work. Argon2 generates and stores the salt automatically.

**29. What is credential stuffing and how do you defend against it?**
Attackers reuse leaked email and password pairs across sites. Defences: rate limits per IP and per account, breached-password checks, MFA, and monitoring for many failures across many accounts.

**30. What does `SameSite=Strict` protect against? What does it not protect against?**
It stops the browser sending the cookie on cross-site requests, which defends against CSRF. It does not stop XSS, because a script on your own site runs as same-site.

**31. How do you keep secrets out of logs and out of Git?**
Load them from the environment or a secret manager, validate at startup, never commit `.env`, redact sensitive fields in the logger, and rotate any secret that leaks.

**32. What is SSRF and when does it matter?**
The server fetches a URL that an attacker controls, and reaches internal services or cloud metadata. Avoid fetching user-supplied URLs, or allowlist destinations.

### B6. Redis

**33. Why use `SET key value NX EX 30` for locks?**
It is atomic: the key is set only if absent, and it expires automatically if the holder crashes. Without `NX` two clients can both acquire the lock.

**34. Why is `INCR` safe for counters under concurrency?**
Redis executes each command atomically. Reading, adding and writing back in application code is not atomic.

**35. Why not use `KEYS *` in production?**
It walks the entire keyspace in one blocking call. Use `SCAN`, which iterates in small batches.

**36. How would you invalidate many cache keys at once?**
Versioned keys: include a version in every key and bump the version to orphan the old keys. They expire by TTL.

**37. What is a cache stampede and how do you reduce it?**
When a hot key expires, many requests miss together and overload the database. Use request coalescing (one loader, others wait), early refresh before expiry, or TTL jitter.

**38. Should Redis be the source of truth for a shopping cart?**
Acceptable for carts because they are ephemeral and can be rebuilt. Never trust cart prices. Re-read prices and stock from the database at checkout.

**39. What trade-offs come with Upstash REST compared with a TCP Redis client?**
REST works from serverless and edge environments without connection management, but each command is an HTTP round trip with more latency, and some connection-oriented features are unavailable. Pipelining and transactions reduce round trips.

**40. How would you rate-limit an endpoint across 20 API instances?**
Keep the counters in Redis (shared state), using a sliding or fixed window, keyed by IP or account. Per-process memory limits would multiply by the instance count.

**41. Explain fail-open vs fail-closed for a rate limiter.**
Fail open: if the limiter cannot be reached, allow traffic. Fail closed: deny. Availability usually wins for rate limits, while for a security control such as session revocation, failing closed is safer.

**42. How do TTLs help the system beyond cache freshness?**
They bound memory, expire lockouts and OTPs automatically, and clean up abandoned data without a cleanup job.

### B7. PostgreSQL and transactions

**43. What isolation level is the default in PostgreSQL, and what anomaly can it allow?**
`READ COMMITTED`. Read-modify-write sequences can lose updates. Use conditional updates, row locks, or a stricter level (`REPEATABLE READ` or `SERIALIZABLE`) when needed.

**44. How do you prevent overselling the last item?**
Lock the product row (`SELECT … FOR UPDATE`), check stock, and decrement in the same transaction. Add a `CHECK (stock >= 0)` constraint as a backstop.

**45. What is a deadlock and how do you avoid it?**
Two transactions each hold a lock the other needs. Avoid by locking rows in a consistent order, keeping transactions short, and retrying on deadlock errors.

**46. What does `FOR UPDATE SKIP LOCKED` do?**
Locks matching rows, skipping rows already locked by others. Workers use it to claim different jobs without waiting.

**47. Why are money columns integers?**
Floating point cannot represent most decimal fractions exactly. Integers in cents are exact. Document rounding rules.

**48. How do you add an index safely to a large production table?**
`CREATE INDEX CONCURRENTLY` avoids blocking writes (it runs outside a transaction). Check the plan with `EXPLAIN ANALYZE` first, and make sure the index is used.

**49. Offset vs keyset pagination?**
Offset (`LIMIT … OFFSET`) scans and discards rows, so deep pages are slow and results can shift when rows are added. Keyset (`WHERE (created_at, id) < (?, ?) ORDER BY … LIMIT`) is fast and stable.

**50. What is a partial unique index and give an example.**
A unique index over a subset of rows, such as one default address per user (`UNIQUE (user_id) WHERE is_default`).

**51. How do advisory locks differ from row locks?**
Advisory locks are keyed by an arbitrary number chosen by the application, not by a row. They suit "only one instance runs this job" logic.

**52. Why use a database CHECK constraint if the application already validates?**
Application code has bugs and other writers. A constraint holds for every writer, including manual SQL and future services.

**53. Why are foreign keys `ON DELETE RESTRICT` for products?**
Orders reference products, and deleting a product would break history. Soft delete (`deleted_at`) keeps the row.

### B8. E-commerce domain

**54. Walk me through a checkout that cannot double-charge or oversell.**
Idempotency key first, so retries return the same result. Validate the address and cart. In one transaction: lock product rows in sorted order, check status and stock, decrement stock with a guarded update, record the coupon redemption, insert the order, items, history and payment row. Commit. Then create the payment intent, outside the transaction. Clear the cart.

**55. Why create the payment intent after the transaction commits?**
An external call inside a database transaction can succeed while the transaction later fails, leaving a dangling intent. Creating it after commit, with a retry endpoint for failures, is safer.

**56. How do you release stock for a checkout the customer abandons?**
A timeout. Unpaid orders expire after 30 minutes. A sweeper (here, the worker) cancels them and restores stock, in one transaction, guarded by an advisory lock so only one sweeper runs.

**57. A customer pays after their order was auto-cancelled. What do you do?**
Do not reopen the order, because the stock may be sold. Record the event, flag it for review, and refund. Automate the refund if your policy allows.

**58. How would you implement "one coupon per customer" safely?**
A unique constraint on `(coupon_id, user_id)` in the redemptions table, inside the checkout transaction. Application checks alone race under concurrency.

**59. How do you compute tax and discounts without rounding drift?**
Work in integer cents. Define the rounding rule once (for example, percent discounts round down, tax rounds half up). Apply discounts before tax.

**60. What should happen when a product's price changes after a customer added it to the cart?**
Show the current price with a notice when it differs, and always charge the price at checkout. Never trust the price stored in the cart.

**61. How do you handle a refund after the goods have shipped?**
Refund through the payment provider, then move the order to REFUNDED, and decide whether stock returns (here, only unshipped goods are restocked). Returns that come back physically are a separate workflow.

**62. What are order status histories for?**
Auditing, customer support, dispute handling, and debugging. Record from, to, who did it and when.

**63. How would you handle a flash sale with 50,000 buyers for 100 units?**
Put a queue or waiting room in front, reserve stock in a fast store (Redis `DECR` with a floor check or a Lua script), admit a limited number of checkouts, and reconcile to the database. Accept that the cart may be rejected after the reservation window.

### B9. Payments and webhooks

**64. Why should you never trust the browser to tell you a payment succeeded?**
The browser can close early, be manipulated, or a redirect can be faked. Confirm with a signed webhook (or a server-side API call) before fulfilling.

**65. A webhook arrives twice. What happens?**
With `(provider, event_id)` unique, the second insert conflicts, and the handler acknowledges without changing anything.

**66. The webhook arrives before your order is saved. What can you do?**
Design for it: the webhook handler looks up the payment by provider reference, and if it is missing, records the event and retries later, or returns a non-2xx so the provider retries. Saving the provider reference in the same transaction as the order avoids the gap.

**67. What should your webhook endpoint return?**
A fast 2xx once the event is safely recorded. Do heavy work asynchronously (the outbox). Slow or failing responses cause repeated deliveries.

**68. How do you refund safely if the refund call times out?**
Use an idempotency key derived from the payment id, so the retry cannot refund twice. Record the attempt, reconcile with the provider's dashboard or API.

**69. What is PCI DSS and how does a shop stay out of its scope?**
PCI DSS governs card data. Use hosted payment fields or the provider's SDK so card numbers never touch your servers.

**70. Authorization vs capture?**
Authorization reserves funds on the card. Capture takes them. Some stores authorize at checkout and capture at shipment. Refunds apply after capture.

### B10. Messaging, outbox and queues

**71. Explain the dual-write problem with a concrete example.**
Writing an order to the database and publishing an event to a broker are two systems. A crash between them leaves one without the other. The outbox fixes it by writing both atomically to one database.

**72. Why is at-least-once delivery usually the right default?**
Exactly-once is very hard across systems. At-least-once plus idempotent consumers gives effectively-once outcomes with much simpler code.

**73. What is a poison message and how do you handle it?**
A message that always fails. Limit attempts, move it to a dead-letter store, alert, and let a human fix the data or the handler before requeuing.

**74. Why add jitter to retry backoff?**
Without jitter, all failed messages retry at the same moment (a thundering herd). Random jitter spreads the load.

**75. How do you pick the lease duration for a worker?**
Longer than the slowest normal job, shorter than the time you can tolerate waiting after a crash. Renew the lease for long jobs.

**76. Would you use Kafka, RabbitMQ or a database outbox for this project, and why?**
At this scale a Postgres outbox is simplest: no new infrastructure, atomic with the data. Move to a broker when throughput, fan-out to many consumers, or replay needs outgrow the database.

### B11. File uploads and storage

**77. Why check magic bytes instead of the file extension?**
Extensions and `Content-Type` headers are chosen by the client. Magic bytes are the file's real signature.

**78. Why re-encode uploaded images?**
It removes metadata (including GPS location), strips embedded payloads, normalizes the format, and keeps file sizes predictable.

**79. How do you serve private files, such as invoices?**
Keep them outside the public folder. Stream them through an endpoint that checks the caller's permission, or issue short-lived presigned URLs.

**80. How do you prevent path traversal in a file storage layer?**
Normalize the path, reject absolute paths and `..` segments, resolve against the storage root, and confirm the result is still inside it.

**81. What is a decompression bomb?**
A small file that expands into enormous pixel data, exhausting memory. Limit input pixels before decoding.

### B12. API design

**82. When do you return 401 and when 403?**
401: no valid credentials. 403: credentials are valid but the action is not allowed.

**83. What status code for "the cart has changed since you looked"?**
409 Conflict, with details. 422 is for well-formed input that fails business rules.

**84. How would you version an API that must change a response shape?**
Add a new version (`/api/v2`), keep the old one until clients migrate, and deprecate with notice. Additive changes (new optional fields) do not need a new version.

**85. Why use a `PATCH` for updates and what are the pitfalls?**
PATCH applies partial changes. The pitfall is defaults: a validation schema with defaults silently resets fields the client did not send. This project's PATCH schemas have no defaults for that reason.

**86. How do you design idempotency for a `POST` endpoint?**
Require an `Idempotency-Key` header, store the outcome for a retention period, replay it for the same key, and reject the same key with a different body.

**87. What belongs in an error response?**
A stable machine-readable code, a human message, details for fixing the request, and a request ID for support. Never stack traces or SQL.

### B13. Testing

**88. Unit vs integration vs end-to-end tests: when do you use each?**
Unit for pure logic and edge cases. Integration for module wiring with real databases. End-to-end for critical user journeys through the real UI. The pyramid says many unit tests, fewer integration tests, very few end-to-end.

**89. How would you test a race condition?**
Start concurrent requests against real infrastructure, then assert the invariant (only one buyer gets the last item). Repeat runs, because a single run may pass by luck.

**90. Why isolate the test database and clean state between tests?**
Shared state makes tests order-dependent and flaky. Truncate tables, use unique keys, and avoid relying on test execution order.

**91. Why is mocking the database in every test a mistake?**
Mocks encode your assumptions about the database. Real constraints, locks and SQL behaviour are where production bugs live. Use real PostgreSQL in integration tests.

**92. How do you test a webhook endpoint safely?**
Sign a payload with the test secret, then test valid, invalid, stale and duplicate deliveries, and check the database state after each.

### B14. DevOps and observability

**93. What belongs in a production Docker image and what does not?**
Compiled code, production dependencies and migrations. Not source, tests, devDependencies, `.env` files, or build tools. Run as a non-root user.

**94. How do you roll out a database migration safely?**
Make it backward compatible: add columns as nullable, deploy code that writes both, backfill, switch reads, then drop the old column in a later release. Never rename in place while old code runs.

**95. Which metrics would you track for this API?**
Request rate, error rate by code, latency percentiles, outbox backlog and age, failed payments, webhook failures, checkout conversion, Redis and database health, rate-limit hits.

**96. How do you find a slow endpoint in production?**
Look at latency percentiles per route, correlate with database query times (`pg_stat_statements`), check cache hit rates, and profile the hot path.

**97. What is the difference between a log, a metric and a trace?**
A log records an event with details. A metric is an aggregate number over time. A trace follows one request across components with timing for each step.

### B15. System design

**98. Design an e-commerce backend for a mid-sized store. What are the core services and data stores?**
Start with a modular monolith: catalog, cart, checkout and orders, payments, notifications, admin. PostgreSQL for transactional data, Redis for caching, carts and rate limits, object storage for images, a queue or outbox for notifications, and a search index as traffic grows. Use `SYSTEM_DESIGN.md` as the worked example.

**99. How would you scale product search?**
Start with a database full-text index. Add a dedicated search engine (OpenSearch, Meilisearch, Typesense) fed asynchronously from the outbox when relevance, typo tolerance, or facets matter. Cache popular queries.

**100. How would you handle 10 times the traffic?**
Measure first. Add read caching and CDN for public pages, run more stateless API instances behind a load balancer, add read replicas for reporting, move slow work to workers, partition the largest tables, and review hot queries. The database is usually the first limit to plan for.

**101. How would you design a rate limiter for a public API?**
Key by API key or IP. Use a sliding window in Redis for accuracy, return `RateLimit-*` headers, fail open for availability, and add separate tighter limits for expensive or sensitive endpoints.

**102. How do you split this monolith into microservices if you ever need to?**
Extract along module boundaries that already have their own tables and interfaces: payments or notifications first. Replace in-process calls with events (the outbox becomes a broker publisher). Keep checkout's consistency needs in mind: sagas instead of one transaction.

**103. A customer says they were charged but the order shows unpaid. Walk through how you investigate.**
Find the payment record by provider reference. Check the webhook event log for delivery and processing. Compare the provider's status. If the event was never recorded, replay it from the provider's dashboard. If it was recorded but not applied, look at the audit log and fix the state through a reviewed script or an admin action. Then add a regression test.

**104. How would you make the checkout flow observable?**
Trace each step with the request ID, log business events with order number and status, count failures by error code, and alert on rising `INSUFFICIENT_STOCK`, failed payments, or outbox backlog.

**105. Where would you put a CDN and what would you cache there?**
Public static assets, product images, and cacheable GET responses such as category lists. Never cache responses that depend on the user (cart, orders) or contain private data.

---

## Part C: Concept checklist

Tick these off when you can explain each one without notes and point to the code:

- [ ] Middleware order and why webhooks need the raw body
- [ ] Argon2id parameters and why they matter
- [ ] Access token claims and why `alg` is pinned
- [ ] Refresh rotation and reuse detection
- [ ] Session revocation with Redis and its fail-closed behaviour
- [ ] Ownership checks and why 404 hides resources
- [ ] Cache-aside, versioned keys, and the rule against caching 404s
- [ ] Atomic Redis operations (`SET NX EX`, `INCR`, `HINCRBY`)
- [ ] Row locks, lock ordering, and conditional updates
- [ ] Integer money and rounding rules
- [ ] Idempotency at three boundaries
- [ ] Webhook signatures, tolerance, deduplication
- [ ] The transactional outbox and at-least-once delivery
- [ ] Retries, jitter, dead letters
- [ ] The order state machine
- [ ] Upload validation and re-encoding
- [ ] Fail-open versus fail-closed per feature
- [ ] Liveness versus readiness
- [ ] The OWASP mapping in Part A36
