# ShopWave: E-commerce Backend (Node.js, TypeScript, PostgreSQL, Redis)

A production-style REST API for an online store. It includes authentication and role-based authorization, a catalog with image uploads, a Redis-backed cart and idempotent checkout, payments with signed webhooks, PDF invoices, email and SMS through free providers, a background worker, an admin area, tests, and Docker and CI setup.

- **System design (HLD, LLD, ER diagram, sequence diagrams):** [`docs/SYSTEM_DESIGN.md`](docs/SYSTEM_DESIGN.md)
- **Concepts and interview questions:** [`docs/CONCEPTS_AND_INTERVIEW_QUESTIONS.md`](docs/CONCEPTS_AND_INTERVIEW_QUESTIONS.md)
- **API reference (Swagger UI, development only):** `http://localhost:4000/api/docs`

## What is inside

| Area | Implementation |
|---|---|
| Authentication | Email and password (Argon2id), phone OTP login, email verification, password reset, rotating refresh tokens with reuse detection, sessions list, logout, logout everywhere, login lockout |
| Authorization | Roles `CUSTOMER`, `SELLER`, `ADMIN`; permission matrix; ownership checks for sellers; suspended accounts are blocked immediately |
| Redis (Upstash) | Cache-aside product pages with versioned keys, cart as a hash, idempotency keys for checkout, rate limits, OTP codes, session revocation flags, principal cache |
| Catalog | Categories tree, products (search, filter, sort, pagination), soft delete, image upload with magic-byte checks and WebP re-encoding |
| Checkout | Idempotency key, row locks in sorted order, stock reservation, coupons (once per customer), tax and shipping in integer cents, payment intent after commit |
| Payments | Mock provider (offline) and Stripe adapter (test mode); HMAC webhooks with a 5-minute replay window; event deduplication; retry after a decline; refunds |
| Orders | State machine with a transition table, history, customer cancellation rules, admin fulfilment, auto-cancel of unpaid orders with stock release |
| Files and folders | `storage/uploads` (public), `storage/private/invoices` (served only after an authorization check), `storage/outbox` (dev copies of emails and SMS) |
| Invoices | PDFKit invoice after payment, downloadable by the owner or an admin, attached to the confirmation email |
| Messaging | Transactional outbox with a worker: leases, retries with exponential backoff and jitter, dead letters, admin retry |
| Admin | Dashboard numbers, user management with session revocation, coupons, order fulfilment, audit log, dead letters |
| Quality | Strict zod validation, consistent error envelope, request IDs, redacted logs, Helmet, CORS allowlist, body size limits, integration tests, CI |

## Quick start

### 1. Prerequisites

- Node.js 22 or newer (developed on Node 26)
- PostgreSQL 17 running locally, or Docker (see section 7)
- An Upstash Redis database (free tier): copy its REST URL and token

### 2. Install and configure

```bash
npm install
cp .env.example .env     # on Windows PowerShell: Copy-Item .env.example .env
```

Edit `.env`:

- `DATABASE_URL`: for example `postgresql://postgres:<password>@localhost:5432/ecommerce_db`
- `TEST_DATABASE_URL`: a different database, for example `ecommerce_test` (the tests truncate every table)
- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`
- `JWT_ACCESS_SECRET`: 32 or more random characters, for example `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
- `PAYMENT_WEBHOOK_SECRET`: 16 or more characters

Create the databases once:

```bash
psql -U postgres -c "CREATE DATABASE ecommerce_db;"
psql -U postgres -c "CREATE DATABASE ecommerce_test;"
```

### 3. Migrate, seed, run

```bash
npm run db:migrate      # applies SQL migrations from drizzle/
npm run db:seed         # deterministic dummy data (add --reset to start over)
npm run dev             # API on http://localhost:4000
npm run worker          # second terminal: emails, SMS, invoices, expiry sweep
```

In development, the worker also runs inside the API process (`RUN_WORKER_IN_API=true`), so one terminal is enough for a quick demo.

Open **http://localhost:4000/api/docs** to try the API.

### Demo accounts (created by the seed)

