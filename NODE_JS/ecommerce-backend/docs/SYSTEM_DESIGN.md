# ShopWave E-commerce Backend: System Design

> **What this document is:** the plan and design written *before* the code, plus the design the code now implements.
> It has a High-Level Design (HLD), a Low-Level Design (LLD), the database schema (ER diagram), the API surface, the security model, and the free resources used.
> Diagrams are [Mermaid](https://mermaid.js.org/) blocks. GitHub renders them natively. In VS Code, use a Mermaid preview extension.

---

## 1. Goals and non-goals

**Goals**

- A production-style REST API for an online store: catalog, cart, checkout, orders, payments, invoices, reviews, coupons, admin.
- Authentication (email/password, phone OTP, email verification, password reset, rotating sessions) and authorization (role-based permissions plus ownership checks).
- Redis (Upstash) for caching, carts, idempotency, rate limiting, OTP storage, and fast session revocation.
- PostgreSQL as the source of truth, with transactions, row locks, and constraints that prevent overselling and double charges.
- File uploads (product images, avatars) into a folder layout, invoices as PDFs, emails and SMS through providers that are free to use.
- Dummy data (seed) so the app can be explored immediately.

**Non-goals (for this version)**

- A React frontend (the API is designed so a React app can call it, and that is the next project).
- Multi-region deployment, Kubernetes, and Kafka. Section 14 explains when they become necessary.
- Real money movement. Payments use a mock provider by default and Stripe test mode when keys are added.

---

## 2. Requirements

### 2.1 Functional

| Area | Requirement |
|---|---|
| Identity | Register with email and password, verify email, log in, log out (one session or all), refresh sessions, reset forgotten password, log in with a phone OTP |
| Authorization | Three roles: `CUSTOMER`, `SELLER` (manages only their own products), `ADMIN` (everything). Suspended users are blocked |
| Catalog | Categories, products (search, filter, sort, paginate), product images (upload, delete), soft delete |
| Cart | Add, change, remove items. Stored in Redis with a TTL. Prices are always re-read from the database at checkout |
| Checkout | Idempotent order creation from the cart. Stock reservation, coupon application, tax and shipping, payment intent |
| Payments | Create intent, webhook with signature verification and deduplication, retry payment, refunds (admin), auto-cancel of unpaid orders |
| Orders | Status state machine, history, customer cancellation rules, admin fulfilment (processing, shipped with tracking, delivered) |
| Invoices | PDF generated after payment, downloadable by the owner or an admin, attached to the confirmation email |
| Notifications | Verification, password reset, order confirmation (with invoice), payment failed, status updates (email). OTP (SMS) |
| Engagement | Reviews (only from verified buyers), wishlist, addresses, coupons |
| Admin | Dashboard stats, user management (role and status), order management, coupon management, audit log, failed-message (dead-letter) retry |

### 2.2 Non-functional (targets)

| Quality | Target | How |
|---|---|---|
| Correctness | No oversell, no double charge, no duplicate orders | Row locks, conditional updates, idempotency keys, unique constraints, webhook dedupe |
| Security | OWASP-aligned authentication and authorization | Argon2id, short access tokens, rotating refresh tokens, RBAC, validation, rate limits (Section 9) |
| Latency | p95 under 300 ms for catalog reads on warm cache | Redis cache-aside with versioned keys |
| Availability | Core reads keep working if Redis is down | Cache bypass to the database (fail open). Writes that must not duplicate fail closed |
| Observability | Every log line carries a request ID. Secrets are redacted | pino, pino-http, redaction paths, health and readiness endpoints |
| Maintainability | Modules with clear boundaries and tests for critical flows | Modular monolith, Vitest and Supertest integration tests |

---

## 3. Free resources used

| Need | Free option used | Notes |
|---|---|---|
| PostgreSQL | Local PostgreSQL 17 on Windows (`localhost:5432`) | Databases `ecommerce_db` and `ecommerce_test`. Docker Compose file included for other machines |
| Redis | [Upstash Redis](https://upstash.com/docs/redis/features/restapi) free tier, REST API | Keys prefixed per environment. Used through `@upstash/redis` |
| Email | [Ethereal](https://ethereal.email/) (Nodemailer test SMTP, no signup, preview URLs). Also any SMTP service (Brevo, Mailtrap, Gmail app password) | Provider chosen by `EMAIL_PROVIDER` |
| SMS | Console provider (default, free). [Textbelt](https://textbelt.com/) free key `textbelt` (one text per day for testing). [Twilio](https://www.twilio.com/docs/messaging/api/message-resource) trial | Provider chosen by `SMS_PROVIDER`. Trial Twilio sends only to verified numbers |
| Payments | Mock provider with Stripe-compatible signed webhooks (offline). [Stripe](https://docs.stripe.com/webhooks) test mode (free) | Provider chosen by `PAYMENT_PROVIDER` |
| Product images | Placeholder images generated locally by sharp (SVG rendered to PNG, then re-encoded to WebP) | No external service. The seed passes them through the same upload pipeline as real images |
| File storage | Local disk behind a `StorageDriver` interface | S3 or Cloudflare R2 (free tiers) are a later swap |
| PDF invoices | PDFKit (open source, no service) | Built-in fonts, so no font files are needed |
| CI | GitHub Actions workflow (free for public repositories) | Runs typecheck and tests against a Postgres service container |

---

## 4. Capacity estimate (assumptions, not measurements)

| Item | Assumption | Result |
|---|---|---|
| Registered users | 100,000 | Users table about 30 MB |
| Daily active users | 5,000 (5%) | About 0.3 requests per second on average |
| Daily traffic | 50,000 catalog reads, 5,000 cart writes, 1,000 orders | About 15 requests per second at peak (assume 20x average). Target 100 per second on one small instance, with headroom |
| Orders growth | 1,000 per day, about 2 KB per order with items | About 0.7 GB per year. One PostgreSQL node is enough for years |
| Cache size | 10,000 product list and detail entries at about 5 KB each | About 50 MB, far below the free-tier memory limit |
| Redis commands | About 5 to 10 commands per request | Watch the Upstash command quota. Keep cache TTLs and limiter calls lean |

These numbers are design assumptions for sizing. They were not load-tested in this repository.

---

## 5. High-Level Design (HLD)

### 5.1 System context

```mermaid
flowchart LR
    subgraph Clients
        WEB["Web or SPA client"]
        MOB["Mobile client"]
        ADM["Admin tools and Postman"]
    end

    subgraph API["Node.js API (modular monolith, Express 5)"]
        MW["Middleware: helmet, cors, request id, authenticate, rate limit"]
        MODS["Modules: auth, users, catalog, cart, orders, payments, admin"]
    end

    subgraph WORKER["Background worker (same codebase, separate process)"]
        OBX["Outbox poller: emails, SMS, invoices"]
        SWP["Sweeper: expire unpaid orders, release stock"]
    end

    PG[("PostgreSQL 17: source of truth")]
    RD[("Upstash Redis: cache, cart, idempotency, rate limits, OTP")]
    FS[("Storage folders: uploads and private invoices")]
    MAIL["Email: Ethereal or SMTP"]
    SMS["SMS: console, Textbelt or Twilio"]
    PSP["Payments: mock or Stripe test mode"]

    WEB -->|HTTPS JSON| MW
    MOB -->|HTTPS JSON| MW
    ADM -->|HTTPS JSON| MW
    MW --> MODS
    MODS --> PG
    MODS --> RD
    MODS --> FS
    MODS -->|create intent, refund| PSP
    PSP -->|signed webhook| MW
    OBX --> PG
    OBX --> MAIL
    OBX --> SMS
    OBX --> FS
    SWP --> PG
    SWP --> RD
```

### 5.2 Components and responsibilities

| Component | Responsibility | Scales by |
|---|---|---|
| API process | HTTP handling, validation, authorization, business rules, synchronous reads and writes | Running more copies behind a load balancer (stateless) |
| Worker process | Sends emails and SMS, generates invoices, expires unpaid orders | Running more copies (leases and locks prevent double work) |
| PostgreSQL | Orders, stock, payments, users, sessions, outbox. Consistency comes from transactions | Vertical scaling first, read replicas later |
| Upstash Redis | Cache, carts, idempotency records, rate-limit counters, OTP codes, revocation flags | Managed by Upstash |
| Storage | Public images (served) and private invoices (never served directly) | Object storage later |
| Providers | Email, SMS, payments | Behind interfaces, so they can be swapped by config |

### 5.3 Why a modular monolith

- One deployment, one database transaction boundary. Checkout touches stock, orders, payments, and coupons in a single ACID transaction. That is hard across microservices.
- Modules have strict boundaries (Section 6.1), so any module can be extracted into a service later if needed.
- Operational cost is low: one codebase, one pipeline, one set of logs.

### 5.4 Synchronous and asynchronous paths

- **Synchronous:** the HTTP request path (auth, catalog, cart, checkout, order reads).
- **Asynchronous:** the transactional outbox. Business transactions insert `outbox_messages` rows. The worker sends emails and SMS, and generates invoices. Retries use exponential backoff with jitter.
- **Webhook-driven:** payment outcomes arrive as signed webhooks and are processed idempotently.

---

## 6. Low-Level Design (LLD)

### 6.1 Project structure and layering

```
ecommerce-backend/
├── docs/                      design doc, concepts doc, OpenAPI contract
├── drizzle/                   generated SQL migrations (committed)
├── src/
│   ├── server.ts              HTTP bootstrap, graceful shutdown
│   ├── worker.ts              background worker entrypoint
│   ├── app.ts                 Express app factory (middleware, routes)
│   ├── config/env.ts          zod-validated environment variables
│   ├── lib/                   logger, errors, crypto, money, pagination, ids
│   ├── db/                    pg pool, drizzle instance, schema/, migrate, seed
│   ├── redis/                 Upstash client, cache-aside, idempotency, rate limits
│   ├── rbac/permissions.ts    role to permission matrix
│   ├── middleware/            authenticate, authorize, rateLimit, upload, errorHandler, notFound, requestId
│   └── modules/
│       ├── auth/              register, login, refresh, OTP, verification, reset, sessions
│       ├── users/             profile, avatar
│       ├── addresses/
│       ├── catalog/           categories, products, images, product queries and cache
│       ├── reviews/
│       ├── wishlist/
│       ├── cart/              Redis hash per user
│       ├── coupons/
│       ├── orders/            checkout, order state machine, cancellation
│       ├── payments/          providers (mock, stripe), intents, webhooks, refunds
│       ├── invoices/          PDFKit generation
│       ├── files/             StorageDriver interface and local driver
│       ├── notifications/     email and SMS providers, templates
│       ├── outbox/            enqueue, worker loop, handlers, sweeper
│       ├── admin/             stats, users, audit log, dead letters
│       └── health/            liveness and readiness
├── tests/                     Vitest and Supertest integration tests
└── .github/workflows/ci.yml   typecheck, tests, npm audit
```

**Layering rules**

1. Routes validate input (zod) and map HTTP to service calls. They contain no SQL and no business rules.
2. Services hold business rules and transactions. They never read `req` or `res`.
3. Repositories (Drizzle queries) live inside each module's service file for this size of project. Cross-module access goes through the other module's service, never its tables directly.
4. Infrastructure (Redis, storage, providers) sits behind small interfaces so tests can swap in fakes.

```mermaid
flowchart TB
    R["Routes: zod validation, HTTP mapping"] --> S["Services: business rules, transactions"]
    S --> DB["Drizzle and PostgreSQL"]
    S --> RC["Redis helpers: cache, idempotency, limits, cart"]
    S --> OB["Outbox: enqueue in same transaction"]
    S --> PV["Providers: payments, email, SMS, storage"]
    MW["Middleware: authenticate, authorize, rate limit"] --> R
    EH["Error handler: AppError to JSON envelope"] -.-> R
```

### 6.2 Request lifecycle

1. `requestId` middleware assigns `X-Request-Id` (reuses the client's value if it is a safe string).
2. `pino-http` logs the request, with secrets redacted.
3. `helmet`, CORS allowlist, JSON body limit (100 kb).
4. Global rate limit per IP (Redis, fixed window). Fails open if Redis is down.
5. `authenticate` (for protected routes): verifies the access JWT, checks revocation keys, loads the principal (role, status) from a 60-second Redis cache.
6. `authorize(permission)`, then ownership checks inside the service.
7. Route handler: zod parse, service call, JSON envelope.
8. Errors: `AppError` maps to its status code. Zod errors become 422. Unknown errors become 500 without internals.

### 6.3 Authentication design

**Access token:** HS256 JWT, 15 minutes, claims `sub` (user id), `sid` (session id), `role`, `iat`, `exp`, `iss`, `aud`, `jti`. Verification pins the algorithm and checks issuer and audience.

**Refresh token:** 32 random bytes, base64url. Only its SHA-256 hash is stored, in the `refresh_tokens` table, scoped to a session. It lasts 30 days.

**Rotation and reuse detection (RFC 9700 recommends refresh-token rotation):** each refresh marks the presented token as used and issues a new one. Presenting a token that was already used means it was stolen or replayed, so the whole session is revoked.

**Immediate revocation:** access tokens cannot be deleted, so ending a session sets `auth:revoked:{sid}` in Redis for the access token's lifetime plus a 60-second margin. `logout-all`, password reset and admin suspension set that flag for every active session of the user, so every device stops working at once. (The first design used a per-user "cutoff" timestamp. Per-session flags were chosen instead, because they are precise and need only one Redis read per request.)

**Cookies:** the refresh token is also set as `refresh_token`, with `HttpOnly`, `Secure` in production, `SameSite=Strict`, and `Path=/api/v1/auth`.

**Passwords:** Argon2id with memory 19456 KiB (19 MiB), 2 iterations, parallelism 1. These are the minimums in the [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Length rule 8 to 128 characters, with no forced composition rules, as the [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) recommends. A dummy hash is verified when the email is unknown, so response timing does not reveal which emails exist.

**Login lockout:** 5 failed attempts within 15 minutes lock that email (counter key uses a SHA-256 of the email, so no PII is stored in Redis keys). A locked email gets 429 `LOCKED` with `Retry-After`.

**Phone OTP login:** 6-digit code from `crypto.randomInt`, stored as an HMAC in Redis with a 5-minute TTL and an attempt counter (max 5). Sending is limited to 3 per phone per 10 minutes. A new user is created on first successful verification.

**Email verification and password reset:** random tokens stored as SHA-256 hashes in `auth_tokens`, single use, 24 hours (verify) and 30 minutes (reset). `forgot-password` always returns 202 to prevent account enumeration.

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant API as Auth API
    participant R as Redis
    participant DB as PostgreSQL
    C->>API: POST /auth/login with email and password
    API->>R: GET lockout counter for hash of email
    alt locked
        API-->>C: 429 LOCKED with Retry-After
    else not locked
        API->>DB: find user by email
        API->>API: Argon2id verify, dummy hash if user missing
        alt wrong password
            API->>R: INCR lockout counter, set 15 min TTL
            API-->>C: 401 INVALID_CREDENTIALS
        else correct and ACTIVE
            API->>R: DEL lockout counter
            API->>DB: INSERT session and first refresh token
            API-->>C: 200 access token, refresh cookie
        end
    end
```

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant API as Auth API
    participant DB as PostgreSQL
    participant R as Redis
    C->>API: POST /auth/refresh with refresh token
    API->>DB: SELECT refresh token by hash
    alt unknown token
        API-->>C: 401 INVALID_REFRESH
    else token already used (reuse)
        API->>DB: revoke session and all its tokens
        API->>R: SET auth:revoked for sid
        API-->>C: 401 TOKEN_REUSED
    else valid and unused
        API->>DB: UPDATE used_at WHERE used_at IS NULL (atomic claim)
        API->>DB: INSERT new refresh token in same session
        API-->>C: 200 new access token and new refresh token
    end
```

### 6.4 Authorization (RBAC plus ownership)

Permissions are strings (for example `product:update:own`). Roles map to permission sets in `rbac/permissions.ts`. `authorize(permission)` checks the set. Ownership (`own` versus `any`) is checked in the service, because only the service knows which seller owns a product.

| Capability | CUSTOMER | SELLER | ADMIN |
|---|---|---|---|
| Browse catalog, reviews, categories | Yes | Yes | Yes |
| Own profile, addresses, cart, wishlist | Yes | Yes | Yes |
| Checkout, own orders, cancel own order (when allowed), own invoices | Yes | Yes | Yes |
| Write reviews (verified buyer only) | Yes | Yes | Yes |
| Create products, update or delete own products, upload their images | No | Yes | Yes (any product) |
| Manage categories and coupons | No | No | Yes |
| View all orders, change order status, refund | No | No | Yes |
| Manage users (role, status), audit log, stats, dead letters | No | No | Yes |

A suspended account gets 403 `ACCOUNT_SUSPENDED` on every request, through the principal cache. The cache is cleared when an admin changes the account.

### 6.5 Catalog, cache, and search

- **Listing:** `GET /products` takes `q`, `category`, `minPrice`, `maxPrice`, `sort`, `page`, `limit` (max 100). Search uses `ILIKE` on name and description, with an index for scale. A full-text index (Postgres `tsvector`, or OpenSearch later) is the next step.
- **Cache-aside:** list pages are cached for 60 seconds, detail pages for 300 seconds.
- **Versioned keys:** every catalog write increments `catalog:version`. List keys include that version, so old pages stop being served at once and expire naturally. This avoids scanning and deleting many keys.
- **Detail invalidation:** an update or delete on a product removes `cache:product:{slug}` explicitly.

### 6.6 Cart (Redis hash)

- Key `cart:{userId}` is a hash of `productId` to `quantity`, with a 30-day TTL refreshed on each write.
- Limits: 50 distinct lines, quantity 1 to 10 per line.
- `GET /cart` reads the hash, then loads the current product rows from PostgreSQL. It returns current prices, stock status, and "unavailable" flags for delisted products. Totals are computed on the server.
- Carts are ephemeral by design. Losing one is annoying but not a financial error, and checkout re-validates everything.

### 6.7 Checkout

Checkout is the most important flow. It has three guarantees:

1. **Idempotent:** the same `Idempotency-Key` never creates two orders. Redis stores the request hash and state (processing, then done for 24 hours). A DB unique constraint on `(user_id, idempotency_key)` is the durable backstop if Redis loses the record.
2. **No oversell:** products are locked with `SELECT ... FOR UPDATE` in ascending id order (which avoids deadlocks). Stock is decremented with `UPDATE ... WHERE stock >= qty`.
3. **Atomic:** stock, coupon redemption, order, items, history, and payment rows commit together or not at all.

The payment provider is called **after** commit. An external call inside a database transaction risks a dangling intent if the commit fails. If the provider call fails, the order stays `PENDING_PAYMENT` and the client can call `POST /orders/:id/payment` to retry.

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant API as Orders API
    participant R as Redis
    participant DB as PostgreSQL
    participant PSP as Payment provider
    C->>API: POST /orders with Idempotency-Key and addressId
    API->>R: SET idem key NX (processing lock)
    alt key already completed with same request
        API-->>C: 201 replayed stored response
    else key processing or different request
        API-->>C: 409 in progress or 422 key reused
    else lock acquired
        API->>R: HGETALL cart
        API->>DB: BEGIN, SELECT products FOR UPDATE ordered by id
        API->>DB: check PUBLISHED status and stock, compute prices
        API->>DB: UPDATE stock WHERE stock >= qty
        API->>DB: redeem coupon with conditional update, insert redemption
        API->>DB: INSERT order, order items, history, payment PENDING
        API->>DB: COMMIT
        API->>PSP: create payment intent (outside transaction)
        API->>DB: store providerRef, status REQUIRES_ACTION
        API->>R: HDEL cart, store idempotency response for 24 hours
        API-->>C: 201 order and payment client data
    end
```

**Money math** (integers, cents, so no floating-point drift):

- `discount`: percent coupons use `floor(subtotal × percent / 100)`. Fixed coupons are capped at the subtotal.
- `tax = round((subtotal − discount) × TAX_RATE_BPS / 10000)`. Default 1000 basis points, which is 10%.
- `shipping = 0` when the taxable amount reaches `FREE_SHIPPING_THRESHOLD_CENTS`, otherwise `SHIPPING_FEE_CENTS`.
- `total = taxable + tax + shipping`.

### 6.8 Payments and webhooks

**Provider interface:** `createIntent`, `refund`, `verifyWebhook(rawBody, headers)`, `parseEvent`. Two implementations:

- **mock:** creates local intents. It signs its webhooks with the same scheme as Stripe, sent in the `x-webhook-signature` header (`t=…,v1=HMAC-SHA256(t + "." + rawBody)`). A dev-only endpoint triggers a signed "payment succeeded" or "failed" event through the same verification code path. This means the webhook logic is tested without any external service.
- **stripe:** uses the official SDK. Intents are created with metadata `orderId` and `paymentId`. Webhooks are verified with `stripe.webhooks.constructEvent(rawBody, signature, secret)`. Stripe requires the raw body for verification (confirmed in the [Stripe webhooks docs](https://docs.stripe.com/webhooks)).

**Webhook rules:**

- The route reads the **raw body** (`express.raw`), mounted before the JSON parser.
- Timestamp tolerance is 300 seconds, the default of Stripe's libraries.
- Each event is inserted into `payment_events` with a unique `(provider, event_id)`. A duplicate delivery is acknowledged with 200 and does nothing. This is required, because providers retry.
- Success and failure updates happen in the same transaction as the outbox rows. An order that is already cancelled (for example, paid after the timeout) is flagged for manual refund instead of being silently reopened.

```mermaid
sequenceDiagram
    autonumber
    participant PSP as Payment provider
    participant API as Webhook route
    participant DB as PostgreSQL
    participant W as Outbox worker
    PSP->>API: POST /webhooks/provider with signature header and raw body
    API->>API: verify HMAC and timestamp within 300 seconds
    alt bad signature or stale timestamp
        API-->>PSP: 400 rejected
    else valid
        API->>DB: BEGIN, INSERT payment_events ON CONFLICT DO NOTHING
        alt duplicate event id
            API->>DB: COMMIT with no changes
            API-->>PSP: 200 duplicate acknowledged
        else new event
            API->>DB: payment SUCCEEDED, order PAID, paidAt set
            API->>DB: INSERT outbox INVOICE_GENERATE
            API->>DB: COMMIT
            API-->>PSP: 200 received
            W->>DB: claim outbox rows with lease
            W->>W: generate PDF, enqueue confirmation email with attachment
        end
    end
```

### 6.9 Order and payment state machines

Transitions are enforced in one function (`transitionOrder`). Each transition has its side effects (restock, refund, notification) in the same place, so no code path can skip them.

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: checkout
    PENDING_PAYMENT --> PAID: payment succeeded
    PENDING_PAYMENT --> CANCELLED: timeout or customer cancel (restock)
    PAID --> PROCESSING: admin starts fulfilment
    PAID --> CANCELLED: cancel (refund, restock)
    PAID --> REFUNDED: admin refund (restock)
    PROCESSING --> SHIPPED: admin adds tracking number
    PROCESSING --> CANCELLED: cancel (refund, restock)
    PROCESSING --> REFUNDED: admin refund (restock)
    SHIPPED --> DELIVERED
    DELIVERED --> REFUNDED: return accepted (no restock, goods left)
    CANCELLED --> [*]
    REFUNDED --> [*]
```

```mermaid
stateDiagram-v2
    [*] --> PENDING: payment row created
    PENDING --> REQUIRES_ACTION: provider intent created
    REQUIRES_ACTION --> SUCCEEDED: webhook succeeded
    REQUIRES_ACTION --> FAILED: webhook failed
    FAILED --> REQUIRES_ACTION: customer retries (new intent)
    SUCCEEDED --> REFUNDED: refund issued
    PENDING --> CANCELED: order timed out
    REQUIRES_ACTION --> CANCELED: order timed out
```

### 6.10 Transactional outbox and worker

Sending an email inside a database transaction is unsafe. The email might go out and the transaction might roll back. Or the transaction might commit and the email might never be sent. The outbox pattern fixes this. The business transaction writes an `outbox_messages` row in the same commit. A worker delivers it afterwards, with at-least-once semantics. Handlers are idempotent, so a retry is harmless.

```mermaid
flowchart LR
    T["Business transaction commits"] -->|same transaction| O[("outbox_messages")]
    W["Worker polls every 2 seconds"] -->|"claim rows with FOR UPDATE SKIP LOCKED and a lease"| O
    W --> H{"Handler by topic"}
    H -->|EMAIL_SEND| E["Email provider"]
    H -->|SMS_SEND| S["SMS provider"]
    H -->|INVOICE_GENERATE| P["PDF generator"]
    E --> OK["Mark SENT, scrub payload (tokens removed)"]
    S --> OK
    P --> OK
    H -->|error| R["attempts plus 1, backoff with jitter"]
    R -->|attempts at max| DL["FAILED: dead letter, visible to admin"]
    R -->|retry later| O
```

- **Lease:** a claimed row is invisible to other workers until its lease expires (2 minutes). If a worker crashes, the row becomes claimable again.
- **Backoff:** `min(2^attempt seconds, 1 hour)` plus random jitter. Maximum 8 attempts, then a dead letter.
- **Scrubbing:** verification and reset tokens are in the payload only until delivery. Successful rows have the payload cleared, so tokens do not sit in the database.

**Expiry sweeper:** every 60 seconds, the worker finds `PENDING_PAYMENT` orders older than `ORDER_PAYMENT_TIMEOUT_MINUTES` (30 by default). In one transaction it cancels them, restores stock, deletes coupon redemptions so the coupon can be reused, and cancels their payments. Only one worker runs the sweep at a time, using a PostgreSQL advisory lock (`pg_try_advisory_xact_lock`).

### 6.11 Files, folders, and invoices

```
storage/
├── uploads/                       public, served read-only at /uploads (cache-friendly)
│   ├── products/{productId}/{uuid}.webp
│   └── avatars/{userId}/{uuid}.webp
├── private/                       never served directly, streamed after an authorization check
│   └── invoices/{yyyy}/{mm}/{orderNumber}.pdf
└── outbox/                        console providers write emails (.html) and SMS (.log) here
```

**Upload pipeline:**

1. Multer keeps the file in memory. Limits: 5 MB per file, 5 files per request.
2. Magic-byte check. The first bytes must match JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), or WebP (`RIFF....WEBP`). The `Content-Type` header is not trusted.
3. Re-encoding with sharp to WebP (max 1600 px, plus a 400 px thumbnail). This strips EXIF metadata, including GPS data, and removes payloads hidden in file formats.
4. Random file names (UUIDs). The original file name is never used on disk.
5. The `StorageDriver` writes the file and returns a storage key. Only the key goes into the database.

**Invoices:** PDFKit renders company header, invoice number (`INV-{orderNumber}`), bill-to address snapshot, line items, discount, tax, shipping, and total. The PDF is written to `private/`. The download endpoint checks ownership or admin role before streaming. The confirmation email attaches the same file.

### 6.12 Notifications

| Channel | Provider (configured by env) | Used for |
|---|---|---|
| Email | `ethereal` (free test SMTP with preview links), `smtp` (Brevo, Mailtrap, Gmail app password), `console` (writes HTML files to `storage/outbox`), `memory` (tests) | Verification, password reset, order confirmation with invoice, payment failed, order status |
| SMS | `console` (default), `textbelt` (free key), `twilio` (trial), `memory` (tests) | Login OTP |

Templates are plain functions that return HTML and text. Each send goes through the outbox. Time-sensitive OTP messages are high priority (the poll interval is short).

### 6.13 Redis key design

All keys are prefixed `ecom:{REDIS_KEY_PREFIX}:` so dev, test, and prod can share one Upstash database safely. Tests use their own prefix and never call `FLUSHDB`.

| Key pattern | Type | TTL | Purpose | Fails when Redis is down |
|---|---|---|---|---|
| `catalog:version` | counter | none | Bumped on catalog writes. Part of list keys | Treated as 0 (cache bypass) |
| `cache:products:list:{ver}:{hash}` | JSON string | 60 s | Product list pages | Bypass to PostgreSQL |
| `cache:product:{slug}` | JSON string | 300 s | Product detail | Bypass to PostgreSQL |
| `cache:principal:{userId}` | JSON string | 60 s | Role and status for auth checks | Bypass to PostgreSQL |
| `cache:stats:admin` | JSON string | 60 s | Dashboard numbers | Bypass to PostgreSQL |
| `cart:{userId}` | hash (productId to qty) | 30 days, sliding | Shopping cart | 503 (cart is unavailable) |
| `idem:checkout:{userId}:{key}` | JSON string | 120 s while processing, 24 h when done | Idempotent checkout | 503 (fail closed, to prevent duplicate orders) |
| `auth:fail:{sha256(email)}` | counter | 15 min | Login lockout | Fail open (logged) |
| `auth:revoked:{sid}` | flag | access token lifetime plus 60 s | Blocks the access tokens of one session. Logout, logout-all, password reset and suspension set it | Fail closed on auth (503) |
| `otp:login:{phone}` | JSON `{hash, attempts}` | 5 min | Phone login OTP | 503 |
| `rl:*` (Upstash Ratelimit) | counters | window length | Rate limits per IP, per phone, per email | Fail open (logged) |

### 6.14 Error model

All errors use one envelope:

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Some items are no longer available in the requested quantity",
    "details": [{ "productId": "…", "available": 2, "requested": 3 }],
    "requestId": "b1c2…"
  }
}
```

Codes: `VALIDATION_ERROR` (422), `UNAUTHENTICATED` (401), `INVALID_CREDENTIALS` (401), `TOKEN_REUSED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `EMAIL_NOT_VERIFIED` (403), `NOT_FOUND` (404), `CONFLICT` (409), `CHECKOUT_IN_PROGRESS` (409), `INSUFFICIENT_STOCK` (409), `INVALID_COUPON` (422), `IDEMPOTENCY_KEY_REUSED` (422), `LOCKED` (429), `RATE_LIMITED` (429), `PAYLOAD_TOO_LARGE` (413), `UNSUPPORTED_MEDIA_TYPE` (415), `INTERNAL` (500).

---

## 7. Data design

### 7.1 Entity relationship diagram

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : has
    SESSIONS ||--o{ REFRESH_TOKENS : rotates
    USERS ||--o{ AUTH_TOKENS : receives
    USERS ||--o{ ADDRESSES : owns
    USERS ||--o{ PRODUCTS : sells
    CATEGORIES ||--o{ CATEGORIES : parent_of
    CATEGORIES ||--o{ PRODUCTS : classifies
    PRODUCTS ||--o{ PRODUCT_IMAGES : has
    PRODUCTS ||--o{ REVIEWS : receives
    USERS ||--o{ REVIEWS : writes
    USERS ||--o{ WISHLIST_ITEMS : saves
    PRODUCTS ||--o{ WISHLIST_ITEMS : saved_in
    USERS ||--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : contains
    ORDERS ||--o{ ORDER_STATUS_HISTORY : logs
    ORDERS ||--o{ PAYMENTS : paid_by
    COUPONS ||--o{ COUPON_REDEMPTIONS : redeemed_as
    ORDERS ||--o| COUPON_REDEMPTIONS : uses
    USERS ||--o{ COUPON_REDEMPTIONS : redeems
    PRODUCTS ||--o{ ORDER_ITEMS : snapshotted_as
    USERS ||--o{ AUDIT_LOGS : acts

    USERS {
        uuid id PK
        text email UK
        text phone UK
        text name
        text password_hash
        text role
        text status
        timestamptz email_verified_at
        timestamptz phone_verified_at
        timestamptz created_at
    }
    SESSIONS {
        uuid id PK
        uuid user_id FK
        text user_agent
        text ip
        timestamptz last_used_at
        timestamptz revoked_at
        timestamptz expires_at
    }
    REFRESH_TOKENS {
        uuid id PK
        uuid session_id FK
        text token_hash UK
        timestamptz used_at
        timestamptz expires_at
    }
    AUTH_TOKENS {
        uuid id PK
        uuid user_id FK
        text type
        text token_hash UK
        timestamptz expires_at
        timestamptz used_at
    }
    ADDRESSES {
        uuid id PK
        uuid user_id FK
        text full_name
        text line1
        text city
        text postal_code
        text country
        bool is_default
    }
    CATEGORIES {
        uuid id PK
        uuid parent_id FK
        text name
        text slug UK
    }
    PRODUCTS {
        uuid id PK
        uuid seller_id FK
        uuid category_id FK
        text name
        text slug UK
        text sku UK
        int price_cents
        int stock
        text status
        int rating_sum
        int rating_count
        timestamptz deleted_at
    }
    PRODUCT_IMAGES {
        uuid id PK
        uuid product_id FK
        text storage_key
        text mime_type
        int position
    }
    REVIEWS {
        uuid id PK
        uuid product_id FK
        uuid user_id FK
        int rating
        text body
    }
    WISHLIST_ITEMS {
        uuid user_id PK
        uuid product_id PK
        timestamptz created_at
    }
    COUPONS {
        uuid id PK
        text code UK
        text kind
        int value
        int min_subtotal_cents
        int max_redemptions
        int redeemed_count
        bool active
        timestamptz expires_at
    }
    COUPON_REDEMPTIONS {
        uuid id PK
        uuid coupon_id FK
        uuid user_id FK
        uuid order_id FK
    }
    ORDERS {
        uuid id PK
        text order_number UK
        uuid user_id FK
        text status
        int subtotal_cents
        int discount_cents
        int tax_cents
        int shipping_cents
        int total_cents
        text currency
        jsonb shipping_address
        text idempotency_key
        text invoice_key
        timestamptz expires_at
        timestamptz paid_at
    }
    ORDER_ITEMS {
        uuid id PK
        uuid order_id FK
        uuid product_id FK
        text product_name
        text sku
        int unit_price_cents
        int quantity
        int line_total_cents
    }
    ORDER_STATUS_HISTORY {
        uuid id PK
        uuid order_id FK
        text from_status
        text to_status
        uuid actor_id
        text note
    }
    PAYMENTS {
        uuid id PK
        uuid order_id FK
        text provider
        text provider_ref
        text status
        int amount_cents
        text currency
    }
    PAYMENT_EVENTS {
        uuid id PK
        text provider
        text event_id
        text type
        jsonb payload
        timestamptz processed_at
    }
    OUTBOX_MESSAGES {
        uuid id PK
        text topic
        jsonb payload
        text status
        int attempts
        timestamptz available_at
        text last_error
    }
    AUDIT_LOGS {
        uuid id PK
        uuid actor_id
        text action
        text entity_type
        text entity_id
        jsonb metadata
        timestamptz created_at
    }
```

### 7.2 Tables, constraints, and indexes

| Table | Key constraints and indexes | Why |
|---|---|---|
| `users` | `email` unique (stored lowercase), `phone` unique, `role` and `status` enums | One account per email and per phone. Phone-only accounts have a null email |
| `auth_tokens` | `token_hash` unique, index on `(user_id, type)` | Single-use verification and reset tokens. Only hashes are stored |
| `sessions` | index on `(user_id)`, `revoked_at` | "Log out all", and listing a user's devices |
| `refresh_tokens` | `token_hash` unique, index on `session_id` | Reuse detection needs the used token history |
| `addresses` | partial unique index `(user_id) WHERE is_default` | At most one default address per user |
| `categories` | `slug` unique, `parent_id` nullable | Tree of categories |
| `products` | `slug` unique, `sku` unique, CHECK `price_cents >= 0`, CHECK `stock >= 0`, index `(status, category_id)`, index `(price_cents)`, `deleted_at` | No negative stock is possible at the database level, even with bugs in code |
| `product_images` | index `(product_id, position)` | Ordered gallery |
| `reviews` | unique `(product_id, user_id)`, CHECK `rating BETWEEN 1 AND 5` | One review per buyer per product |
| `wishlist_items` | primary key `(user_id, product_id)` | No duplicates |
| `coupons` | `code` unique (uppercase), CHECK `value > 0` | Codes are case-insensitive |
| `coupon_redemptions` | unique `(coupon_id, user_id)` | "Once per customer" is enforced by the database, not only by code |
| `orders` | `order_number` unique, unique `(user_id, idempotency_key)`, index `(user_id, created_at DESC)`, index `(status, expires_at)` | Idempotency backstop. Fast order history. Fast timeout sweep |
| `order_items` | CHECK `quantity > 0`, index `(order_id)` | Snapshots of name, SKU, and price at purchase time |
| `order_status_history` | index `(order_id, created_at)` | Audit trail of every transition |
| `payments` | unique `(provider, provider_ref)` | A provider reference maps to one payment |
| `payment_events` | unique `(provider, event_id)` | Webhook deduplication |
| `outbox_messages` | index `(status, available_at)` | Worker polling query |
| `audit_logs` | index `(actor_id, created_at)`, index `(entity_type, entity_id)` | Admin investigations |

**Conventions**

- Primary keys are `uuid` with `gen_random_uuid()`. IDs do not reveal order volume, and they can be generated in the app.
- Money is `integer` in minor units (cents). Currency is an ISO 4217 code from config.
- Timestamps are `timestamptz`, stored in UTC.
- `products` is soft-deleted (`deleted_at`) because orders reference it. Order items keep their own snapshots anyway.

### 7.3 Migrations and seed data

- Schema lives in TypeScript (`src/db/schema/*.ts`). `drizzle-kit generate` writes SQL migrations into `drizzle/`. Those files are committed. `npm run db:migrate` applies them.
- The seed (`npm run db:seed`) is deterministic (faker with a fixed seed). It creates an admin, a seller, several customers, categories, 46 products with generated placeholder images, coupons, addresses, wishlists, orders in every status, and reviews. `npm run db:seed -- --reset` truncates first.

Demo accounts (dev only, printed by the seed):

| Role | Email | Password |
|---|---|---|
| ADMIN | `admin@shopwave.test` | `Admin@12345` |
| SELLER | `seller@shopwave.test` | `Seller@12345` |
| CUSTOMER | `customer@shopwave.test` | `Customer@12345` |

---

## 8. API design

**Conventions**

- Base path `/api/v1`. Breaking changes get `/api/v2`.
- JSON in, JSON out. Success: `{ "data": … }`. Lists add `"meta": { "page", "limit", "total", "totalPages" }`.
- Errors use the envelope in Section 6.14.
- Authentication: `Authorization: Bearer <access token>`. Refresh uses the cookie or the JSON body.
- `POST /orders` requires an `Idempotency-Key` header (8 to 128 characters). Retries return the original response with `Idempotent-Replayed: true`.
- Pagination: `page` and `limit` (default 20, max 100). Sorting uses a whitelist.
- Mass-assignment safety: every request schema is `strictObject`, so unknown fields are rejected.

**Endpoint catalogue**

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | Liveness |
| GET | `/ready` | Public | PostgreSQL and Redis checks |
| POST | `/auth/register` | Public | Create account, send verification email. The response is the same for an email that already exists |
| POST | `/auth/verify-email` | Public (token) | Confirm email |
| POST | `/auth/resend-verification` | Public, rate limited | Send a new verification email |
| POST | `/auth/login` | Public, lockout and rate limit | Email and password login |
| POST | `/auth/otp/request` | Public, rate limited | Send SMS OTP |
| POST | `/auth/otp/verify` | Public | Verify OTP, create or log in user |
| POST | `/auth/refresh` | Refresh cookie or body | Rotate tokens |
| POST | `/auth/logout` | Refresh cookie or body | End this session |
| POST | `/auth/logout-all` | Authenticated | End all sessions |
| POST | `/auth/forgot-password` | Public (always 202) | Send reset email |
| POST | `/auth/reset-password` | Public (token) | Set new password, revoke sessions |
| POST | `/auth/change-password` | Authenticated | Change password, revoke other sessions |
| GET | `/auth/sessions` | Authenticated | List own sessions |
| DELETE | `/auth/sessions/:id` | Authenticated | Revoke one of own sessions |
| GET, PATCH | `/users/me` | Authenticated | Profile |
| POST | `/users/me/avatar` | Authenticated | Upload avatar (multipart) |
| GET, POST | `/addresses` | Authenticated | List and create addresses |
| PATCH, DELETE | `/addresses/:id` | Owner | Update and delete address |
| POST | `/addresses/:id/default` | Owner | Make default |
| GET | `/categories` | Public | Category tree |
| POST, PATCH, DELETE | `/categories[/:id]` | ADMIN | Manage categories |
| GET | `/products` | Public (cached) | Search, filter, sort, paginate |
| GET | `/products/:slug` | Public (cached) | Product detail |
| POST | `/products` | SELLER, ADMIN | Create product |
| PATCH, DELETE | `/products/:id` | Owner or ADMIN | Update, soft delete |
| POST | `/products/:id/images` | Owner or ADMIN | Upload images (multipart) |
| DELETE | `/products/:id/images/:imageId` | Owner or ADMIN | Remove image |
| GET | `/products/:id/reviews` | Public | Reviews and summary |
| POST | `/products/:id/reviews` | Verified buyer | Write review |
| DELETE | `/reviews/:id` | Author or ADMIN | Delete review |
| GET | `/wishlist` | Authenticated | List wishlist |
| PUT, DELETE | `/wishlist/:productId` | Authenticated | Add or remove |
| GET | `/cart` | Authenticated | Cart with current prices and totals |
| POST | `/cart/items` | Authenticated | Add item |
| PATCH, DELETE | `/cart/items/:productId` | Authenticated | Change quantity, remove |
| DELETE | `/cart` | Authenticated | Empty cart |
| GET | `/coupons/validate` | Authenticated | Preview discount |
| POST | `/orders` | Verified customer, `Idempotency-Key` | Checkout |
| GET | `/orders` | Authenticated | Own orders |
| GET | `/orders/:id` | Owner or ADMIN | Order detail |
| POST | `/orders/:id/cancel` | Owner | Cancel when the status allows it |
| GET | `/orders/:id/invoice` | Owner or ADMIN | Download PDF |
| GET, POST | `/orders/:id/payment` | Owner | Current payment, or new intent for retry |
| POST | `/webhooks/:provider` | Provider signature | Payment events (raw body) |
| POST | `/payments/mock/:ref/simulate` | Owner or admin, dev only, mock provider | Simulate a signed payment event (404 in production) |
| GET | `/admin/stats` | ADMIN | Dashboard (cached) |
| GET | `/admin/users` | ADMIN | Search users |
| PATCH | `/admin/users/:id` | ADMIN | Change role or status |
| GET | `/admin/orders` | ADMIN | All orders, filterable |
| PATCH | `/admin/orders/:id/status` | ADMIN | Fulfilment transition |
| POST | `/admin/orders/:id/refund` | ADMIN | Refund |
| GET, POST, PATCH, DELETE | `/admin/coupons[/:id]` | ADMIN | Manage coupons |
| GET | `/admin/audit-logs` | ADMIN | Audit trail |
| GET | `/admin/outbox/failed` | ADMIN | Dead letters |
| POST | `/admin/outbox/:id/retry` | ADMIN | Requeue a dead letter |

---

## 9. Security design

**Threat model (short form, STRIDE)**

| Threat | Example in this app | Control |
|---|---|---|
| Spoofing | Stolen password, stolen access token | Argon2id, lockout, short access tokens, revocation keys, refresh reuse detection |
| Tampering | Changing a price in a cart, forging a webhook | Prices re-read from DB. HMAC on webhooks, raw body, tolerance window |
| Repudiation | Admin changes a role and denies it | `audit_logs`, `order_status_history` |
| Information disclosure | Account enumeration, leaking stack traces, leaking tokens in logs | Generic messages, dummy hash, 202 on forgot password, safe errors, log redaction, outbox payload scrubbing |
| Denial of service | Login floods, huge bodies, huge uploads | Rate limits in Redis, 100 kb JSON limit, 5 MB upload limit, lockout |
| Elevation of privilege | Customer hits admin route, seller edits another seller's product | RBAC permissions, ownership check in service, `strictObject` (no mass assignment) |

**Controls (where they live)**

| Control | Location | Reference |
|---|---|---|
| Argon2id with OWASP minimum parameters | `modules/auth/password.ts` | [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) |
| Generic login errors, timing-equal dummy verification | `modules/auth/auth.service.ts` | [OWASP Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) |
| JWT pinned to HS256, issuer and audience checks, 15-minute lifetime | `modules/auth/tokens.ts` | [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519) |
| Refresh rotation with reuse detection | `modules/auth/sessions.ts` | [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) |
| Refresh cookie: HttpOnly, Secure in production, SameSite=Strict | `modules/auth/auth.routes.ts` | OWASP Authentication |
| Input validation with strict schemas | every `*.schemas.ts` | Mass-assignment prevention |
| Parameterized queries only | Drizzle (no string-built SQL) | Injection prevention |
| Upload validation: magic bytes, size, count, re-encode, random names | `middleware/upload.ts`, `modules/files` | Defense in depth |
| Private invoices, authorization before streaming | `modules/invoices` | Broken access control prevention |
| Webhook HMAC, raw body, 300-second tolerance, event dedupe | `modules/payments/webhooks.ts` | [Stripe webhooks](https://docs.stripe.com/webhooks) |
| Helmet, CORS allowlist, body size limits, `trust proxy` setting | `app.ts` | Secure headers |
| Secrets validated at startup, production refuses weak JWT secret | `config/env.ts` | Secrets management |
| Log redaction (authorization, cookie, password, token fields) | `lib/logger.ts` | PII and secret leakage |
| Audit trail for admin actions | `modules/admin/audit.ts` | Accountability |
| Dependency scan in CI | `.github/workflows/ci.yml` (`npm audit`) | Supply chain |

**Known limits (honest list)**

- Access tokens are signed with a shared secret (HS256). Multi-service setups would use asymmetric keys (RS256 or EdDSA).
- Rate limits and lockout use Redis, so a Redis outage weakens them (fail open, by design, and logged).
- No CAPTCHA yet, so bot defence is limited to rate limits.
- No MFA beyond phone OTP login. TOTP is listed in the roadmap.

---

## 10. Reliability and concurrency

### 10.1 Failure modes

| Failure | Effect | Behaviour |
|---|---|---|
| Upstash Redis unreachable | Cache misses, cart and checkout affected | Cache bypasses to PostgreSQL. Rate limits fail open. Cart and checkout return 503 (fail closed) |
| PostgreSQL unreachable | All writes and reads fail | `/ready` returns 503. Requests return 503. Worker pauses and retries |
| Email provider down | Emails delayed | Outbox retries with backoff. Dead letter after 8 attempts, visible to admins |
| SMS provider down | OTP delayed | Outbox retry. User can request another OTP (rate limited) |
| Payment webhook delayed or lost | Order stays `PENDING_PAYMENT` | Customer can see status and retry. Sweeper cancels after 30 minutes. A late success is flagged for manual refund |
| Duplicate webhook delivery | Same event twice | `payment_events` unique key, so the second delivery does nothing |
| Double-click on checkout | Two order requests | Redis lock plus `Idempotency-Key`, backed by a DB unique key |
| Worker crashes mid-job | Message stuck | Lease expires, another worker reclaims it. Handlers are idempotent |
| Two workers run the sweep | Stock released twice | Advisory lock, and stock release happens in the same transaction as the status change |

### 10.2 How oversell is prevented

1. Product rows are locked with `FOR UPDATE` in ascending id order (no deadlocks between two checkouts).
2. Stock is decremented with a conditional `UPDATE ... WHERE stock >= qty`, so even a buggy read cannot go negative.
3. A CHECK constraint on `stock >= 0` backs up the code.
4. The whole checkout is one transaction, so a failure anywhere releases everything.

### 10.3 Idempotency at three boundaries

| Boundary | Mechanism |
|---|---|
| Client to `POST /orders` | `Idempotency-Key` in Redis (24 hours), plus unique `(user_id, idempotency_key)` in `orders` |
| Provider to webhook | `payment_events` unique `(provider, event_id)` |
| Worker to email and SMS | At-least-once delivery, with handlers that tolerate repeats (the outbox row is marked SENT only after the provider accepts the message) |

---

## 11. Observability and operations

- **Logs:** JSON in production (pretty printed in development). Every line has `reqId`, and `pino-http` logs method, path, status, and duration.
- **Health:** `/health` is liveness only. `/ready` checks PostgreSQL (`SELECT 1`) and Redis (`PING`) with timeouts. Load balancers use `/ready`.
- **Metrics (roadmap):** Prometheus endpoint with request duration, outbox backlog, and webhook counts.
- **Errors (roadmap):** Sentry has a free tier. It fits here with one env var.
- **Runbook hints:** a growing outbox backlog means email provider trouble. Many `CHECKOUT_IN_PROGRESS` responses mean a client retry storm. A rising `INSUFFICIENT_STOCK` rate means the catalog needs restocking.

---

## 12. Deployment

| Environment | How |
|---|---|
| Local development | `npm install`, `.env` (see `.env.example`), `npm run db:migrate`, `npm run db:seed`, `npm run dev`, `npm run worker` in a second terminal |
| Docker (any machine) | `docker compose up` starts PostgreSQL 17 and the API. The Dockerfile is multi-stage, runs as a non-root user, and has a health check |
| CI | GitHub Actions: `npm ci`, typecheck, `npm audit --omit=dev`, tests against a PostgreSQL service container |
| Production (suggested) | Two process types from one image (`node dist/server.js` and `node dist/worker.js`). Managed PostgreSQL, Upstash Redis, object storage for files, HTTPS in front |

**Environment variables:** validated at startup by zod in `config/env.ts`. The app refuses to start with missing required values, and in production it refuses a JWT secret shorter than 32 characters.

---

## 13. Testing strategy

- **Integration tests (Vitest and Supertest)** against the real app, a real PostgreSQL test database (`ecommerce_test`), and the real Upstash Redis with a test key prefix. Providers run in `memory` mode, so tests can read the emails and SMS that were sent.
- **Critical flows covered:** registration and verification, login and lockout, refresh rotation and reuse detection, logout and revocation, password reset, OTP login, RBAC and ownership, product CRUD and cache invalidation, cart, checkout (idempotency, stock, coupons), webhook signature and deduplication, invoice generation, upload validation, rate limiting.
- **Unit-level checks:** money math, state machine transitions, token hashing, and webhook signature code.
- **Not covered here:** load testing (k6 or Artillery in the roadmap), browser end-to-end tests (the frontend project will add them).

---

## 14. Scaling path (what breaks first, and the fix)

| Stage | Symptom | Change |
|---|---|---|
| 1. Hundreds of users | None | Current design |
| 2. Thousands of users | Product list queries get slower | Full-text index (`tsvector`), keyset pagination, more cache |
| 3. Tens of thousands of orders per day | Order history and reports slow down | Indexes on reporting paths, read replica for reports, partition `orders` by month |
| 4. Heavy image traffic | Local disk and API bandwidth | Object storage plus CDN (S3 or R2 with CloudFront or Cloudflare) |
| 5. Search becomes a product feature | Filters and relevance | OpenSearch or Meilisearch fed from the outbox |
| 6. Many teams and deploys | Module coupling | Extract `payments` or `notifications` first, because they already sit behind interfaces. Use an event bus instead of the outbox table |
| 7. Global users | Latency | Regional deploys, Redis near each region, careful data residency |

---

## 15. Architecture decision records (ADRs)

| ID | Decision | Alternatives considered | Reason |
|---|---|---|---|
| ADR-001 | Modular monolith | Microservices from day one | One transaction boundary for checkout. Lower operational cost. Modules can be split later |
| ADR-002 | PostgreSQL | MongoDB | Relational integrity for stock and money. Row locks and transactions. Mature tooling |
| ADR-003 | Drizzle ORM with `pg` | Prisma, TypeORM, raw `pg` | SQL-close and typed. No native query engine binaries. Migrations are plain SQL |
| ADR-004 | Upstash REST client for Redis | ioredis over TCP | Works over HTTPS from anywhere, free tier, no connection management. Cost: one HTTP round trip per command, and no blocking commands |
| ADR-005 | Transactional outbox in PostgreSQL | BullMQ, SQS, Kafka | No extra infrastructure. Atomic with business writes. Good enough until high volume |
| ADR-006 | 15-minute access JWT plus rotating refresh token | Long-lived JWT (5 days, as in the older learning project) | Smaller blast radius and immediate revocation. Long JWTs cannot be revoked without a server-side check |
| ADR-007 | Argon2id for passwords | bcrypt | Memory-hard. Recommended by OWASP |
| ADR-008 | Money as integer cents | Floating point, decimal strings | Avoids rounding drift |
| ADR-009 | ESM TypeScript (`"type": "module"`) | CommonJS | Current default in Node and in the tooling used here (Vitest, tsx, Drizzle) |
| ADR-010 | Cart in Redis, prices re-read at checkout | Cart in PostgreSQL | Fast and disposable. Clients can never set a price |
| ADR-011 | Storage behind a `StorageDriver` interface, local disk first | S3 from day one | Works offline and for free. Swap later without touching callers |
| ADR-012 | Mock payment provider using Stripe-compatible webhooks | Stripe only | Runs offline. The same verification path serves both providers |

---

## 16. Implementation plan and status

| Milestone | Scope | Status |
|---|---|---|
| M0 | Design (this document), research, database `ecommerce_db` and `ecommerce_test` created | Done |
| M1 | Project scaffold, config, logging, errors, database schema and migrations, Redis client, health endpoints | Done |
| M2 | Auth: register, verify, login, lockout, refresh rotation, logout, reset, OTP, sessions. RBAC and principal cache | Done |
| M3 | Catalog: categories, products, search and cache, uploads (sharp, magic bytes), reviews | Done |
| M4 | Cart (Redis), wishlist, addresses, coupons | Done |
| M5 | Checkout with idempotency, orders, state machine, payments (mock and Stripe adapters), webhooks | Done |
| M6 | Outbox worker, email and SMS providers and templates, PDF invoices, expiry sweeper | Done |
| M7 | Admin: stats, users, audit log, dead letters, refunds | Done |
| M8 | Seed data, tests, Swagger UI, Docker, CI, concepts and interview document | Done |

### 16.1 What was verified by running it

- Strict type check (TypeScript 7), production build (`npm run build`), and a smoke test of the **compiled** server: health, Swagger UI, and the product list.
- Automated tests: 51 tests in 6 files, all passing against PostgreSQL 17 and Upstash Redis. They cover authentication, RBAC and ownership, the catalog and image pipeline, cart limits, idempotent checkout, the concurrent last-unit purchase, coupons, expiry and stock release, signed and replayed webhooks, invoices, refunds, the admin state machine, reviews, addresses, the wishlist, and admin statistics.
- Dummy data loaded into `ecommerce_db` (17 users, 46 products with generated images, 24 orders in every status, invoices, reviews).
- `npm audit --omit=dev`: zero vulnerabilities. Four moderate advisories exist in development-only tooling (the esbuild chain inside drizzle-kit). They are not in the runtime image, and the only automatic fix is a breaking downgrade.

### 16.2 What was not verified here

- The Docker image and Docker Compose file (Docker is not installed on the build machine). They are written and reviewed, but not run.
- Delivery to real inboxes (Ethereal creates preview links, which were not opened by a person), real SMS (the console provider was used), and Stripe test mode (requires Stripe keys).
- Behaviour under load at the volumes in section 4. The numbers there are design assumptions, not measurements.

---

## 17. References (free online resources)

**E-commerce system design (background reading)**

- [Scalable e-commerce platform system design (DZone)](https://dzone.com/articles/scalable-ecommerce-platform-system-design): services, API design, data model, and logistics
- [E-commerce architecture guide (BigCommerce)](https://www.bigcommerce.com/articles/ecommerce-website-development/ecommerce-architecture/): back-end layer for payments, stock, orders, and customers
- [Designing an e-commerce system (DEV Community)](https://dev.to/brawnybytes/designing-an-e-commerce-system-54mi): planning around peak traffic and consistency needs
- [E-commerce architecture (GeeksforGeeks)](https://www.geeksforgeeks.org/?p=1079773): three-tier split and caching choices
- [E-commerce development essentials (DZone Refcard)](https://dzone.com/refcardz/e-commerce-development-essentials): shopper-facing and merchant-facing modules

**Payments and webhooks**

- [Stripe: idempotent requests](https://docs.stripe.com/api/idempotent_requests): `Idempotency-Key` on POST, keys kept at least 24 hours
- [Stripe: receive events in your webhook endpoint](https://docs.stripe.com/webhooks): `Stripe-Signature` format, HMAC-SHA256 over timestamp and raw body, 5-minute default tolerance

**Security**

- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html): Argon2id minimum 19 MiB, t=2, p=1
- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [RFC 9700: OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700): refresh token rotation and reuse detection
- [RFC 7519: JSON Web Token](https://www.rfc-editor.org/rfc/rfc7519)

**Patterns and infrastructure**

- [Transactional outbox pattern (microservices.io)](https://microservices.io/patterns/data/transactional-outbox.html)
- [Upstash Redis REST API](https://upstash.com/docs/redis/features/restapi): Bearer authentication, `/pipeline` (not atomic), `/multi-exec` (atomic transactions)
- [Textbelt API](https://textbelt.com/): `POST /text`, free key `textbelt`
- [Twilio: Message resource](https://www.twilio.com/docs/messaging/api/message-resource): create-message endpoint and parameters
- [PostgreSQL 17 documentation](https://www.postgresql.org/docs/17/): locking, constraints, `FOR UPDATE SKIP LOCKED`
- [Express 5 migration guide](https://expressjs.com/en/guide/migrating-5.html)
- [Mermaid documentation](https://mermaid.js.org/): the diagram syntax used in this file
