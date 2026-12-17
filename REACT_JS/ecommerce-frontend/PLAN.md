# ShopWave — E-Commerce Frontend
## Complete Plan: A to Z | Production-Grade

> **Goal:** Build the React/TypeScript frontend that plugs into the ShopWave backend
> (Node.js/Express on `http://localhost:4000`). Production users, production traffic.
> Every decision is recorded with its reasoning so future changes are deliberate.

---

## Table of Contents

1. [Technology Stack](#1-technology-stack)
2. [State Management Decision — Redux Toolkit + RTK Query](#2-state-management-decision--redux-toolkit--rtk-query)
3. [Folder Structure](#3-folder-structure)
4. [API Integration Map](#4-api-integration-map)
5. [Security Design](#5-security-design)
6. [Story Points — Sprint by Sprint](#6-story-points--sprint-by-sprint)
7. [Page Designs (ASCII Wireframes)](#7-page-designs-ascii-wireframes)
8. [Learning Milestones](#8-learning-milestones)
9. [Run & Test Commands](#9-run--test-commands)
10. [Testing Strategy & Environment Files](#10-testing-strategy--environment-files)

---

## 1. Technology Stack

| Layer | Library | Version | Why |
|---|---|---|---|
| Bundler | **Vite** | 8.x | Fastest HMR; native ESM; zero config TS |
| UI Framework | **React** | 19.x | Concurrent mode, Suspense, Server-safe hooks |
| Language | **TypeScript** | 6.x | Catch bugs at compile-time; self-documents API contracts. `erasableSyntaxOnly` is on, so no native `enum` (see naming conventions) |
| Routing | **React Router** | v7 (`react-router-dom`) | Nested routes, route guards, declarative layouts |
| Client State | **Redux Toolkit** | 2.x | Auth + UI state in typed slices; DevTools; one team-wide pattern |
| Server State | **RTK Query** | 2.x (in Redux Toolkit) | Caching, tag-based invalidation, request dedupe; replaces hand-written fetch/useEffect |
| Styling | **Tailwind CSS** | 4.x (`@tailwindcss/vite`) | Utility-first; no naming fatigue; perfect for rapid iteration. v4 is CSS-first: `@import "tailwindcss"` in `index.css`, no `tailwind.config.ts` |
| Components | **shadcn/ui** | latest | Radix primitives + Tailwind; accessible, unstyled, copy-pasted into `src/components/ui/`. **Chosen UI library, see decision record below** |
| Forms | **React Hook Form** | 7.x | Performant; uncontrolled inputs; integrates with Zod via `@hookform/resolvers` (7.x supports Zod 4) |
| Validation | **Zod** | 4.x | Schemas validate form input and (later) data read from storage; infer TypeScript types from them |
| HTTP | **Axios** | 1.x | Interceptors for token refresh; used as the RTK Query transport |
| Notifications | **React Hot Toast** | 2.x | 1-line toasts; accessible; works in Suspense |
| Icons | **Lucide React** | latest | Tree-shakable SVG icons |
| Dates | **date-fns** | 4.x | Lightweight, immutable date helpers |
| Payments | **@stripe/stripe-js** | 10.x | Stripe Elements for PCI-compliant card input |
| Testing (unit/component) | **Vitest + RTL + MSW** | latest | Same engine as backend; `@testing-library/react`; MSW mocks the API. Installed, but no `vitest.config.ts` or `test` script yet |
| Testing (E2E) | **Playwright** | 1.x | Real browser against the real frontend + backend; covers auth flows that unit tests cannot (reload, cookies, redirects). See section 10 |
| Linting | **ESLint + Prettier** | latest | Enforce consistent code style |

### Why these choices (the interview answer)

```
RTK Query      = caching, invalidation, dedupe; no loading/error useState boilerplate
Redux Toolkit  = typed slices + Immer; DevTools show every state change and cache entry
Tailwind       = no class name collisions; delete CSS safely
shadcn/ui      = you OWN the component source; Radix handles a11y
Zod            = validation runs in browser AND Node; one source of truth
```

### UI library decision record

```
Status:        Accepted — 2026-12-17
Decision:      shadcn/ui (Radix + Tailwind). Components live in src/components/ui/.
Alternative:   MUI (Material UI). Installed and tried on the Login page, then replaced by
               shadcn/ui. Not chosen.
```

**Why shadcn/ui and not MUI**

- Tailwind is already the styling system. MUI brings a second one (Emotion CSS-in-JS), so two styling engines would ship in one bundle and compete over the same elements.
- shadcn/ui copies the component source into the repo. The team owns it and can change it. MUI is a dependency whose internals are customised through its theme.
- Radix primitives give the accessibility behaviour (focus, keyboard, ARIA) in both cases.

**Trade-off accepted:** shadcn/ui has no ready-made data grid or date picker. Add focused libraries per need (TanStack Table for admin tables, a date picker built on `react-day-picker`).

**Pending cleanup:** `@mui/material`, `@emotion/react` and `@emotion/styled` are still in `package.json` but no file in `src/` imports them. Remove them (`npm uninstall ...`) once confirmed.

**Shadcn CLI gotcha:** the CLI resolves the `@/` alias from the **root** `tsconfig.json`. That file needs `compilerOptions.paths`, or the CLI creates a literal `@` folder at the project root. This is already fixed (`"@/*": ["./src/*"]`). TypeScript 6 deprecates `baseUrl`, so `paths` uses `./src/*` without it.

---

## 2. State Management Decision — Redux Toolkit + RTK Query

### Decision record

```
Status:        Accepted — 2026-12-03
Decision:      Redux Toolkit for client state, RTK Query for server state.
               One library family, one pattern, one place to look.
Alternative:   Zustand (client state) + TanStack Query (server state).
               Equally production-grade for this app. Not chosen. See below.
```

**Why Redux Toolkit + RTK Query**

- The team already knows Redux, so the pattern is shared, reviewable, and easy to hand over.
- One library covers both kinds of state. There is no boundary to agree on between two libraries.
- Redux DevTools shows every action and every API cache entry. This matters when diagnosing a customer-reported stale cart or price.
- Tag-based invalidation keeps related views in sync. Updating a product refreshes the product list and detail page together.
- Conventions are explicit (slices, typed hooks, injected endpoints), which scales as more developers join.

**Trade-offs accepted**

- More setup than Zustand. Mitigated by the slice and endpoint structure in section 3.
- Larger bundle than Zustand. Mitigated by route-level code splitting (Sprint 8).

**Zustand alternative (documented, not chosen)**

Zustand plus TanStack Query would be the better pick for a small team that wants minimal boilerplate. Revisit this decision only if the team size, the client-state complexity, or the bundle budget changes materially.

### Two kinds of state

```
Server state  → data the backend owns; the UI borrows it
              → RTK Query (caching, refetch, tag invalidation)

Client state  → data only this browser owns, shared across components
              → Redux slices (authSlice, cartUiSlice)

Local state   → data one component needs
              → useState / React Hook Form (never Redux)
```

### For ShopWave — where each piece of data lives

```
Products list              → RTK Query      (server state)
Orders history             → RTK Query      (server state)
Cart items                 → RTK Query      (server state; Redis-backed)
Profile details            → RTK Query      (server state)
Addresses, wishlist        → RTK Query      (server state)
Access token               → authSlice      (memory only, never persisted)
Logged-in user identity    → authSlice      (drives route guards)
Cart drawer open/closed    → cartUiSlice    (client state)
Selected size on PDP       → useState       (local state)
Checkout form fields       → React Hook Form (local state)
```

### The one-line test

> **"If you disabled the internet right now, would your app still have important data to manage?"**

- **Yes** → the data is client-owned → Redux slice
- **No** → the data is server-owned → RTK Query

For ShopWave, no internet means no products, no cart, and no orders worth showing. Server data goes through RTK Query. The access token and UI flags are the only real client state.

### When Redux pays off (context for future features)

- Client state that changes from many places at once, such as a live trading dashboard
- Multi-step workflows where steps depend on each other and drafts must survive navigation
- Offline-first apps that must store data locally until sync (add Redux Persist at that point, not before)

---

## 3. Folder Structure

```
ecommerce-frontend/
├── public/                         # Static assets
│   └── favicon.ico
├── src/
│   ├── api/                        # Transport + RTK Query API definition
│   │   ├── axiosClient.ts          # Axios instance, interceptors, single-flight refresh
│   │   ├── axiosBaseQuery.ts       # RTK Query baseQuery adapter over axiosClient
│   │   ├── baseApi.ts              # createApi: reducerPath, tagTypes, no endpoints
│   │   └── endpoints/              # Each file calls baseApi.injectEndpoints()
│   │       ├── auth.api.ts
│   │       ├── catalog.api.ts
│   │       ├── cart.api.ts
│   │       ├── orders.api.ts
│   │       ├── payments.api.ts
│   │       ├── account.api.ts
│   │       └── admin.api.ts
│   ├── components/                 # Shared UI
│   │   ├── ui/                     # shadcn/ui components (Button, Input, etc.)
│   │   ├── layout/                 # Navbar, Footer, Sidebar
│   │   ├── product/                # ProductCard, ProductGrid, StarRating
│   │   ├── cart/                   # CartDrawer, CartItem
│   │   └── common/                 # LoadingSpinner, ErrorBoundary, EmptyState
│   ├── hooks/                      # Custom hooks (thin wrappers over store)
│   │   ├── useAuth.ts              # selects authSlice: user, isAuthenticated, isAdmin, isBootstrapped
│   │   ├── useCart.ts              # cart items (RTK Query) + drawer state (slice)
│   │   └── useToast.ts
│   ├── pages/                      # Route-level components (one per URL)
│   │   ├── Home.tsx
│   │   ├── Cart.tsx
│   │   ├── auth/
│   │   │   ├── Login.tsx
│   │   │   ├── Register.tsx
│   │   │   ├── VerifyEmail.tsx
│   │   │   ├── ForgotPassword.tsx
│   │   │   ├── ResetPassword.tsx
│   │   │   └── OtpLogin.tsx
│   │   ├── catalog/
│   │   │   ├── ProductList.tsx
│   │   │   └── ProductDetail.tsx
│   │   ├── checkout/
│   │   │   ├── Checkout.tsx
│   │   │   └── OrderConfirmation.tsx
│   │   ├── account/
│   │   │   ├── Profile.tsx
│   │   │   ├── Addresses.tsx
│   │   │   ├── Orders.tsx
│   │   │   ├── OrderDetail.tsx
│   │   │   ├── Wishlist.tsx
│   │   │   └── Sessions.tsx
│   │   └── admin/
│   │       ├── Dashboard.tsx
│   │       ├── Users.tsx
│   │       ├── Products.tsx
│   │       └── AdminOrders.tsx
│   ├── store/                      # Redux Toolkit
│   │   ├── index.ts                # configureStore; exports store, RootState, AppDispatch; registers axios auth handlers
│   │   ├── hooks.ts                # useAppDispatch, useAppSelector (typed)
│   │   ├── restoreSession.ts       # (planned) refresh + GET /users/me on app start, see section 5
│   │   └── slices/
│   │       ├── authSlice.ts        # user, accessToken, isBootstrapped; setCredentials, setAccessToken, setBootstrapped, clearAuth
│   │       └── cartUiSlice.ts      # drawer open/closed
│   ├── types/                      # TypeScript interfaces
│   │   ├── auth.types.ts
│   │   ├── user.types.ts
│   │   ├── enums.ts                # UserRole, UserStatus as `as const` objects + union types
│   │   ├── product.types.ts
│   │   └── order.types.ts
│   ├── lib/                        # Pure helpers
│   │   ├── utils.ts                # cn() helper (Tailwind class merge)
│   │   ├── currency.ts             # formatCents(1999) → "$19.99"
│   │   └── date.ts                 # formatDate helpers
│   ├── routes/
│   │   ├── index.tsx               # Route tree
│   │   ├── ProtectedRoute.tsx      # Redirect if not logged in
│   │   └── AdminRoute.tsx          # Redirect if not ADMIN
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css                   # @import "tailwindcss" (Tailwind v4) + shadcn theme variables
├── e2e/                            # Playwright tests (outside src/, not bundled)
│   ├── smoke.spec.ts               # setup check: backend /ready + login page renders
│   └── *.spec.ts                   # one file per user flow (auth, protected routes, ...)
├── docs/env-files.md               # every .env file: who reads it, committed or not
├── .env                            # shared defaults, intentionally near-empty (git-ignored by repo root)
├── .env.development                # VITE_API_URL=http://localhost:4000/api/v1   (committed, no secrets)
├── .env.production                 # VITE_API_URL=<deployed API>/api/v1          (committed, placeholder for now)
├── .env.e2e.example                # template for Playwright settings            (committed)
├── .env.e2e.local                  # real E2E settings + test accounts           (git-ignored, *.local)
├── playwright.config.ts            # E2E config: baseURL, webServer for backend + frontend
├── index.html
├── vite.config.ts                  # react + @tailwindcss/vite plugins, "@" alias
├── components.json                 # shadcn/ui CLI settings
├── tsconfig.json                   # solution file: references + `paths` (needed by the shadcn CLI)
├── tsconfig.app.json               # src/ (strict, "@/*" alias)
├── tsconfig.node.json              # vite.config.ts, playwright.config.ts, e2e/
├── eslint.config.js                # flat config (ESLint 10)
└── package.json
```

### Current status (2026-12-17)

**Done and verified**

- State: `@reduxjs/toolkit`, `react-redux` installed; `zustand` and TanStack Query removed. `store/index.ts`, `store/hooks.ts` and `authSlice.ts` are complete (`clearAuth` keeps `isBootstrapped: true`).
- HTTP: `axiosClient.ts` (request interceptor, single-flight refresh, retry once), `axiosBaseQuery.ts`, `baseApi.ts`.
- Endpoints: `auth.api.ts` has **login** and **logout** only.
- UI: shadcn/ui components in `src/components/ui/`; **Login page** wired end to end (React Hook Form + Zod + RTK Query, dev-only demo accounts block). Login verified in Redux DevTools (user and token in state).
- Routing: full route tree in `routes/index.tsx`, including `/register`.
- Tooling: Playwright E2E setup (section 10) and env files.

**Still stubs (0-3 lines)**: `cart.api.ts`, `catalog.api.ts`, `orders.api.ts`, `payments.api.ts`, `account.api.ts`, `admin.api.ts`, `cartUiSlice.ts`, and every page except Login (Home, Register, and the rest).

**In progress / next, in order**

1. Session restore (section 5): export `refreshAccessToken`, add `restoreSession`, call it once on app start.
2. `useAuth.ts`: individual selectors, expose `isBootstrapped`.
3. `ProtectedRoute` / `AdminRoute`: wait while `!isBootstrapped`; fix the AdminRoute role check (it compares a literal with itself).
4. First E2E auth tests (SP-055).

### Open decisions and cleanup

| Item | State |
|---|---|
| Remove unused MUI packages (`@mui/material`, `@emotion/*`) | Recommended, waiting for approval |
| Toast library: `react-hot-toast` is listed in this plan, but the installed shadcn `ui/sonner.tsx` wraps **Sonner**. Both are in `package.json` | Pick one, remove the other |
| Delete `api/baseQueryWithReauth.ts` (duplicate fetch-based refresh, not used by `baseApi`) | Recommended |
| Delete empty `hooks/useAuth.type.ts` (breaks the `*.types.ts` naming rule) | Recommended |
| `onLogout` in `store/index.ts` sets `window.location.href`, a hard reload that wipes Redux memory | Replace with a router navigation (guards already redirect) |
| `Checkout.tsx` and `OrderConfirmation.tsx` live in `pages/catalog/`, this plan says `pages/checkout/` | Move the files or change the plan |
| Login password rule is `min(1)`; align with the backend password policy | To do |
| Guest cart in `localStorage` or server-only | Waiting for decision (section 5) |

### Dependency direction (avoid circular imports)

```
store/index.ts  →  api/baseApi.ts  →  api/axiosBaseQuery.ts  →  api/axiosClient.ts
```

`axiosClient.ts` never imports the store. The store registers its token accessors and
logout/refresh callbacks into `axiosClient.ts` once at startup. Importing the store from
`axiosClient.ts` would create a cycle.

### Naming Conventions

| Thing | Rule | Example |
|---|---|---|
| Slice file | `<domain>Slice.ts` in `store/slices/` | `authSlice.ts`, `cartUiSlice.ts` |
| Slice `name` | Matches the domain, no suffix | `"auth"`, `"cartUi"` |
| Client-state slice | Suffix `Ui` when it holds UI flags, not server data | `cartUiSlice` (drawer), never `cartSlice` |
| Server data | No slice. RTK Query owns it under `src/api/endpoints/` | cart items come from `useGetCartQuery` |
| Slice exports | Named actions, named selectors, default reducer | `export default authSlice.reducer` |
| Typed hooks | Only in `store/hooks.ts`. Components never import `useSelector` directly | `useAppSelector(selectCurrentUser)` |
| Custom hooks | `use<Thing>.ts` in `src/hooks/`. Use `.ts` unless the file returns JSX | `useAuth.ts` (not `.tsx`) |
| Enums | No native `enum` (`erasableSyntaxOnly`). Use an `as const` object plus a union type | `UserRole.ADMIN`, `type UserRole = (typeof UserRole)[keyof typeof UserRole]` |
| Auth state | `isBootstrapped` means "the startup session check has finished". `accessToken === null` alone does not mean "logged out" | see section 5 |
| Types | `<domain>.types.ts` only, all in `src/types/`. Never a `*.type.ts` or a types file inside `hooks/` | `user.types.ts`, `auth.types.ts` |
| Store imports | Store may import `api/` and `types/`. It never imports `pages/`, `components/`, or `routes/` | enforced by review |

Store wiring: `main.tsx` wraps `<App />` in `<Provider store={store}>` (react-redux), and
`App.tsx` stays free of store setup.

---

## 4. API Integration Map

> Backend base URL: `http://localhost:4000/api/v1`
>
> **Verification status:** the **Account** table was checked against the backend routes (`account.routes.ts`) on 2026-12-17. The other tables are from the original plan and must be checked against the backend before each epic starts.

Every endpoint below is defined as an RTK Query endpoint with `baseApi.injectEndpoints()`
in `src/api/endpoints/*.api.ts`. Each endpoint declares `providesTags` or `invalidatesTags`.

### Auth (src/api/endpoints/auth.api.ts)

| Frontend Action | Method | Endpoint |
|---|---|---|
| Register | POST | `/auth/register` |
| Verify Email | GET | `/auth/verify-email?token=…` |
| Login | POST | `/auth/login` |
| OTP Request | POST | `/auth/otp/request` |
| OTP Verify | POST | `/auth/otp/verify` |
| Refresh Token | POST | `/auth/refresh` (returns token fields only, **no user**) |
| Restore session (after refresh) | GET | `/users/me` |
| Logout | POST | `/auth/logout` (204, clears the cookie) |
| Forgot Password | POST | `/auth/forgot-password` |
| Reset Password | POST | `/auth/reset-password` |
| Change Password | POST | `/auth/change-password` |
| List Sessions | GET | `/auth/sessions` |
| Revoke Session | DELETE | `/auth/sessions/:id` |

### Catalog

| Frontend Action | Method | Endpoint |
|---|---|---|
| List Products | GET | `/products?q=&category=&min=&max=&page=` |
| Product Detail | GET | `/products/:id` |
| List Categories | GET | `/categories` |
| Search (live) | GET | `/products?q=keyword` |

### Cart

| Frontend Action | Method | Endpoint |
|---|---|---|
| Get Cart | GET | `/cart` |
| Add Item | POST | `/cart/items` |
| Update Qty | PATCH | `/cart/items/:productId` |
| Remove Item | DELETE | `/cart/items/:productId` |
| Clear Cart | DELETE | `/cart` |

### Orders & Checkout

| Frontend Action | Method | Endpoint |
|---|---|---|
| Place Order | POST | `/orders` (idempotency key header) |
| List My Orders | GET | `/orders` |
| Order Detail | GET | `/orders/:id` |
| Cancel Order | POST | `/orders/:id/cancel` |
| Download Invoice | GET | `/orders/:id/invoice` |
| Confirm Payment | POST | `/payments/:id/confirm` |
| Webhook (simulate) | POST | `/payments/webhook` |

### Account

| Frontend Action | Method | Endpoint |
|---|---|---|
| Get Profile | GET | `/users/me` |
| Update Profile | PATCH | `/users/me` |
| Upload Avatar | POST | `/users/me/avatar` |
| List Addresses | GET | `/addresses` |
| Add Address | POST | `/addresses` |
| Update Address | PATCH | `/addresses/:id` |
| Delete Address | DELETE | `/addresses/:id` |
| Set Default Address | POST | `/addresses/:id/default` |
| Get Wishlist | GET | `/wishlist` |
| Add to Wishlist | PUT | `/wishlist/:productId` |
| Remove from Wishlist | DELETE | `/wishlist/:productId` |

### Admin

| Frontend Action | Method | Endpoint |
|---|---|---|
| Dashboard Stats | GET | `/admin/stats` |
| List Users | GET | `/admin/users` |
| Suspend User | POST | `/admin/users/:id/suspend` |
| All Products | GET | `/admin/products` |
| Create Product | POST | `/products` |
| Update Product | PATCH | `/products/:id` |
| Delete Product | DELETE | `/products/:id` |
| All Orders | GET | `/admin/orders` |
| Manage Coupons | GET/POST/DELETE | `/coupons` |

---

## 5. Security Design

### Token Storage — The Most Important Decision

```
❌ localStorage     → XSS can steal tokens → attacker gets full account access
❌ sessionStorage   → same risk as localStorage
❌ redux-persist    → writes the access token to storage; same risk
✅ Redux memory     → authSlice holds the token; dies on tab close; never persisted
✅ HttpOnly Cookie  → JS cannot read it at all (BEST for refresh token)
```

**Decision:**
- `accessToken` → held in `authSlice` memory only. Never persisted, never serialized to storage.
- `refreshToken` → sent as HttpOnly cookie by the backend (`/api/v1/auth` endpoints only).
- On page load → restore the session (next subsection). The cookie is sent automatically.

Backend facts this design depends on:

- Access token lifetime: `ACCESS_TOKEN_TTL_SECONDS`, default 900 (15 min).
- Refresh cookie `refresh_token`: HttpOnly, `SameSite=Strict`, path `/api/v1/auth`, `Secure` only in production.
- Refresh tokens **rotate**, and the backend detects reuse of a used token (the session can be revoked). Two refresh calls with the same cookie are dangerous.
- CORS allows credentials, and `CORS_ORIGINS` must include the frontend origin.

### Session restore (bootstrap) — decided 2026-12-17

The access token is in memory, so after a reload `accessToken` is `null`. But `null` means two different things: "logged out" or "not checked yet". `isBootstrapped` tells them apart.

| `isBootstrapped` | `accessToken` | Meaning | Guards do |
|---|---|---|---|
| `false` | `null` | Checking the session | Show a loader. Do **not** redirect |
| `true` | token | Logged in | Render the page |
| `true` | `null` | Logged out | Redirect to `/login` |

Flow, run once at app start (`store/restoreSession.ts`):

```
POST /auth/refresh       → new access token (stored through the single-flight refreshAccessToken)
GET  /users/me           → the user (refresh does not return it)
dispatch setCredentials({ user, accessToken })
finally dispatch setBootstrapped()   ← always, success or failure, so the loader never hangs
```

- `clearAuth` must keep `isBootstrapped: true`, or a logout would send the app back to the loader.
- Reuse the **same single-flight** `refreshAccessToken()` as the interceptor. React StrictMode runs effects twice in development, and a second refresh with a rotated cookie could trip the backend's reuse detection.
- A timeout for a hung restore request is deferred.
- Notes: `docs/doubts/session-bootstrap-notes.md` (scenarios A to I), `docs/interview/session-bootstrap-interview.md`.

### Axios Interceptor Strategy

```
Request interceptor  → attach Authorization: Bearer <accessToken>
Response interceptor → on 401 with code TOKEN_EXPIRED, when the request
                       - is not already retried (`_retried` flag), and
                       - is not an auth path (NO_REFRESH_PATHS):
                       join the in-flight refresh, or start one
                       → retry the original request once with the new token
                       → refresh fails: onLogout() (dispatch clearAuth), reject the error
```

This is the **silent token refresh** pattern. The retry sits **after** the try/catch that handles the refresh, so a failed retry is not mistaken for a failed refresh. Notes: `docs/doubts/axios-refresh-doubts.md`.

### Client Storage Policy (localStorage and friends)

The token rules above stay absolute. For everything else:

| Safe to store (UI convenience) | Never store |
|---|---|
| Theme (light/dark) | Access or refresh token (any form) |
| Guest cart (product IDs and quantities only) — pending decision | Passwords, OTP codes, card data |
| Recently viewed product IDs | Full user profile or other PII |
| Search terms, product-list filters and sort | Role or permissions as an authority (the backend decides) |
| Cookie consent, dismissed banners | API response caches (RTK Query owns the cache) |
| Optional hint "has logged in before" (to skip the startup refresh for first-time visitors) — pending decision | Anything that grants access if read by another script |

Rules:

1. Wrap every read and write in `try/catch` (private mode or a full quota throws).
2. Version the key, for example `shopwave:v1:cart`.
3. Validate on read with a Zod schema. Storage is user-editable input, not trusted data.
4. On logout, clear user-specific entries.
5. If `redux-persist` is ever used, **whitelist UI slices only**. Never `auth`, never the RTK Query cache.

**Single-flight refresh (required):** when the access token expires, many requests can
fail with 401 at the same moment. Each must not fire its own `/auth/refresh`. The first 401
starts one refresh promise; every other 401 awaits that same promise. Without this, a token
expiry wave at 1M users becomes a refresh stampede against the backend.

**Store wiring:** `axiosClient.ts` exposes a `registerAuthHandlers({ getToken, onRefreshed, onLogout })`
function. `store/index.ts` calls it once at startup. This keeps the dependency direction
one-way (see section 3).

### CSRF Protection

The backend sets `SameSite=Strict` on the refresh cookie, so cross-site requests
cannot trigger a token refresh. No CSRF tokens needed.

### Input Sanitization

All form input is validated with Zod schemas before sending to the backend.
Never trust the backend's error messages as safe HTML — always escape.

### Content Security Policy

Add to `index.html`:
```html
<meta http-equiv="Content-Security-Policy"
  content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';">
```

---

## 6. Story Points — Sprint by Sprint

> **Points key:** 1 = 2 hrs | 2 = 4 hrs | 3 = 1 day | 5 = 2 days | 8 = 3 days

---

### EPIC 1 — Foundation Setup (Sprint 1)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-001 | Scaffold Vite + React + TS project | 1 | Vite config, TSConfig paths |
| SP-002 | Install & configure Tailwind + shadcn/ui | 1 | CSS toolchain, cn() utility |
| SP-003 | Setup React Router v7 (route tree, nested routes) | 2 | Outlet, route guards |
| SP-004 | Axios client: base URL, interceptors, single-flight token refresh | 3 | Token refresh flow, retry logic, concurrency |
| SP-005 | Redux store: configureStore, typed hooks, authSlice, RTK Query baseApi over axios | 5 | Slices, typed hooks, RTK Query setup |
| SP-006 | Layout: Navbar + Footer + mobile menu | 2 | Responsive Tailwind, reading Redux state |
| SP-007 | ProtectedRoute + AdminRoute guards (via useAuth); wait for `isBootstrapped`, return to the original page after login | 1 | Layout routes with `<Outlet/>`, `<Navigate>`, `location.state.from` |
| SP-056 | Session restore on app start: export `refreshAccessToken`, `restoreSession`, `isBootstrapped` flow | 3 | Three-state auth, single-flight refresh vs StrictMode and token rotation |

**Sprint 1 Total: 18 points**

---

### EPIC 2 — Authentication Pages (Sprint 2)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-008 | Login page (email/password + form validation) | 3 | RHF + Zod, RTK Query mutation, dispatch setCredentials |
| SP-009 | Register page | 2 | Multi-field validation, optimistic UI |
| SP-010 | Verify email page (token from URL param) | 1 | useSearchParams, one-time flow |
| SP-011 | Forgot password page | 1 | Quiet success (don't leak email existence) |
| SP-012 | Reset password page (token from URL) | 2 | Token in URL, password strength meter |
| SP-013 | OTP phone login (request + 6-digit input) | 3 | OTP UI pattern, countdown timer |
| SP-014 | Resend verification email | 1 | Rate limit feedback, disabled button |

**Sprint 2 Total: 13 points**

---

### EPIC 3 — Product Catalog (Sprint 3)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-015 | Home page: hero + featured products + categories | 3 | Suspense, skeleton loaders, RTK Query hooks |
| SP-016 | Product listing page with filters (price, category) | 5 | URL search params as filter state, query args |
| SP-017 | Product detail page (images, description, quantity) | 3 | Image gallery, slug routing |
| SP-018 | Live search (debounced, 300ms) | 2 | useDebounce hook, query abort |
| SP-019 | Pagination component | 1 | Page param in URL |
| SP-020 | Product star ratings display | 1 | Controlled rating component |

**Sprint 3 Total: 15 points**

---

### EPIC 4 — Cart & Wishlist (Sprint 4)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-021 | Cart drawer (slide-in from right) | 3 | Radix Dialog, cartUiSlice open/close |
| SP-022 | Add to cart button (optimistic update) | 2 | RTK Query mutation + onQueryStarted optimistic update and rollback |
| SP-023 | Cart item quantity increment/decrement | 2 | Debounced PATCH request |
| SP-024 | Cart total with line items | 1 | Derived values with createSelector |
| SP-025 | Wishlist toggle button (heart icon) | 2 | Authenticated action, 401 redirect |

**Sprint 4 Total: 10 points**

---

### EPIC 5 — Checkout & Orders (Sprint 5)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-026 | Checkout page — step 1: address selection | 3 | Multi-step form (wizard pattern) |
| SP-027 | Checkout page — step 2: coupon code input | 2 | Server-validated discount |
| SP-028 | Checkout page — step 3: order summary | 1 | Confirm before pay |
| SP-029 | Mock payment (confirm button, no card UI) | 2 | Idempotency key on frontend |
| SP-030 | Stripe Elements card input | 5 | PCI compliance, Stripe.js, Elements |
| SP-031 | Order confirmation page | 1 | Navigate after mutation success |
| SP-032 | Order history list | 2 | Status badge, date formatting |
| SP-033 | Order detail page | 2 | Timeline, invoice download link |
| SP-034 | Invoice PDF download | 1 | blob response, createObjectURL |

**Sprint 5 Total: 19 points**

---

### EPIC 6 — Account Management (Sprint 6)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-035 | Profile page (edit name, phone, avatar upload) | 3 | File input, multipart/form-data, tag invalidation |
| SP-036 | Address book CRUD | 3 | Full CRUD in one page, default toggle |
| SP-037 | Active sessions list + revoke | 2 | Security-aware UI, device info |
| SP-038 | Product review form (stars + text, only after purchase) | 3 | Controlled star input, 403 handling |
| SP-039 | Change password | 1 | Current password confirm |

**Sprint 6 Total: 12 points**

---

### EPIC 7 — Admin Panel (Sprint 7)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-040 | Admin dashboard (revenue, orders, users stats) | 3 | Charts (recharts), stat tiles |
| SP-041 | User management table (search, suspend, role) | 3 | Server-side paginated table |
| SP-042 | Product management (list, create, edit, delete) | 5 | Image upload, rich form, tag invalidation |
| SP-043 | Product image upload (multi-image, re-order) | 3 | File drag-and-drop, preview |
| SP-044 | Order management (filter by status, update) | 3 | Status state machine on UI |
| SP-045 | Coupon management (create, list, delete) | 2 | Form + date picker |

**Sprint 7 Total: 19 points**

---

### EPIC 8 — Polish & Production-Readiness (Sprint 8)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-046 | Error boundaries per route | 1 | React error boundaries |
| SP-047 | 404 page | 1 | Catch-all route |
| SP-048 | Loading skeletons everywhere | 2 | Tailwind animate-pulse |
| SP-049 | Responsive design audit (mobile) | 2 | Tailwind sm/md/lg breakpoints |
| SP-050 | SEO: document title + meta tags per page | 1 | react-helmet or useEffect title |
| SP-051 | Environment config (.env.development, .env.production, .env.e2e.*) — **done**, see `docs/env-files.md` | 1 | VITE_ prefix rules, mode-specific files, build-time inlining |
| SP-052 | Unit tests for Axios interceptors, single-flight refresh, and auth slice | 3 | Vitest, msw (mock service worker) |
| SP-053 | Accessibility audit (keyboard nav, ARIA) | 2 | axe-core, skip links |
| SP-054 | Route-level code splitting (React.lazy) for bundle size | 2 | Dynamic import, Suspense boundaries, admin code excluded from customer bundle |
| SP-055 | Playwright E2E: setup (**done**), login + guard redirect + session-watch (**done**); still to do: reload keeps session (needs SP-056), return-to-page, admin redirect for a customer, logout | 3 | Locators, web-first assertions, `storageState`, route interception |

**Sprint 8 Total: 18 points**

---

### Grand Total: ~124 Story Points (~35–45 developer-days)

---

## 7. Page Designs (ASCII Wireframes)

### Home Page

```
┌──────────────────────────────────────────────────┐
│  🛒 ShopWave          Search…    Cart(2)  Login  │  ← Navbar
├──────────────────────────────────────────────────┤
│                                                  │
│    ╔══════════════════════════════════════╗      │
│    ║  Summer Sale — Up to 50% Off         ║      │
│    ║  [Shop Now]                          ║      │
│    ╚══════════════════════════════════════╝      │  ← Hero
│                                                  │
│  ─── Categories ─────────────────────────────── │
│  [Electronics] [Fashion] [Home] [Sports] [Books] │
│                                                  │
│  ─── Featured Products ──────────────────────── │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐           │
│  │ IMG  │ │ IMG  │ │ IMG  │ │ IMG  │           │
│  │      │ │      │ │      │ │      │           │
│  │$29.99│ │$49.99│ │$14.99│ │$99.99│           │
│  │★★★★☆│ │★★★★★│ │★★★☆☆│ │★★★★☆│           │
│  │[Cart]│ │[Cart]│ │[Cart]│ │[Cart]│           │
│  └──────┘ └──────┘ └──────┘ └──────┘           │
│                                                  │
└──────────────────────────────────────────────────┘
```

### Product Listing Page

```
┌──────────────────────────────────────────────────┐
│  Navbar (same as above)                          │
├──────────────────────────────────────────────────┤
│  Electronics (342 results)                       │
│                                                  │
│  ┌────────────┐  ┌──────────────────────────┐   │
│  │ FILTERS    │  │ Sort: Price Low → High ▼ │   │
│  │            │  ├──────────────────────────┤   │
│  │ Category   │  │ ┌──────┐ ┌──────┐        │   │
│  │ ○ All      │  │ │ IMG  │ │ IMG  │  ...   │   │
│  │ ● Electronics│ │ │      │ │      │        │   │
│  │ ○ Fashion  │  │ │$29.99│ │$49.99│        │   │
│  │            │  │ │★★★★☆│ │★★★★★│        │   │
│  │ Price      │  │ └──────┘ └──────┘        │   │
│  │ $0 ──●── $500│ │                          │   │
│  │            │  │ ┌──────┐ ┌──────┐        │   │
│  │ Rating     │  │ │ IMG  │ │ IMG  │  ...   │   │
│  │ ★★★★☆ +   │  │ └──────┘ └──────┘        │   │
│  │            │  │                          │   │
│  │ [Apply]    │  │  < 1  2  3  4  5 >       │   │
│  └────────────┘  └──────────────────────────┘   │
└──────────────────────────────────────────────────┘
```

### Product Detail Page

```
┌──────────────────────────────────────────────────┐
│  Navbar                                          │
├──────────────────────────────────────────────────┤
│  Home > Electronics > Headphones > AirPods Pro  │  ← Breadcrumb
│                                                  │
│  ┌───────────────────┐  ┌──────────────────────┐│
│  │                   │  │ Apple AirPods Pro    ││
│  │                   │  │ ★★★★☆  (234 reviews) ││
│  │    [Main Image]   │  │                      ││
│  │                   │  │ $249.99              ││
│  │                   │  │ ~~$299.99~~ Save 17% ││
│  └───────────────────┘  │                      ││
│  [img1][img2][img3][+2] │ Qty: [ - 1 + ]       ││
│                         │                      ││
│                         │ [ Add to Cart  🛒 ]   ││
│                         │ [ ♡ Add to Wishlist ] ││
│                         │                      ││
│                         │ ✓ In Stock (12 left)  ││
│                         │ ✓ Free shipping >$50  ││
│                         └──────────────────────┘│
│                                                  │
│  ─── Description ────────────────────────────── │
│  Active Noise Cancellation. Transparency mode…   │
│                                                  │
│  ─── Reviews (234) ──────────────────────────── │
│  ★★★★★  "Excellent sound quality!" — John D.    │
│  ★★★★☆  "Good but pricey" — Sarah M.           │
│  [ Write a Review ] (only after purchase)        │
└──────────────────────────────────────────────────┘
```

### Cart Drawer (slides from right)

```
                    ┌──────────────────────────┐
                    │ 🛒 Your Cart (2 items)  ✕ │
                    ├──────────────────────────┤
                    │ ┌──────────────────────┐ │
                    │ │ [IMG] AirPods Pro    │ │
                    │ │       $249.99        │ │
                    │ │  [ - 1 + ]    🗑️    │ │
                    │ └──────────────────────┘ │
                    │ ┌──────────────────────┐ │
                    │ │ [IMG] iPhone Case    │ │
                    │ │       $19.99         │ │
                    │ │  [ - 2 + ]    🗑️    │ │
                    │ └──────────────────────┘ │
                    ├──────────────────────────┤
                    │ Subtotal:      $289.97   │
                    │ Shipping:      FREE      │
                    │ ─────────────────────── │
                    │ Total:         $289.97   │
                    │                         │
                    │  [ Proceed to Checkout ] │
                    │  [ Continue Shopping  ] │
                    └──────────────────────────┘
```

### Checkout — 3-Step Wizard

```
Step 1: Address          Step 2: Coupon           Step 3: Review & Pay
─────────────────        ───────────────────      ─────────────────────
① Address ─── ② Coupon ─── ③ Payment

┌────────────────────────────────────────────────┐
│                                                │
│  Shipping Address                              │
│                                                │
│  ○ 123 Main St, New York, NY 10001  [Default]  │
│  ○ 456 Oak Ave, Brooklyn, NY 11201             │
│  + Add New Address                             │
│                                                │
│                     [Continue to Coupon →]     │
└────────────────────────────────────────────────┘

┌────────────────────────────────────────────────┐
│  Coupon Code                                   │
│                                                │
│  [ SUMMER20          ] [Apply]                 │
│  ✓ 20% off applied! Saving $57.99              │
│                                                │
│  Order Summary                                 │
│  AirPods Pro × 1          $249.99              │
│  iPhone Case × 2           $39.98              │
│  Subtotal                 $289.97              │
│  Discount (SUMMER20)      -$57.99              │
│  Shipping                   FREE               │
│  ─────────────────────────────────             │
│  Total                    $231.98              │
│                                                │
│  [← Back]              [Continue to Pay →]     │
└────────────────────────────────────────────────┘

┌────────────────────────────────────────────────┐
│  Payment                                       │
│                                                │
│  ┌──────────────────────────────────────────┐  │
│  │ Card number  [4242 4242 4242 4242      ]  │  │  ← Stripe Element
│  │ Expiry  [12/26]   CVV  [123]             │  │     (PCI compliant)
│  └──────────────────────────────────────────┘  │
│                                                │
│  🔒 Payments secured by Stripe                 │
│                                                │
│  [← Back]              [Pay $231.98]           │
└────────────────────────────────────────────────┘
```

### Order Confirmation

```
┌──────────────────────────────────────────────────┐
│                                                  │
│          ✅  Order Placed Successfully!           │
│                                                  │
│          Order #SW-2024-00042                    │
│          Placed on 30 Nov 2024                   │
│                                                  │
│  ┌────────────────────────────────────────────┐  │
│  │  TIMELINE                                  │  │
│  │  ● Order Placed      30 Nov 11:32 AM       │  │
│  │  ○ Processing        ~1 hour               │  │
│  │  ○ Shipped           ~1-2 days             │  │
│  │  ○ Delivered         ~3-5 days             │  │
│  └────────────────────────────────────────────┘  │
│                                                  │
│  Shipping to: 123 Main St, New York, NY 10001    │
│                                                  │
│  [ View Order Details ]  [ Download Invoice ]    │
│  [ Continue Shopping  ]                          │
└──────────────────────────────────────────────────┘
```

### Account Dashboard (sidebar layout)

```
┌──────────────────────────────────────────────────┐
│  Navbar                                          │
├────────────┬─────────────────────────────────────┤
│            │  My Orders                          │
│  Account   │                                     │
│  ─────────  │  Filter: [ All ▼ ] [ Nov 2024 ▼ ] │
│  Profile   │  ─────────────────────────────────  │
│  Orders  ← │  ┌───────────────────────────────┐  │
│  Wishlist  │  │ #SW-42  AirPods Pro + 1 more  │  │
│  Addresses │  │ $289.97  •  Shipped  •  3 Nov  │  │
│  Sessions  │  │          [ Track ] [ Invoice ] │  │
│  ─────────  │  └───────────────────────────────┘  │
│  Logout    │  ┌───────────────────────────────┐  │
│            │  │ #SW-38  iPhone Case × 2       │  │
│            │  │ $39.98  •  Delivered •  1 Nov  │  │
│            │  │          [ Review  ] [ Invoice ]│  │
│            │  └───────────────────────────────┘  │
└────────────┴─────────────────────────────────────┘
```

### Admin Dashboard

```
┌──────────────────────────────────────────────────┐
│  🛒 ShopWave Admin                    admin@…    │
├──────────┬───────────────────────────────────────┤
│ Dashboard│                                       │
│ Users    │  OVERVIEW — November 2024             │
│ Products │                                       │
│ Orders   │  ┌────────┐ ┌────────┐ ┌────────┐    │
│ Coupons  │  │Revenue │ │Orders  │ │Users   │    │
│          │  │$12,480 │ │  342   │ │ 1,204  │    │
│          │  │↑ 12%   │ │↑ 8%   │ │↑ 24%  │    │
│          │  └────────┘ └────────┘ └────────┘    │
│          │                                       │
│          │  Revenue (last 30 days)               │
│          │  ████████████████████████             │
│          │  ─────────────────────────            │
│          │  1 Nov              30 Nov             │
│          │                                       │
│          │  Recent Orders                         │
│          │  #SW-42  John D.   $289  Shipped      │
│          │  #SW-41  Sarah M.  $149  Processing   │
└──────────┴───────────────────────────────────────┘
```

---

## 8. Learning Milestones

After completing each epic you should be able to answer:

| Epic | You Should Understand |
|---|---|
| 1 — Foundation | Why Redux Toolkit over plain Redux; how Axios interceptors chain; why RTK Query needs a custom baseQuery to keep Axios |
| 2 — Auth | Silent token refresh with a single in-flight refresh; why access tokens live in Redux memory, never in localStorage or redux-persist; why `isBootstrapped` exists and what the three auth states are |
| 3 — Catalog | URL as state (why filters live in searchParams not Redux); how RTK Query caches by query args |
| 4 — Cart | Optimistic updates and rollback with `onQueryStarted`; why cart lives in Redis not DB |
| 5 — Checkout | Idempotency keys; PCI compliance and why Stripe Elements exist |
| 6 — Account | File upload (multipart/form-data) in React; tag-based invalidation after a mutation |
| 7 — Admin | Role-based rendering; why the backend still checks RBAC even if frontend hides the button |
| 8 — Polish | Why CSP headers exist; what an error boundary prevents; why route-level code splitting shrinks the customer bundle |

---

## 9. Run & Test Commands

```bash
# Install
npm create vite@latest ecommerce-frontend -- --template react-ts
cd ecommerce-frontend
npm install

# State management, HTTP, and forms
npm install @reduxjs/toolkit react-redux axios react-hook-form zod

# Dev server (connects to backend on :4000)
npm run dev        # → http://localhost:5173

# Type check (the root tsconfig only has references, so a plain `tsc --noEmit` checks nothing)
npx tsc -b                                  # or: npx tsc -p tsconfig.app.json --noEmit

# Run unit/component tests (Vitest is installed, but there is no `test` script or vitest.config.ts yet)
npx vitest run

# Run end-to-end tests (Playwright; starts backend + frontend if not already running)
npm run test:e2e           # headless
npm run test:e2e:ui        # interactive UI mode
npm run test:e2e:report    # open the last HTML report

# Build for production
npm run build
npm run preview    # preview the production build locally
```

### Backend must be running first:

```bash
# Terminal 1 — backend
cd c:\RAVI_KANT_YADAV\Self_Study\Learning_FullStack\NODE_JS\ecommerce-backend
npm run dev        # → http://localhost:4000
npm run worker     # Terminal 2 — outbox worker

# Swagger docs
open http://localhost:4000/api/docs
```

---

## 10. Testing Strategy & Environment Files

### Decision record

```
Status:      Accepted — 2026-12-17
Decision:    Vitest + Testing Library + MSW for unit/component tests.
             Playwright for a SMALL set of end-to-end tests on critical flows.
Why E2E:     The access token is memory-only and the refresh token is an HttpOnly cookie.
             Reload, cookie path, CORS and redirects only show up in a real browser.
```

### Test pyramid for ShopWave

| Level | Tool | Covers | Where |
|---|---|---|---|
| Unit | Vitest | `authSlice` reducers, interceptor single-flight refresh | next to the code (`*.test.ts`) |
| Component | Vitest + RTL + MSW | Login form states, guards | next to the code |
| **E2E** | **Playwright** | login, reload keeps session, protected/admin redirects, logout | `e2e/*.spec.ts` |

Keep E2E to critical flows only: it is the slowest and most expensive layer.

### E2E configuration (decided)

- `baseURL` = the **frontend** (`http://localhost:5173`), not `VITE_API_URL`. The Playwright config runs in Node and does not read Vite's `.env` files.
- `webServer` is an **array**: backend (`npm run dev` in the backend folder, ready when `/ready` answers, because it checks Postgres and Redis) and frontend (`npm run dev` with `--strictPort`).
- `reuseExistingServer` is on locally, off in CI.
- One browser (Chromium) until the suite is stable. Trace and screenshot only on failure.
- Settings come from `.env.e2e.local` (git-ignored); the shell overrides the file.
- `e2e/` lives outside `src/`. If a `vitest.config.ts` is added, it must exclude `e2e/**`.
- Test accounts are the backend's dev seed users. Never real credentials. Saved logins (`storageState`) contain cookies, so they go under `playwright/.auth/` (git-ignored).

### E2E progress (2026-12-17)

- `e2e/auth.spec.ts`: wrong password, admin and customer login (lands on `/`, Redux holds token + user + role), logged-out redirect to `/login`. 4 pass; "return to the wanted page" is `test.fixme` until `ProtectedRoute` passes `state={{ from }}`.
- `e2e/session-watch.spec.ts` (`npm run test:e2e:watch`): keeps the browser open for `E2E_WATCH_MINUTES` (10 by default in `.env.e2e.watch`), checks every `E2E_WATCH_INTERVAL_SECONDS` that the auth state is present with zero full reloads, and records every auth change with `store.subscribe`.
- **Decision:** the store is exposed as `window.__store` **only** when `import.meta.env.DEV` is true (`src/store/index.ts`). Verified: a production build contains 0 occurrences. Helpers return `hasToken: boolean`, never the token, because values returned from `page.evaluate` end up in traces.
- Beginner guide: `docs/doubts/playwright-how-it-works.md`.

### Known follow-ups

- **Browser matrix deferred (decided 2026-12-17):** for now only Playwright's bundled Chromium is used, in a visible window (`headless: false`, `slowMo: 300` for watching). An `edge` project exists but is opt-in (`E2E_EDGE=1`): on this managed PC an admin policy disables DevTools remote debugging for Edge, so Playwright cannot launch it. Revisit later (ask IT, or run Edge/Firefox/WebKit in CI). Before CI, make `headless` depend on `CI` and `slowMo` opt-in.
- The generated `.github/workflows/playwright.yml` sits inside this folder, but the git root is two levels up, so GitHub ignores it. It also has no backend or database, so it would fail. Revisit with CI.
- First real E2E test that is expected to **fail** until the session-restore step exists: "reload keeps me logged in".

### Environment files

Full table and variable reference: [`docs/env-files.md`](docs/env-files.md).

| File | Read by | Committed |
|---|---|---|
| `.env` | Vite, every mode (kept near-empty) | No (repo-root ignore) |
| `.env.development` | Vite, `npm run dev` | Yes |
| `.env.production` | Vite, `npm run build` | Yes (placeholder URL for now) |
| `.env.e2e.example` | template | Yes |
| `.env.e2e.local` | Playwright config (Node) | No |

Rules: only `VITE_*` variables reach the browser, and they are public. Values are inlined at build time. `VITE_API_URL` must end in `/api/v1` because the refresh cookie path is `/api/v1/auth`.

---

## Quick Reference — Key Concepts to Read Before Each Epic

| Epic | Read First |
|---|---|
| Foundation | [Redux Toolkit Quick Start](https://redux-toolkit.js.org/tutorials/quick-start) |
| Foundation | [React Router Tutorial](https://reactrouter.com/en/main/start/tutorial) (the project uses v7 in library mode) |
| Auth | [RTK Query mutations](https://redux-toolkit.js.org/rtk-query/usage/mutations) |
| Auth | [RTK Query custom baseQuery](https://redux-toolkit.js.org/rtk-query/usage/customizing-queries) |
| Catalog | [URL as state — React Router searchParams](https://reactrouter.com/en/main/hooks/use-search-params) |
| Cart | [RTK Query optimistic updates](https://redux-toolkit.js.org/rtk-query/usage/optimistic-updates) |
| Checkout | [Stripe React Elements docs](https://stripe.com/docs/stripe-js/react) |
| Admin | [TanStack Table](https://tanstack.com/table/latest) for sortable/paginated tables |

---

*Plan version 1.3 — 2026-12-17 — ShopWave Frontend. v1.3 refreshes the stack versions (React 19, TS 6, Vite 8, Tailwind 4, Zod 4, Router 7), records the shadcn-over-MUI decision, the session-bootstrap design and the client storage policy, corrects the Account API paths, and adds SP-056. v1.2 added Playwright E2E, env-file layout (section 10) and SP-055. v1.1 superseded v1.0 (Zustand + TanStack Query); see section 2 for the decision record.*
