# BiteBridge AI

BiteBridge AI is an AI-powered food-ordering platform built with a PostgreSQL-backed Express 5 Commerce API, an official Model Context Protocol (MCP) Server over Streamable HTTP, a conversational Genie Agent (`Gemini` + deterministic local planner fallback), and a React 19 web application.

---

## 1. Problem Statement & Solution

**Problem:** Conversational AI ordering assistants often suffer from hallucinated menu items or prices, weak enforcement of dietary/allergen/budget constraints, race conditions during concurrent cart updates or cancellations, and unauthenticated or over-privileged tool endpoints.

**Solution:** BiteBridge AI enforces all business rules and security invariants on the backend (`@bitebridge/core` + `@bitebridge/api`) and routes AI tool calls through an authenticated MCP server (`@bitebridge/mcp-server`) using the user's own Bearer JWT:
- **Deterministic Guardrails:** Open-restaurant checks, saved-profile diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergen exclusions, and budget ceilings are enforced server-side and cannot be overridden by client or prompt parameters.
- **Transactional Integrity:** Single-restaurant carts use `FOR NO KEY UPDATE` row locking and optimistic `cart.version` checks; order placement requires single-use SHA-256-hashed `OrderConfirmation` tokens bound to `cartVersion` and `cartSnapshotHash` (plus a second explicit confirmation step for orders above `₹2,000`).
- **Official MCP Compatibility:** All 8 MCP tools are exposed at `POST /mcp` using `@modelcontextprotocol/sdk` (`StreamableHTTPServerTransport`).

---

## 2. Key Features & User Workflows

- **Authentication & Profile Guardrails:** Email/password registration and login (`bcryptjs` + `HS256` JWT), plus saved profile preferences (`city`, `diet`, `allergens`, `budget`, `address`, `lat`, `lng`).
- **Restaurant & Menu Browsing:** Search open restaurants by city, cuisine, name, minimum rating, and price band; browse menus filtered by user diet, allergen exclusions, and budget.
- **Cart & Two-Step Checkout:** Add, update, remove, or clear cart items; switch restaurants cleanly; preview orders with live DB prices and Haversine-based delivery ETA; place standard orders or complete two-step confirmation for high-value orders (`> ₹2,000`).
- **Order Tracking & Cancellation:** View order history, inspect order details, and cancel eligible orders atomically.
- **BiteBridge Genie AI Workspace:** Natural-language ordering assistant that searches restaurants, inspects menus, manages carts, previews orders, and requires explicit user confirmation before placing an order.

---

## 3. Technology Stack

Verified from workspace `package.json` files:

- **Runtime & Package Manager:** Node.js `>=22.0.0`, pnpm `>=9.0.0`
- **Backend API (`@bitebridge/api`):** TypeScript `5.8.2`, Express `5.1.0`, Zod `3.24.2`, Prisma `6.19.3`, PostgreSQL, `bcryptjs` `3.0.2`, `jsonwebtoken` `9.0.2`, `helmet` `9.0.0`, `cors` `2.8.5`, `express-rate-limit` `8.7.6`
- **MCP Server (`@bitebridge/mcp-server`):** `@modelcontextprotocol/sdk` `1.12.0` (root workspace `1.32.3` for E2E/eval), Express `5.1.0`, `helmet` `9.0.0`, Zod `3.24.2`
- **AI Agent (`@bitebridge/agent`):** Gemini API (`GEMINI_API_KEY` / `GEMINI_MODEL`, optional) with deterministic local planner fallback, MCP `StreamableHTTPClientTransport`
- **Frontend (`@bitebridge/web`):** React `19.0.0`, Vite `6.2.0`, TypeScript `5.8.2`
- **Testing & QA:** Node.js built-in test runner (`node --test`), Vitest `3.2.7`, React Testing Library `16.3.3`, `@testing-library/jest-dom` `8.0.0`, jsdom `31.3.0`, Playwright `1.66.1`

---

## 4. Architecture Overview

