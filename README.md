# BiteBridge AI

BiteBridge AI is an AI-powered food-ordering platform built on a PostgreSQL-backed Commerce API, an official Model Context Protocol (MCP) Server (Streamable HTTP), a conversational Genie Agent, and a React web application.

## 1. Architecture Overview

The monorepo is organized as a `pnpm` workspace:

- `apps/api` (`@bitebridge/api`) — Express 5 + TypeScript Commerce API (auth, profiles, restaurant search, menus, carts, order preview/placement/tracking/cancellation, Genie HTTP routes, evaluation token endpoint).
- `apps/mcp-server` (`@bitebridge/mcp-server`) — Official `@modelcontextprotocol/sdk` Streamable HTTP server exposing 8 authenticated tools at `/mcp`.
- `apps/web` (`@bitebridge/web`) — React 19 + Vite 6 + TypeScript frontend (auth, profile preferences, restaurant/menu browsing, cart sidebar, two-step checkout, order tracking, and Genie chat workspace).
- `packages/core` (`@bitebridge/core`) — Shared domain logic (dietary/Jain/allergen/budget guardrails, cart/order validation, Haversine delivery ETA calculation).
- `packages/shared` (`@bitebridge/shared`) — Shared Zod schemas and TypeScript types.
- `packages/db` (`@bitebridge/db`) — Prisma schema, PostgreSQL migrations, and `twiggy_genie_v1` dataset importer/verifier.
- `packages/agent` (`@bitebridge/agent`) — `GenieAgent` conversational planner (Gemini provider with deterministic local fallback) communicating over MCP.
- `packages/eval` (`@bitebridge/eval`) — End-to-end evaluation runner and JSON/Markdown reporter.

## 2. Key Features & MCP Tools

- **Backend-Enforced Guardrails:** Open-restaurant filtering (`409 RESTAURANT_CLOSED` on closed menus), saved-profile `veg` / `jain` / `eggetarian` / `nonveg` enforcement, allergen exclusions, and aggregate cart budget limits that cannot be overridden by client parameters.
- **Transactional Ordering:** Single-restaurant cart enforcement with `FOR NO KEY UPDATE` row locking and optimistic `cart.version` checks; single-use SHA-256-hashed `OrderConfirmation` tokens bound to `cartVersion` and `cartSnapshotHash`; backend-enforced two-step confirmation for orders above `₹2,000`.
- **Distance-Based Delivery ETA:** `Total ETA = Estimated Prep Time + Estimated Travel Time` using Haversine road-distance estimation (`1.3x` factor, `22 km/h`, `5 min` minimum) when customer coordinates exist, or honest `prep_only_no_user_coordinates` fallback otherwise.
- **8 Official MCP Tools (`POST /mcp`):**
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`

## 3. Technology Stack

- **Runtime & Package Manager:** Node.js `>=22.0.0`, pnpm `>=9.0.0`
- **Backend:** TypeScript, Express 5, Zod, Prisma, PostgreSQL, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`
- **MCP & AI:** `@modelcontextprotocol/sdk` (Streamable HTTP), Gemini API (`GEMINI_API_KEY`, optional with deterministic fallback)
- **Frontend:** React 19, Vite 6, Vitest 3, React Testing Library, jsdom

## 4. Prerequisites

- Node.js `>= 22.0.0`
- pnpm `>= 9.0.0`
- PostgreSQL running locally or remotely (default `postgresql://postgres:postgres@localhost:5432/bitebridge?schema=public`)

## 5. Local Development Setup

1. **Install dependencies:**
   ```powershell
   pnpm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` at the repository root and set a strong `JWT_SECRET` (at least 32 characters) and your `DATABASE_URL`:
   ```powershell
   Copy-Item .env.example .env
   ```

3. **Generate Prisma client, apply migrations, and build workspace:**
   ```powershell
   pnpm db:generate
   pnpm --filter @bitebridge/db migrate:deploy
   pnpm --filter @bitebridge/db migrate:status
   pnpm build
   ```

4. **Import the `twiggy_genie_v1` dataset:**
   ```powershell
   pnpm --filter @bitebridge/db import:dataset
   ```

5. **Start the services (in separate terminals):**
   ```powershell
   pnpm dev:api   # Commerce API on http://localhost:4000
   pnpm dev:mcp   # MCP Server on http://localhost:4100/mcp
   pnpm dev:web   # Frontend on http://localhost:5173
   ```

## 6. Build, Typecheck & Test Commands

