# Environment files - ecommerce-frontend

One place to see which `.env*` file exists, who reads it, and whether it is committed.

## Quick table

| File | Read by | When | Committed? | Holds secrets? |
|---|---|---|---|---|
| `.env` | Vite | every mode | **No** (the repo-root `.gitignore` ignores `.env`) | No. Kept as an empty placeholder with comments |
| `.env.development` | Vite | `npm run dev` | Yes | No (API URL only) |
| `.env.production` | Vite | `npm run build` | Yes | No (API URL only). **Placeholder URL, replace before deploy** |
| `.env.e2e.example` | nobody (template) | - | Yes | No (empty values) |
| `.env.e2e.watch` | `npm run test:e2e:watch` (via `node --env-file`) | long session-watch test | Yes | No (minutes and interval only) |
| `.env.e2e.local` | `playwright.config.ts` (Node) | `npm run test:e2e*` | **No** (`*.local` is ignored) | Test passwords, local only |
| `.env.local` (optional) | Vite | every mode except `test` | No (`*.local`) | Your personal overrides |

Backend settings live in the backend project: `NODE_JS/ecommerce-backend/.env` (ignored) and `.env.example`.

## How Vite picks files (JavaScript reference: `import.meta.env`)

For `npm run dev` (mode `development`) Vite loads, later files overriding earlier ones:

1. `.env`
2. `.env.local`
3. `.env.development`
4. `.env.development.local`

`npm run build` (mode `production`) uses `.production` instead of `.development`.

Rules to remember:
- Only variables starting with **`VITE_`** reach browser code. Anything else stays out of the bundle.
- Values are **inlined at build time** (text replaced in the bundle). Changing an env file needs a restart of `npm run dev`, and a production build keeps the old value until you rebuild.
- Everything in a `VITE_` variable is **public**: anyone can read it in the browser. Never put secrets there.
- Files for E2E have no `VITE_` prefix and are loaded by Node, so they never enter the bundle.

## Variables

### Frontend (Vite)

| Variable | Example | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:4000/api/v1` | Base URL for Axios. Must end with `/api/v1`: the refresh cookie path is `/api/v1/auth`, so a wrong base means no cookie is sent. |

### E2E (Playwright, `.env.e2e.local`)

| Variable | Default | Purpose |
|---|---|---|
| `E2E_BASE_URL` | `http://localhost:5173` | Frontend address, becomes `baseURL` so tests can use `page.goto('/login')` |
| `E2E_API_ORIGIN` | `http://localhost:4000` | Backend origin. Used for the `/ready` wait and API checks |
| `E2E_BACKEND_DIR` | `../../NODE_JS/ecommerce-backend` | Where Playwright runs the backend's `npm run dev` |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | none | Admin test account |
| `E2E_CUSTOMER_EMAIL` / `E2E_CUSTOMER_PASSWORD` | none | Customer test account |

A value set in your shell wins over the file (`process.loadEnvFile` does not override).

### Session watch (`.env.e2e.watch`)

| Variable | Default in file | Purpose |
|---|---|---|
| `E2E_WATCH_MINUTES` | `10` | How long the browser stays open and the Redux auth state is watched. If unset, the watch test is skipped |
| `E2E_WATCH_INTERVAL_SECONDS` | `15` | How often the state is read |

Node's `--env-file` does not override variables already set in the shell either.

## First-time setup on a new machine

1. Start the backend project's dependencies (Postgres, Redis keys in its `.env`) and run `npm run db:seed` there.
2. In this project: `copy .env.e2e.example .env.e2e.local` and fill in the account values.
3. `npm install`, then `npx playwright install chromium`.
4. `npm run test:e2e`.

## Things to watch

- `.env` is intentionally empty. If an old copy still holds `VITE_API_URL`, that value is used in every mode, including production builds.
- `.env.production` currently has a **placeholder** URL.
- Vitest uses mode `test` and loads `.env` and `.env.test`, not `.env.development`. If unit tests need `VITE_API_URL`, add `.env.test`.
- Do not paste real production credentials into any file above. E2E accounts must be test data.
