# ShopWave — E-Commerce Frontend
## Complete Plan: A to Z | Production-Grade | Skill-Builder

> **Goal:** Build the React/TypeScript frontend that plugs into the ShopWave backend
> (Node.js/Express on `http://localhost:4000`). Every decision is explained so you
> understand *why*, not just *what*.

---

## Table of Contents

1. [Technology Stack](#1-technology-stack)
2. [State Management Decision — Zustand vs Redux](#2-state-management-decision--zustand-vs-redux)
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
| Routing | **React Router** | v6 | Nested routes, loaders, file-based organization |
| Server State | **TanStack Query** | v5 | Caching, refetch, mutations — replaces raw `useEffect` for API calls |
| Client State | **Zustand** | 4.x | Auth store + cart count; tiny (1KB) no-boilerplate store |
| Styling | **Tailwind CSS** | 3.x | Utility-first; no naming fatigue; perfect for rapid iteration |
| Components | **shadcn/ui** | latest | Radix primitives + Tailwind; accessible, unstyled, copy-pasted |
| Forms | **React Hook Form** | 7.x | Performant; uncontrolled inputs; integrates with Zod |
| Validation | **Zod** | 3.x | Same schemas the backend uses; share types end-to-end |
| HTTP | **Axios** | 1.x | Interceptors for token refresh; request/response transforms |
| Notifications | **React Hot Toast** | 2.x | 1-line toasts; accessible; works in Suspense |
| Icons | **Lucide React** | latest | Tree-shakable SVG icons |
| Dates | **date-fns** | 3.x | Lightweight, immutable date helpers |
| Payments | **@stripe/stripe-js** | 3.x | Stripe Elements for PCI-compliant card input |
| Testing | **Vitest + RTL** | latest | Same engine as backend; `@testing-library/react` |
| Linting | **ESLint + Prettier** | latest | Enforce consistent code style |

### Why these choices (the interview answer)

```
React Query  = no more loading/error/data useState boilerplate
Zustand      = Redux without the ceremony (no actions, no reducers)
Tailwind     = no class name collisions; delete CSS safely
shadcn/ui    = you OWN the component source; Radix handles a11y
Zod          = validation runs in browser AND Node; one source of truth
```

---

## 2. State Management Decision — Zustand vs Redux

### The myth: "More data → Redux"

The amount of data has **nothing to do** with which state manager you need.
Ask yourself: **where does that data actually live?**

```
1,000 products   → PostgreSQL (backend)
342 orders       → PostgreSQL (backend)
Cart items       → Redis (backend)
```

None of that lives in your frontend store. It lives on the server.
Your frontend just **fetches and displays** it.

### Two kinds of state

```
Server state  → data that lives on the server, your UI borrows it
              → TanStack Query handles this (caching, refetch, pagination)

Client state  → data that only exists in the browser
              → auth token, cart drawer open/closed, selected theme
              → THIS is what Zustand or Redux manages
```

### For ShopWave — what is actually client state?

```
Products list        → TanStack Query  (server state)
Orders history       → TanStack Query  (server state)
Cart items           → TanStack Query  (server state)
Logged-in user info  → Zustand ← tiny
Access token         → Zustand ← tiny
Cart drawer open?    → Zustand ← tiny
```

The "ample data" of an e-commerce site is all server state.
Actual client state is ~5 fields. Redux for 5 fields is a cannon to kill a fly.

---

### When Redux IS the right choice

Redux makes sense when you have **complex client-owned state** that:
- Changes frequently from many different places simultaneously
- Needs to be predictable and traceable (who changed what, when)
- Has many async side effects that depend on each other

#### Real examples where Redux wins

**1. Collaborative Document Editor (Google Docs clone)**
```
User A types → state changes
User B types → state changes
User C deletes → state changes
Undo/Redo history → 50 state snapshots

Who changed what? When? Can I replay it?
→ Redux time-travel debugging is built for this.
```

**2. Trading / Stock Dashboard**
```
Live prices updating every 500ms
Multiple watchlists open simultaneously
Active orders streaming in via WebSocket
All panels reading the same data

→ Redux's strict unidirectional flow prevents race conditions.
```

**3. Complex Multi-Step Workflow (Insurance, Tax, Legal apps)**
```
Step 1 → personal details
Step 2 → incident details
Step 3 → upload documents
Step 4 → review & submit

User jumps back to Step 1, changes something →
Steps 3 and 4 must react. Save draft. Resume later.

→ Redux Toolkit makes state transitions explicit and auditable.
```

**4. Enterprise Admin Panel (10+ developers)**
```
50 modules, 10 devs working simultaneously, junior devs on team.
You NEED strict patterns everyone follows.
Redux DevTools to debug "who broke the state".

→ Redux enforces one way to do things.
   Zustand gives too much freedom at this team scale.
```

**5. Offline-First PWA (Field inspection, delivery apps)**
```
App used in areas with no internet.
All data lives CLIENT-SIDE until sync.
50-field forms, photos, equipment status — stored locally.

→ This is genuinely client-owned state.
   Redux + Redux Persist is the standard pattern here.
```

---

### Quick reference table

| App Type | Use |
|---|---|
| E-commerce storefront | Zustand + TanStack Query ✓ |
| Blog / news site | TanStack Query only |
| Trading dashboard | Redux Toolkit |
| Google Docs clone | Redux Toolkit |
| Offline field inspection app | Redux + Redux Persist |
| Enterprise ERP (large team) | Redux Toolkit |
| Small SaaS tool | Zustand + TanStack Query |

### The one-line test

> **"If you disabled the internet right now, would your app still have important data to manage?"**

- **Yes** → Redux (data lives on the client)
- **No** → Zustand + TanStack Query (data lives on the server)

For ShopWave — no internet means no products, no cart, no orders worth showing.
The data lives on the server. **Zustand wins.**

---

## 3. Folder Structure

```
ecommerce-frontend/
├── public/                     # Static assets
│   └── favicon.ico
├── src/
│   ├── api/                    # Axios client + all endpoint functions
│   │   ├── client.ts           # Axios instance + interceptors
│   │   ├── auth.api.ts
│   │   ├── catalog.api.ts
│   │   ├── cart.api.ts
│   │   ├── orders.api.ts
│   │   ├── payments.api.ts
│   │   ├── account.api.ts
│   │   └── admin.api.ts
│   ├── components/             # Shared UI
│   │   ├── ui/                 # shadcn/ui components (Button, Input, etc.)
│   │   ├── layout/             # Navbar, Footer, Sidebar
│   │   ├── product/            # ProductCard, ProductGrid, StarRating
│   │   ├── cart/               # CartDrawer, CartItem
│   │   └── common/             # LoadingSpinner, ErrorBoundary, EmptyState
│   ├── hooks/                  # Custom hooks
│   │   ├── useAuth.ts
│   │   ├── useCart.ts
│   │   └── useToast.ts
│   ├── pages/                  # Route-level components (one per URL)
│   │   ├── Home.tsx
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
│   ├── store/                  # Zustand stores
│   │   ├── authStore.ts        # user, tokens, login/logout actions
│   │   └── cartStore.ts        # itemCount, open/close drawer
│   ├── types/                  # TypeScript interfaces
│   │   ├── auth.types.ts
│   │   ├── product.types.ts
│   │   └── order.types.ts
│   ├── lib/                    # Pure helpers
│   │   ├── utils.ts            # cn() helper (Tailwind class merge)
│   │   ├── currency.ts         # formatCents(1999) → "$19.99"
│   │   └── date.ts             # formatDate helpers
│   ├── routes/
│   │   ├── index.tsx           # Route tree
│   │   ├── ProtectedRoute.tsx  # Redirect if not logged in
│   │   └── AdminRoute.tsx      # Redirect if not ADMIN
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css               # Tailwind directives
├── .env.development            # VITE_API_URL=http://localhost:4000
├── .env.production             # VITE_API_URL=https://api.shopwave.com
├── index.html
├── vite.config.ts
├── tailwind.config.ts
├── tsconfig.json
├── .eslintrc.json
└── package.json
```

---

## 4. API Integration Map

> Backend base URL: `http://localhost:4000/api/v1`

### Auth (src/api/auth.api.ts)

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
❌ localStorage  → XSS can steal tokens → attacker gets full account access
❌ sessionStorage → same risk as localStorage
✅ Memory (Zustand) → JS theft still possible but token dies on tab close
✅ HttpOnly Cookie → JS cannot read it at all (BEST for refresh token)
```

**Decision:**
- `accessToken` → stored in Zustand memory only (never persisted)
- `refreshToken` → sent as HttpOnly cookie by the backend (/api/v1/auth endpoints only)
- On page refresh → call `/auth/refresh` immediately (cookie is sent automatically)

### Axios Interceptor Strategy

```
Request interceptor  → attach Authorization: Bearer <accessToken>
Response interceptor → on 401, try /auth/refresh once, replay original request
                       on second 401, dispatch logout + redirect to /login
```

This is called the **silent token refresh** pattern. Interview-ready concept.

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
| SP-003 | Setup React Router v6 (route tree, nested routes) | 2 | Outlet, loader pattern |
| SP-004 | Axios client with base URL + interceptors | 3 | Token refresh flow, retry logic |
| SP-005 | Zustand auth store (login/logout/refresh on mount) | 3 | State management without Redux |
| SP-006 | Layout: Navbar + Footer + mobile menu | 2 | Responsive Tailwind, Zustand reading |
| SP-007 | ProtectedRoute + AdminRoute guards | 1 | HOC pattern, declarative auth |

**Sprint 1 Total: 13 points**

---

### EPIC 2 — Authentication Pages (Sprint 2)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-008 | Login page (email/password + form validation) | 3 | RHF + Zod, mutation |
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
| SP-015 | Home page: hero + featured products + categories | 3 | Suspense, skeleton loaders |
| SP-016 | Product listing page with filters (price, category) | 5 | URL search params as filter state |
| SP-017 | Product detail page (images, description, quantity) | 3 | Image gallery, slug routing |
| SP-018 | Live search (debounced, 300ms) | 2 | useDebounce hook, query abort |
| SP-019 | Pagination component | 1 | Page param in URL |
| SP-020 | Product star ratings display | 1 | Controlled rating component |

**Sprint 3 Total: 15 points**

---

### EPIC 4 — Cart & Wishlist (Sprint 4)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-021 | Cart drawer (slide-in from right) | 3 | Radix Dialog, Zustand open/close |
| SP-022 | Add to cart button (optimistic update) | 2 | useMutation + optimistic rollback |
| SP-023 | Cart item quantity increment/decrement | 2 | Debounced PATCH request |
| SP-024 | Cart total with line items | 1 | Computed values in Zustand |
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
| SP-031 | Order confirmation page | 1 | useNavigate after mutation |
| SP-032 | Order history list | 2 | Status badge, date formatting |
| SP-033 | Order detail page | 2 | Timeline, invoice download link |
| SP-034 | Invoice PDF download | 1 | blob response, createObjectURL |

**Sprint 5 Total: 19 points**

---

### EPIC 6 — Account Management (Sprint 6)

| ID | Story | Points | What You Learn |
|---|---|---|---|
| SP-035 | Profile page (edit name, phone, avatar upload) | 3 | File input, multipart/form-data |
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
| SP-042 | Product management (list, create, edit, delete) | 5 | Image upload, rich form |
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
| SP-052 | Unit tests for Axios interceptors + auth store | 3 | Vitest, msw (mock service worker) |
| SP-053 | Accessibility audit (keyboard nav, ARIA) | 2 | axe-core, skip links |

**Sprint 8 Total: 13 points**

---

### Grand Total: ~114 Story Points (~35–45 developer-days at learning pace)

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
| 1 — Foundation | Why Vite beats CRA; how Axios interceptors chain; Zustand vs Redux |
| 2 — Auth | Silent token refresh; why access tokens live in memory not localStorage |
| 3 — Catalog | URL as state (why filters live in searchParams not useState) |
| 4 — Cart | Optimistic updates and rollback; why cart lives in Redis not DB |
| 5 — Checkout | Idempotency keys; PCI compliance and why Stripe Elements exist |
| 6 — Account | File upload (multipart/form-data) in React |
| 7 — Admin | Role-based rendering; why the backend still checks RBAC even if frontend hides the button |
| 8 — Polish | Why CSP headers exist; what an error boundary prevents |

---

## 9. Run & Test Commands

```bash
# Install
npm create vite@latest ecommerce-frontend -- --template react-ts
cd ecommerce-frontend
npm install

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
| Foundation | [React Router v6 Tutorial](https://reactrouter.com/en/main/start/tutorial) |
| Auth | [TanStack Query mutations](https://tanstack.com/query/latest/docs/framework/react/guides/mutations) |
| Catalog | [URL as state — React Router searchParams](https://reactrouter.com/en/main/hooks/use-search-params) |
| Cart | [TanStack Query optimistic updates](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates) |
| Checkout | [Stripe React Elements docs](https://stripe.com/docs/stripe-js/react) |
| Admin | [TanStack Table](https://tanstack.com/table/latest) for sortable/paginated tables |

---

*Plan version 1.0 — 2026-11-30 — ShopWave Frontend*