| Role | Email | Password |
|---|---|---|
| Admin | `admin@shopwave.test` | `Admin@12345` |
| Seller | `seller@shopwave.test` | `Seller@12345` |
| Customer | `customer@shopwave.test` | `Customer@12345` |
| Suspended (cannot log in) | `suspended@shopwave.test` | `Customer@12345` |

Coupons: `WELCOME10` (10%), `SAVE5` ($5 off orders of $50 or more), `FALL20` (20% for orders of $100 or more, 50 uses). `OLDDEAL15` is expired.

## A complete purchase, step by step

```bash
BASE=http://localhost:4000/api/v1

# 1. Sign in as a customer. The response contains an access token (15 minutes) and a refresh token.
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"customer@shopwave.test","password":"Customer@12345"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.accessToken')

# 2. Find a product and its address
PRODUCT=$(curl -s "$BASE/products?limit=1" | node -pe 'JSON.parse(require("fs").readFileSync(0)).data[0].id')
ADDRESS=$(curl -s $BASE/addresses -H "Authorization: Bearer $TOKEN" | node -pe 'JSON.parse(require("fs").readFileSync(0)).data[0].id')

# 3. Add to cart, then check out. The Idempotency-Key makes the request safe to retry.
curl -s -X POST $BASE/cart/items -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"productId\":\"$PRODUCT\",\"quantity\":1}" > /dev/null
curl -s -X POST $BASE/orders -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: demo-checkout-0001" -d "{\"addressId\":\"$ADDRESS\",\"couponCode\":\"WELCOME10\"}"

# 4. Pay. The mock provider signs the webhook for you (development only).
#    Copy providerRef from the checkout response, then:
curl -s -X POST $BASE/payments/mock/<providerRef>/simulate -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"outcome":"succeeded"}'

# 5. The worker creates the invoice and sends the confirmation email. Download the PDF:
curl -s -o invoice.pdf $BASE/orders/<orderId>/invoice -H "Authorization: Bearer $TOKEN"
```

Open the email preview links in the worker's log (Ethereal), or read `storage/outbox/` if you use `EMAIL_PROVIDER=console`.

## Free services used

| Need | Provider | Setup |
|---|---|---|
| Database | PostgreSQL 17 (local or Docker) | Nothing beyond installation |
| Redis | Upstash free tier | Create a database, copy the REST URL and token |
| Email | Ethereal (default in `.env`) | Nothing: a test account is created at start-up and each message gets a preview link. Other options: `EMAIL_PROVIDER=smtp` with Brevo, Mailtrap, or a Gmail app password; `console` writes HTML files to `storage/outbox/emails` |
| SMS | Console (default) | Codes are printed and written to `storage/outbox/sms.log`. Optional: `SMS_PROVIDER=textbelt` (key `textbelt` sends one free text per day) or `twilio` (trial account, verified numbers only) |
| Payments | Mock provider (default) | Nothing. Optional: `PAYMENT_PROVIDER=stripe` with test keys from your free Stripe account, and the webhook secret from `stripe listen` |
| Product images | Generated placeholders | Created by the seed through the real image pipeline |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API with hot reload |
| `npm run worker` | Background worker with hot reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` / `npm run start:worker` | Run the compiled API / worker |
| `npm run typecheck` | Strict type check of `src` and `tests` |
| `npm test` | Integration and unit tests (needs `TEST_DATABASE_URL` and Upstash) |
| `npm run db:generate` | Generate a new migration after changing `src/db/schema` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Load dummy data (`-- --reset` to empty the database first) |
| `npm run docker:up` / `docker:down` | Start or stop the Docker stack |

## Configuration

All settings are read and checked at start-up in `src/config/env.ts`. A missing or invalid value stops the process with a readable message.

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test`, `production`. Production refuses the mock payment provider and Ethereal |
| `PORT` | `4000` | HTTP port |
| `DATABASE_URL` | required | PostgreSQL connection string |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | required | Upstash REST connection |
| `REDIS_KEY_PREFIX` | `ecom` | Key namespace, so environments can share one Redis database |
| `JWT_ACCESS_SECRET` | required, 32+ chars | Signs access tokens |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Access token lifetime (15 minutes) |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | Absolute session lifetime |
| `EMAIL_PROVIDER` | `console` | `ethereal`, `smtp`, `console`, `memory` |
| `SMS_PROVIDER` | `console` | `console`, `textbelt`, `twilio`, `memory` |
| `PAYMENT_PROVIDER` | `mock` | `mock` or `stripe` |
| `PAYMENT_WEBHOOK_SECRET` | required, 16+ chars | Signs mock webhooks |
| `STORAGE_DIR` | `./storage` | Root folder for uploads, invoices and the outbox |
| `MAX_UPLOAD_MB` | `5` | Largest accepted upload |
| `CURRENCY` | `USD` | ISO 4217 code used for prices and invoices |
| `TAX_RATE_BPS` | `1000` | Tax in basis points (1000 = 10%) |
| `SHIPPING_FEE_CENTS` / `FREE_SHIPPING_THRESHOLD_CENTS` | `599` / `5000` | Shipping rule |
| `ORDER_PAYMENT_TIMEOUT_MINUTES` | `30` | Unpaid orders are cancelled after this long, and their stock is released |
| `RUN_WORKER_IN_API` | `true` | Run the worker inside the API process (use `false` in production) |
| `CORS_ORIGINS` | `http://localhost:3000,...` | Allowed browser origins (comma-separated) |
| `TRUST_PROXY` | `false` | Set to `true` behind a load balancer, so client IPs are read from `X-Forwarded-For` |
| `RATE_LIMIT_SCALE` | `1` | Multiplies every rate limit. `.env` uses `10` for local development so the Postman collection can be re-run; keep `1` in production |