```mermaid
flowchart TD
    User["User Browser (React 19 + Vite)"] -->|Same-origin / REST + Bearer JWT| API["Commerce API (@bitebridge/api)"]
    ExtMCP["External MCP Clients / Evaluators"] -->|POST /mcp + Bearer JWT| MCP["MCP Server (@bitebridge/mcp-server)"]
    API -->|GenieAgent Streamable HTTP /mcp| MCP
    MCP -->|CommerceApiClient REST + Bearer JWT| API
    API -->|"@bitebridge/core Guardrails & ETA"| Core["Domain Core (@bitebridge/core)"]
    API -->|Prisma Client| DB[("PostgreSQL / Supabase")]
    API -.->|Optional LLM Planner| Gemini["Google Gemini API"]
```

For full technical details, see [ARCHITECTURE.md](file:///e:/BiteBridge-AI/ARCHITECTURE.md).

---

## 5. Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 9.0.0`
- **PostgreSQL** (local PostgreSQL 15+ or Supabase PostgreSQL)

---

## 6. Local Setup & Installation

1. **Install dependencies:**
   ```powershell
   pnpm install
   ```

2. **Create `.env` from `.env.example`:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` to set `DATABASE_URL`, `DIRECT_URL`, `TEST_DATABASE_URL` (for integration tests), and a strong `JWT_SECRET` (at least 32 characters).

3. **Generate Prisma Client, apply migrations, and build all workspace packages:**
   ```powershell
   pnpm db:generate
   pnpm --filter @bitebridge/db migrate:deploy
   pnpm --filter @bitebridge/db migrate:status
   pnpm build
   ```

4. **Import the canonical `twiggy_genie_v1` dataset (120 restaurants, 3,000 dishes):**
   ```powershell
   pnpm --filter @bitebridge/db import:dataset
   ```

5. **Start the development servers (in separate terminals):**
   ```powershell
   pnpm dev:api   # Commerce API on http://localhost:4000
   pnpm dev:mcp   # MCP Server on http://localhost:4100/mcp
   pnpm dev:web   # Frontend on http://localhost:5173
   ```

---

## 7. Environment Variables

All environment variables are documented with safe placeholders in [`.env.example`](file:///e:/BiteBridge-AI/.env.example):

| Variable | Service(s) | Required | Default / Description |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | `api`, `db` | Yes | PostgreSQL connection string (append `?pgbouncer=true` for Supabase port `6543`) |
| `DIRECT_URL` | `db` (Prisma CLI) | Yes (migrations) | Direct / session-pooler URL (port `5432` on Supabase) for `prisma migrate` |
| `TEST_DATABASE_URL` | `db`, `api`, `mcp`, `agent`, `eval` tests | Test only | Isolated test DB URL ending in `_test`; never falls back to `DATABASE_URL` |
| `API_PORT` | `api` | No | `4000` (standalone server port) |
| `NODE_ENV` | `api`, `mcp-server` | No | `development` (`development` \| `test` \| `production`) |
| `CORS_ORIGIN` | `api`, `mcp-server` | Yes in prod (`mcp-server`) | `http://localhost:5173` (`api`); explicit comma-separated HTTP/HTTPS origins required in prod for `mcp-server` |
| `TRUST_PROXY` | `api` | No | `false`; set to hop count (`1`..`10`) or `"loopback"`/`"linklocal"`/`"uniquelocal"` behind a proxy (`"true"` rejected) |
| `RATE_LIMIT_ENABLED` | `api` | No | Enabled in `development`/`production`, disabled in `test` unless overridden |
| `JWT_SECRET` | `api` | Yes | At least 32 characters (`HS256` signing secret) |
| `JWT_EXPIRES_IN` | `api` | No | `"1h"` |
| `ORDER_CONFIRMATION_TTL_SECONDS` | `api` | No | `600` |
| `MCP_URL` | `api` | No | Optional override; defaults to Vercel deployment `/mcp` on Vercel or `http://127.0.0.1:4100/mcp` locally |
| `API_BASE_URL` | `mcp-server`, `api` | Auto on Vercel | Injected into `mcp-server` by Vercel service binding; defaults to `http://localhost:4000` locally |
| `AGENT_SESSION_TTL_MS` | `api` | No | `1800000` (30 minutes) |
| `EVAL_API_SECRET` | `api` | No | Min 16 chars; when unset in `production`, `POST /api/eval/token` returns `403 EVAL_DISABLED` |
| `MCP_PORT` | `mcp-server` | No | `4100` (standalone server port) |
| `VITE_API_BASE_URL` | `web` | No | Leave unset in production for same-origin URLs; defaults to `http://localhost:4000` in Vite dev |
| `GEMINI_API_KEY` | `agent` | No | Optional; `GenieAgent` falls back to deterministic local planner if unset |
| `GEMINI_MODEL` | `agent` | No | `"gemini-2.0-flash"` |

---

## 8. API Endpoints & MCP Tools

### Commerce API Endpoints (`apps/api/src/routes/*.ts`)

- **Health & Auth:** `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /api/eval/token`
- **Profile:** `GET /profile`, `PATCH /profile`
- **Restaurants & Menus:** `GET /restaurants`, `GET /restaurants/:restaurantId/menu`
- **Cart:** `GET /cart`, `POST /cart/items`, `PATCH /cart/items/:dishId`, `DELETE /cart/items/:dishId`, `DELETE /cart`
- **Orders:** `POST /orders/preview`, `POST /orders/confirm-high-value`, `POST /orders`, `GET /orders`, `GET /orders/:orderId`, `POST /orders/:orderId/cancel`
- **Genie Agent:** `POST /agent/chat`, `POST /agent/reset`

### Official MCP Tools (`apps/mcp-server/src/tools.ts` at `/mcp`)

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

---

## 9. Authentication & Security Approach

- **JWT & Password Hashing:** Passwords hashed with `bcryptjs`; JWTs signed/verified with `HS256` and `JWT_SECRET` (min 32 chars).
- **User Isolation:** All profile, cart, confirmation, order, and agent routes scope queries by `req.auth.userId` and return `403` / `404` on cross-user access.
- **Rate Limiting:** `express-rate-limit` protects `/auth/login` (per-IP + SHA-256-hashed email failed-login limiter), `/auth/register`, `/api/eval/token`, and `/agent/chat` (per-user + per-IP).
- **HTTP & Error Hardening:** `helmet` security headers, `X-Powered-By` disabled, `1mb` JSON payload limit (`413 PAYLOAD_TOO_LARGE`), sanitized `500` / `503` / MCP JSON-RPC error responses.
- **MCP Origin Control:** Strict `CORS_ORIGIN` validation in production (rejects `*`, paths, credentials, and malformed origins with `403 CORS_ORIGIN_FORBIDDEN`) while allowing non-browser MCP clients without an `Origin` header.

---

## 10. Testing Instructions & Verified Results

```powershell
# Workspace build & typecheck
pnpm build
pnpm typecheck

# Individual package test suites
pnpm --filter @bitebridge/web test
pnpm --filter @bitebridge/db test          # Requires PostgreSQL & TEST_DATABASE_URL
pnpm --filter @bitebridge/api test         # Requires PostgreSQL & TEST_DATABASE_URL
pnpm --filter @bitebridge/mcp-server test  # Requires PostgreSQL & TEST_DATABASE_URL
pnpm --filter @bitebridge/agent test       # Requires PostgreSQL & TEST_DATABASE_URL
pnpm --filter @bitebridge/eval test        # Requires PostgreSQL & TEST_DATABASE_URL

# Full-stack Playwright E2E (requires PostgreSQL & TEST_DATABASE_URL)
pnpm test:e2e
```

**Latest Verified Local Results (current codebase):**
- `@bitebridge/web` (`vitest run`): **9/9 test files passed, 39/39 tests passed**
- `@bitebridge/db` unit importer tests (`import-dataset.test.js`): **2/2 passed**
- Non-DB `@bitebridge/api` & `@bitebridge/mcp-server` unit/middleware suites (`error-handler.test.js`, `guardrails.test.js`, `security-headers.test.js`, `shutdown.test.js`, `test-env.test.js`, `cors.test.js`, `mcp-server/dist/shutdown.test.js`): **7/7 suites, 36/36 tests passed**
- `@bitebridge/web`, `@bitebridge/api`, `@bitebridge/mcp-server`, `@bitebridge/db` builds and `tsc --noEmit` typechecks: **all passed (exit code 0)**
- *Note:* DB-backed integration tests (`auth.test.js`, `cart.test.js`, `orders.test.js`, `restaurants.test.js`, `eval.test.js`, `rate-limit.test.js`, `agent-route.test.js`, `mcp.test.ts`, `agent.test.ts`, `eval.test.ts`, `verify-dataset.ts`) require an active PostgreSQL instance configured via `TEST_DATABASE_URL`; they were not re-executed in the final documentation pass because local PostgreSQL was offline.

---

## 11. Deployment Instructions (Vercel + Supabase)

1. **Supabase Setup:** Create a PostgreSQL database and obtain:
   - `DATABASE_URL`: Transaction pooler URL (port `6543`) with `?pgbouncer=true`
   - `DIRECT_URL`: Session pooler / direct URL (port `5432`)
2. **Apply Migrations & Seed Dataset (PowerShell):**
   ```powershell
   pnpm --filter @bitebridge/shared build
   pnpm --filter @bitebridge/db build
   $env:DATABASE_URL = "<SUPABASE_PORT_5432_URL>"
   $env:DIRECT_URL   = "<SUPABASE_PORT_5432_URL>"
   pnpm --filter @bitebridge/db exec prisma migrate deploy
   node packages/db/dist/import-dataset.js
   Remove-Item Env:DATABASE_URL, Env:DIRECT_URL
   ```
3. **Vercel Multi-Service Import:** [vercel.json](file:///e:/BiteBridge-AI/vercel.json) configures `web`, `api`, and `mcp-server` in a single Vercel project with `mcp-server` → `api` (`API_BASE_URL`) binding and public rewrites. Configure `DATABASE_URL` (port `6543` + `?pgbouncer=true`), `DIRECT_URL`, `JWT_SECRET`, `NODE_ENV=production`, `TRUST_PROXY=1`, `CORS_ORIGIN` (on `mcp-server` and `api`), and optionally `GEMINI_API_KEY` / `EVAL_API_SECRET`.

---

## 12. Test Login Instructions

No hardcoded demo accounts or passwords are shipped in the database or source code. To test the application:
1. Open the web app and click **Create an account** (or call `POST /auth/register` with `name`, `email`, `password`, `city`, `diet`, `allergens`, `budget`).
2. Sign in with your registered email and password (or `POST /auth/login`).
3. For automated evaluation scripts outside production (or when `EVAL_API_SECRET` is configured), `POST /api/eval/token` issues short-lived test user JWTs.

---

## 13. Feature Status Table

| Feature | Status |
| :--- | :--- |
| Auth (register/login/JWT) & profile guardrails | Implemented and verified |
| Restaurant search, menu filtering, cart & two-step high-value orders | Implemented and verified |
| Order tracking, cancellation & concurrency row locking | Implemented and verified |
| Official MCP server (`POST /mcp`, 8 tools, strict CORS) | Implemented and verified |
| Genie Agent (`GenieWorkspace` + `GenieAgent` + deterministic fallback) | Implemented and verified |
| Batched dataset importer (`import-dataset.ts`) & migrations | Implemented and verified locally |
| Full production E2E verification on Vercel + Supabase | Implemented but not production-verified |
| Distributed Redis/DB store for rate limits & agent sessions | Planned / not implemented |

---

## 14. AI Usage & Development Assistance Log

AI coding assistants were used during development for implementation scaffolding, security/reliability audits, test-case generation, and documentation drafting. All generated code, SQL migrations, TypeScript types, security controls, and tests were reviewed against actual repository behavior and verified with `tsc`, `node --test`, and `vitest run` prior to inclusion.

---

## 15. Known Limitations & Future Improvements

- **Serverless In-Memory State:** `GenieAgent` conversation sessions (`sessions` `Map` in `apps/api/src/routes/agent.ts`) and `express-rate-limit` counters (`MemoryStore`) are instance-local in memory; under multi-instance serverless scaling or cold starts, state is not shared across instances. Moving both to Redis or PostgreSQL is a recommended next step.
- **Deployment Protection vs Self-Calls:** On Vercel, if Deployment Protection is enabled, internal server-to-server `fetch` calls from `api` to `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL` (`/mcp` and `/cart/items/:dishId`) require protection bypass or explicit custom URLs (`MCP_URL`, `API_BASE_URL`).
- **Gemini Fallback:** When `GEMINI_API_KEY` is omitted or the Gemini API is unavailable, `GenieAgent` uses its deterministic local planner rather than LLM-based NLU.