```powershell
# Full workspace build & typecheck
pnpm build
pnpm typecheck

# Package test suites (API, MCP, Agent, Eval, and DB require PostgreSQL running)
# Note: API integration tests require TEST_DATABASE_URL pointing to a separate *_test database
# (e.g. created via `CREATE DATABASE bitebridge_test;`, migrated, and seeded with `import:dataset`).
pnpm --filter @bitebridge/db test
pnpm --filter @bitebridge/api test
pnpm --filter @bitebridge/mcp-server test
pnpm --filter @bitebridge/agent test
pnpm --filter @bitebridge/eval test
pnpm --filter @bitebridge/web test

# Standalone evaluation CLI (requires API and MCP server running)
pnpm --filter @bitebridge/eval eval
```

## 7. MCP Endpoint & Authentication

- **Endpoint:** `POST /mcp` (stateless Streamable HTTP transport).
- **Authentication:** Every request requires `Authorization: Bearer <jwt>`. The MCP server validates the token against the Commerce API (`GET /profile`) and executes all 8 tools under that authenticated user's identity and saved profile guardrails.
- **Headers:** Browser clients must send an allowed `Origin` and allow/expose `mcp-session-id` and `MCP-Protocol-Version`. Non-browser MCP SDK/CLI clients without an `Origin` header are permitted.

## 8. Production Deployment & Security Checklist

- **`JWT_SECRET`:** Must be at least 32 random characters; tokens default to `JWT_EXPIRES_IN=1h` using `HS256`.
- **`EVAL_API_SECRET` (`POST /api/eval/token`):**
  - Must be at least 16 characters when configured.
  - If `NODE_ENV=production` and `EVAL_API_SECRET` is unset, `POST /api/eval/token` returns `403 EVAL_DISABLED`.
  - When configured (in any environment), requests must supply a matching `x-eval-secret` header (verified in constant time via SHA-256 + `timingSafeEqual`).
- **MCP `CORS_ORIGIN`:**
  - `apps/mcp-server` requires an explicit comma-separated `http://` or `https://` origin allowlist in `NODE_ENV=production`.
  - Wildcard `*`, empty values, paths, query strings, fragments, trailing slashes, and credentials in origins are rejected at startup and with `403 CORS_ORIGIN_FORBIDDEN` at runtime.
- **`TRUST_PROXY` (`apps/api`):**
  - Defaults to `false` (ignores `X-Forwarded-For` to prevent rate-limit spoofing).
  - Behind a reverse proxy (Nginx/ALB/Cloudflare), set `TRUST_PROXY` to the exact hop count (`1`..`10`) or `"loopback"` / `"linklocal"` / `"uniquelocal"`. `"true"` is rejected.
- **Rate Limiting & Session TTLs:**
  - `RATE_LIMIT_ENABLED` defaults to `true` in `production` and `development` (`false` in `test`).
  - `ORDER_CONFIRMATION_TTL_SECONDS` defaults to `600` (10 minutes).
  - `AGENT_SESSION_TTL_MS` defaults to `1800000` (30 minutes), with a background `.unref()`ed reaper and graceful `dispose()` on `SIGINT`/`SIGTERM`.
  - **Scaling limitation:** Rate-limit buckets (`express-rate-limit` `MemoryStore`) and `GenieAgent` sessions are stored in-memory per API process. Multi-replica production deployments require sticky sessions or an external shared store (e.g., Redis).

## 9. Troubleshooting

- **PostgreSQL connection errors (`ECONNREFUSED localhost:5432`):** Ensure PostgreSQL is running and `DATABASE_URL` in `.env` matches your database credentials, then run `prisma migrate deploy` and `import:dataset`.
- **Genie falls back to `deterministic_local_planner`:** When `GEMINI_API_KEY` is unset or Gemini times out/returns malformed JSON, `GenieAgent` safely falls back to its deterministic planner without failing requests.
- **`403 CORS_ORIGIN_FORBIDDEN` on `/mcp`:** Verify the browser's exact `Origin` (`scheme://host[:port]`) is listed in `CORS_ORIGIN` for `@bitebridge/mcp-server` without a trailing slash or path.
- **`429 RATE_LIMIT_EXCEEDED`:** Excessive `/auth/login`, `/auth/register`, `/api/eval/token`, or `/agent/chat` requests trigger rate limiting. Check `TRUST_PROXY` if multiple users behind a reverse proxy share one IP, or set `RATE_LIMIT_ENABLED=false` for local load testing.