## API overview

All routes are under `/api/v1`. The Swagger UI at `/api/docs` lists every endpoint with its request and response shapes.

| Group | Examples |
|---|---|
| `auth` | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/otp/request`, `POST /auth/forgot-password` |
| `users`, `addresses`, `wishlist` | `GET /users/me`, `POST /addresses`, `PUT /wishlist/:productId` |
| `categories`, `products` | `GET /products?q=lamp&sort=price_asc`, `POST /products/:id/images` |
| `products/:id/reviews` | `POST /products/:id/reviews` (verified buyers only) |
| `cart` | `POST /cart/items`, `PATCH /cart/items/:productId` |
| `orders` | `POST /orders` (needs `Idempotency-Key`), `POST /orders/:id/cancel`, `GET /orders/:id/invoice` |
| `webhooks`, `payments` | `POST /webhooks/mock` (signed), `POST /payments/mock/:ref/simulate` (development) |
| `admin` | `GET /admin/stats`, `PATCH /admin/users/:id`, `PATCH /admin/orders/:id/status`, `GET /admin/audit-logs` |
| health | `GET /health` (liveness), `GET /ready` (database and Redis) |

Every error uses one envelope: `{"error": {"code", "message", "details", "requestId"}}`. Success responses use `{"data": ...}`, with `meta` on lists.

## Postman collection

`postman/ShopWave.postman_collection.json` tests every endpoint of the API (all 71, including the signed webhooks, uploads and the admin routes). It holds 134 requests with assertions for both the success and the failure cases.

1. Start the API (`npm run dev`) and make sure the database is seeded (`npm run db:seed`).
2. In Postman, choose **Import** and select `postman/ShopWave.postman_collection.json`.
3. Open the collection variables and set **webhookSecret** to the `PAYMENT_WEBHOOK_SECRET` value from your `.env`. Only the signed webhook requests use it.
4. Run the collection from the top (**Run collection**). The requests pass ids and tokens along, so they must run in order.

A run creates orders, a coupon, a product and a test account. The last folder deletes the product and signs the test account out. During the run the customer password is changed and then changed back.

Some values can only be checked by a person: the email verification and password reset links are sent by email, and the sign-in code is written to `storage/outbox/sms.log`. The collection checks the invalid-token answers for those; copy a real token or code into the variables to test a success by hand.

Command line (the Postman CLI is installed on this machine). Put `webhookSecret` in an environment file outside the repository:

```bash
postman collection run postman/ShopWave.postman_collection.json -e <your-environment>.json
```

## Project layout

```
ecommerce-backend/
├── docs/                     system design, concepts and interview guide, OpenAPI contract
├── drizzle/                  SQL migrations (generated, committed)
├── src/
│   ├── server.ts             HTTP entry point
│   ├── worker.ts             background worker entry point
│   ├── app.ts                Express application (middleware order is documented inside)
│   ├── routes.ts             every API router, mounted under /api/v1
│   ├── config/env.ts         validated configuration
│   ├── lib/                  errors, crypto, money, ids, logger, validation
│   ├── db/                   pool, schema (one file per domain), migrations, seed
│   ├── redis/                Upstash client, cache-aside, idempotency, rate limits
│   ├── rbac/                 roles and permissions
│   ├── middleware/           request id, authenticate, authorize, rate limit, uploads, errors
│   └── modules/              auth, account, catalog, cart, coupons, orders, payments,
│                             invoices, reviews, admin, notifications, files, outbox, health
├── tests/                    unit and integration tests (Vitest + Supertest)
├── postman/                  Postman collection for every endpoint, and the sample image it uploads
├── Dockerfile, docker-compose.yml, .github/workflows/ci.yml
└── storage/                  created at run time (uploads, invoices, outbox), git-ignored
```

## Security summary

- Passwords: Argon2id with OWASP minimum parameters. Unknown emails still pay the hashing cost, so timing does not reveal accounts.
- Tokens: short-lived signed access tokens (HS256, pinned algorithm, issuer and audience checked). Refresh tokens are random, stored only as hashes, rotated on every use, and reuse ends the session.
- Cookies: refresh cookie is `HttpOnly`, `Secure` in production, `SameSite=Strict`, limited to `/api/v1/auth`.
- Input: strict zod schemas (unknown fields are rejected), JSON body limit 100 KB, upload limits, magic-byte checks, metadata-stripping re-encode.
- Data access: parameterized queries only (Drizzle), constraints (CHECK, UNIQUE, partial unique) that hold even if application code has a bug.
- Webhooks: HMAC-SHA256 over the raw body, 5-minute tolerance, deduplicated by event id.
- Operations: Helmet, CORS allowlist, rate limits per IP and per account, login lockout, redacted logs, audit log for admin actions.

Known limits, deliberately left for later: no CAPTCHA, no TOTP two-factor login, no virus scanning of uploads, single-region deployment, and local disk storage (use S3-compatible storage in production).

## Testing

```bash
npm test                      # runs every suite once
npx vitest --reporter=verbose # same, with one line per test
```

The suites use the database in `TEST_DATABASE_URL` (it is emptied before the run), a Redis key prefix unique to each run (its keys are deleted afterwards), in-memory email and SMS, and a separate `storage-test/` folder. Each test client gets its own rate-limit bucket.

Covered: registration and verification, login lockout and rate limit, refresh rotation with reuse detection, logout and revocation, password reset, OTP login, suspension, role permissions and ownership, catalog caching and invalidation, image validation, cart limits, idempotent checkout, concurrent last-unit purchase, coupons, payment expiry and stock release, signed and replayed webhooks, invoices and their authorization, refunds, the fulfilment state machine, reviews from verified buyers, addresses, wishlist, admin statistics and audit trail.

## Docker

```bash
docker compose up -d --build   # PostgreSQL 17 and the API on port 4000 (Upstash is still used for Redis)
docker compose logs -f api
```

The API container runs migrations before it starts. To run the worker separately, start a second container from the same image with the command `node dist/worker.js`.

## Project status

The backend is complete for the scope above. The React front end, the S3 storage driver, Stripe live mode, full-text search and metrics are listed in the roadmap section of the system design document.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Invalid environment configuration` at start | Read the list. Usually a missing Upstash value or a JWT secret shorter than 32 characters |
| `/ready` returns 503 with `redis: down` | Check the Upstash URL and token, and that the database is not paused on the free tier |
| `ECONNREFUSED 5432` | PostgreSQL is not running. On Windows, start the `postgresql-x64-17` service from an elevated shell, or run `docker compose up -d db` |
| Emails do not arrive | With `EMAIL_PROVIDER=ethereal`, read the preview link in the log. With `console`, open `storage/outbox/emails` |
| Orders stay `PENDING_PAYMENT` | Payment has not been simulated or confirmed, or the worker is not running. Unpaid orders are cancelled after 30 minutes |
| Tests fail on Redis | Tests need your Upstash credentials in the environment (`.env` locally, repository secrets in CI) |
