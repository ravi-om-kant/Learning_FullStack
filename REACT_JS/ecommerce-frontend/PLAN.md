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

---

## 1. Technology Stack

| Layer | Library | Version | Why |
|---|---|---|---|
| Bundler | **Vite** | 5.x | Fastest HMR; native ESM; zero config TS |
| UI Framework | **React** | 18.x | Concurrent mode, Suspense, Server-safe hooks |
| Language | **TypeScript** | 5.x | Catch bugs at compile-time; self-documents API contracts |
| Routing | **React Router** | v6 | Nested routes, route guards, declarative layouts |
| Client State | **Redux Toolkit** | 2.x | Auth + UI state in typed slices; DevTools; one team-wide pattern |
| Server State | **RTK Query** | 2.x (in Redux Toolkit) | Caching, tag-based invalidation, request dedupe; replaces hand-written fetch/useEffect |
| Styling | **Tailwind CSS** | 3.x | Utility-first; no naming fatigue; perfect for rapid iteration |
| Components | **shadcn/ui** | latest | Radix primitives + Tailwind; accessible, unstyled, copy-pasted |
| Forms | **React Hook Form** | 7.x | Performant; uncontrolled inputs; integrates with Zod |
| Validation | **Zod** | 3.x | Same schemas the backend uses; share types end-to-end |
| HTTP | **Axios** | 1.x | Interceptors for token refresh; used as the RTK Query transport |
| Notifications | **React Hot Toast** | 2.x | 1-line toasts; accessible; works in Suspense |
| Icons | **Lucide React** | latest | Tree-shakable SVG icons |
| Dates | **date-fns** | 3.x | Lightweight, immutable date helpers |
| Payments | **@stripe/stripe-js** | 3.x | Stripe Elements for PCI-compliant card input |
| Testing | **Vitest + RTL** | latest | Same engine as backend; `@testing-library/react` |
| Linting | **ESLint + Prettier** | latest | Enforce consistent code style |

### Why these choices (the interview answer)

```
RTK Query      = caching, invalidation, dedupe; no loading/error useState boilerplate
Redux Toolkit  = typed slices + Immer; DevTools show every state change and cache entry
Tailwind       = no class name collisions; delete CSS safely
shadcn/ui      = you OWN the component source; Radix handles a11y
Zod            = validation runs in browser AND Node; one source of truth
```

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
│   │   ├── useAuth.ts              # selects authSlice via useAppSelector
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
│   │   ├── index.ts                # configureStore; exports store, RootState, AppDispatch
│   │   ├── hooks.ts                # useAppDispatch, useAppSelector (typed)
│   │   └── slices/
│   │       ├── authSlice.ts        # user, accessToken, status; setCredentials, clearAuth
│   │       └── cartUiSlice.ts      # drawer open/closed
│   ├── types/                      # TypeScript interfaces
│   │   ├── auth.types.ts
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
│   └── index.css                   # Tailwind directives
├── .env.development                # VITE_API_URL=http://localhost:4000
├── .env.production                 # VITE_API_URL=https://api.shopwave.com
├── index.html
├── vite.config.ts
├── tailwind.config.ts
├── tsconfig.json
├── .eslintrc.json
└── package.json
```

### Current status (2026-12-03)

- Installed: `@reduxjs/toolkit`, `react-redux`. Removed: `zustand`, `@tanstack/react-query`, `@tanstack/react-query-devtools` (no source file imported them).
- Created, still empty: `store/` (index, hooks, slices/authSlice, slices/cartUiSlice); `api/baseApi.ts`, `api/axiosBaseQuery.ts`, and all seven `api/endpoints/*.api.ts`. Filled in by SP-004 and SP-005.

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
| Types | `<domain>.types.ts` only, all in `src/types/`. Never a `*.type.ts` or a types file inside `hooks/` | `user.types.ts`, `auth.types.ts` |
| Store imports | Store may import `api/` and `types/`. It never imports `pages/`, `components/`, or `routes/` | enforced by review |

Store wiring: `main.tsx` wraps `<App />` in `<Provider store={store}>` (react-redux), and
`App.tsx` stays free of store setup.

---

## 4. API Integration Map

> Backend base URL: `http://localhost:4000/api/v1`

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
| Refresh Token | POST | `/auth/refresh` |
| Logout | POST | `/auth/logout` |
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
| Get Profile | GET | `/account/me` |
| Update Profile | PATCH | `/account/me` |
| Upload Avatar | POST | `/account/me/avatar` |
| List Addresses | GET | `/account/addresses` |
| Add Address | POST | `/account/addresses` |
| Update Address | PATCH | `/account/addresses/:id` |
| Delete Address | DELETE | `/account/addresses/:id` |
| Get Wishlist | GET | `/account/wishlist` |
| Toggle Wishlist | POST | `/account/wishlist/:productId` |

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
- On page load → call `/auth/refresh` once (cookie is sent automatically) to restore the session.

### Axios Interceptor Strategy

```
Request interceptor  → attach Authorization: Bearer <accessToken>
Response interceptor → on 401 (and the failing request is not /auth/refresh itself):
                       join the in-flight refresh, or start one
                       → retry the original request once with the new token
                       → refresh fails: dispatch clearAuth, redirect to /login
```

This is the **silent token refresh** pattern.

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
| SP-003 | Setup React Router v6 (route tree, nested routes) | 2 | Outlet, route guards |
| SP-004 | Axios client: base URL, interceptors, single-flight token refresh | 3 | Token refresh flow, retry logic, concurrency |
| SP-005 | Redux store: configureStore, typed hooks, authSlice, RTK Query baseApi over axios | 5 | Slices, typed hooks, RTK Query setup |
| SP-006 | Layout: Navbar + Footer + mobile menu | 2 | Responsive Tailwind, reading Redux state |
| SP-007 | ProtectedRoute + AdminRoute guards (via useAuth) | 1 | HOC pattern, declarative auth |

**Sprint 1 Total: 15 points**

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
| SP-051 | Environment config (.env.development, .env.production) | 1 | VITE_ prefix rules |
| SP-052 | Unit tests for Axios interceptors, single-flight refresh, and auth slice | 3 | Vitest, msw (mock service worker) |
| SP-053 | Accessibility audit (keyboard nav, ARIA) | 2 | axe-core, skip links |
| SP-054 | Route-level code splitting (React.lazy) for bundle size | 2 | Dynamic import, Suspense boundaries, admin code excluded from customer bundle |

**Sprint 8 Total: 15 points**

---

### Grand Total: ~116 Story Points (~35–45 developer-days)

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
| 2 — Auth | Silent token refresh with a single in-flight refresh; why access tokens live in Redux memory, never in localStorage or redux-persist |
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

# Type check
npx tsc --noEmit

# Run tests
npm test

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

## Quick Reference — Key Concepts to Read Before Each Epic

| Epic | Read First |
|---|---|
| Foundation | [Redux Toolkit Quick Start](https://redux-toolkit.js.org/tutorials/quick-start) |
| Foundation | [React Router v6 Tutorial](https://reactrouter.com/en/main/start/tutorial) |
| Auth | [RTK Query mutations](https://redux-toolkit.js.org/rtk-query/usage/mutations) |
| Auth | [RTK Query custom baseQuery](https://redux-toolkit.js.org/rtk-query/usage/customizing-queries) |
| Catalog | [URL as state — React Router searchParams](https://reactrouter.com/en/main/hooks/use-search-params) |
| Cart | [RTK Query optimistic updates](https://redux-toolkit.js.org/rtk-query/usage/optimistic-updates) |
| Checkout | [Stripe React Elements docs](https://stripe.com/docs/stripe-js/react) |
| Admin | [TanStack Table](https://tanstack.com/table/latest) for sortable/paginated tables |

---

*Plan version 1.1 — 2026-12-03 — ShopWave Frontend. Supersedes v1.0 (Zustand + TanStack Query); see section 2 for the decision record.*
