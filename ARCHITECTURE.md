# BiteBridge AI — Technical Architecture

This document describes the verified technical architecture of BiteBridge AI based on the repository source code and Prisma schema.

---

## 1. System Architecture

```mermaid
flowchart TD
    Browser["Web Frontend (apps/web, React 19 + Vite)"] -->|HTTP + Bearer JWT| API["Commerce API (apps/api, Express 5)"]
    ExternalMCP["External MCP Clients"] -->|Streamable HTTP POST /mcp + Bearer JWT| MCP["MCP Server (apps/mcp-server, Express 5)"]
    API -->|GenieAgent MCP Client| MCP
    MCP -->|CommerceApiClient HTTP + Bearer JWT| API
    API -->|Guardrails, ETA, Snapshot Hash| Core["@bitebridge/core"]
    MCP -->|Query Schemas & Validation| Shared["@bitebridge/shared"]
    API -->|Schemas & Types| Shared
    Agent["GenieAgent (@bitebridge/agent)"] -->|Tool Orchestration| MCP
    API -->|In-process Router| Agent
    API -->|Prisma Client| DB[("PostgreSQL (@bitebridge/db)")]
    Agent -.->|Optional LLM Planner| Gemini["Google Gemini API"]
```

---

## 2. Package & Service Responsibilities

- **`apps/web` (`@bitebridge/web`)**: React 19 SPA (`AuthPage`, `RestaurantBrowser`, `CartSidebar`, `OrderCheckoutPanel`, `OrderSuccessCard`, `OrdersPage`, `ProfileSettings`, `GenieWorkspace`) communicating via `apiClient` (`apps/web/src/api/client.ts`) with `15s` default timeout (`30s` for Genie chat), `AbortSignal` support, and `401` session cleanup.
- **`apps/api` (`@bitebridge/api`)**: Express 5 REST API exposing auth, profile, restaurant/menu search, cart management, order preview/confirmation/placement/tracking/cancellation, `/api/eval/token`, `/health`, and `/agent/*` routes.
- **`apps/mcp-server` (`@bitebridge/mcp-server`)**: Stateless Streamable HTTP MCP server (`StreamableHTTPServerTransport`) registering 8 tools via `@modelcontextprotocol/sdk` (`McpServer`) and forwarding authenticated requests to the Commerce API via `CommerceApiClient`.
- **`packages/agent` (`@bitebridge/agent`)**: `GenieAgent` managing per-user MCP client connections, conversation state, Gemini planner with deterministic local fallback, and explicit confirmation gating before `place_order`.
- **`packages/core` (`@bitebridge/core`)**: Pure domain logic for dietary/Jain/allergen/budget guardrails, cart/order validation, SHA-256 confirmation/snapshot hashing, and Haversine delivery ETA calculation.
- **`packages/shared` (`@bitebridge/shared`)**: Zod request/response schemas and TypeScript contracts shared across all apps and packages.
- **`packages/db` (`@bitebridge/db`)**: Prisma `6.19.3` schema, PostgreSQL migrations, `createPrismaClient()`, and batched `importDataset()` (`twiggy_genie_v1`).

---

## 3. Request Flow: User Message to MCP Tool Execution

1. The user submits a message in `GenieWorkspace` → `POST /agent/chat` with `Authorization: Bearer <jwt>`.
2. `apps/api` runs `authenticate` → `agentUser` rate limiter → `agentIp` rate limiter → `validateRequest({ body: AgentChatRequestSchema })`.
3. `createAgentRouter` acquires a per-user async lock (`withUserLock(userId)`), loads the user's `UserProfile` from PostgreSQL, and retrieves or creates a `GenieAgent` session (evicting expired or profile-changed sessions).
4. `GenieAgent` connects to `MCP_URL` (`resolveMcpUrl(env)`) over `StreamableHTTPClientTransport` using the user's Bearer JWT, calls `search_restaurants` / `get_menu` / `add_to_cart` / `view_cart` / `preview_order` / `place_order` / `track_order` / `cancel_order` (and `PATCH /cart/items/:dishId` for quantity decreases), and returns a structured reply with `requiresConfirmation` / `requiresSecondConfirmation`.
5. On `POST /mcp`, `apps/mcp-server` verifies the Bearer token by calling `GET /profile` on `API_BASE_URL`, instantiates a per-request `McpServer` + `StreamableHTTPServerTransport` bound to that user's `AuthenticatedUserContext`, and executes the requested tool against the Commerce API.

---

## 4. Authentication & Authorization Flow

- **Password & Token Issuance:** `POST /auth/register` and `POST /auth/login` hash/verify passwords with `bcryptjs` and issue `HS256` JWTs signed with `JWT_SECRET` (minimum 32 characters, default `1h` expiry).
- **API Authorization:** Protected routes use `createAuthenticateMiddleware(env)` to validate `Authorization: Bearer <token>` and attach `req.auth = { userId, email }`. All cart, profile, confirmation, order, and agent queries filter by `userId` and return `403` / `404` on cross-user access.
- **MCP Authorization:** `authenticateMcpRequest()` rejects missing/malformed Bearer tokens with `401 UNAUTHORIZED`, delegates verification to `apiClient.verifyUserProfile(token)`, and returns `502 UPSTREAM_UNAVAILABLE` if the Commerce API is unreachable.
- **Evaluator Endpoint:** `POST /api/eval/token` returns `403 EVAL_DISABLED` in `production` unless `EVAL_API_SECRET` (min 16 chars) is set and matched in constant time via SHA-256 + `timingSafeEqual` on `x-eval-secret`.

---

## 5. Official MCP Tools (`apps/mcp-server/src/tools.ts`)

| Tool Name | Input Responsibility | Backend Action & Output |
| :--- | :--- | :--- |
| `search_restaurants` | `city`, `cuisine`, `name`, `minRating`, `priceBand`, `page`, `limit` | Calls `GET /restaurants`; returns open restaurants matching filters |
| `get_menu` | `restaurantId`, `q`, `vegType`, `jainFriendly`, `maxPrice`, `maxSpiceLevel`, `page`, `limit` | Calls `GET /restaurants/:restaurantId/menu`; returns guardrail-filtered dishes |
| `add_to_cart` | `dishId`, `quantity` | Calls `POST /cart/items`; returns updated active cart |
| `view_cart` | *(no required arguments)* | Calls `GET /cart`; returns current active cart and subtotal |
| `preview_order` | *(no required arguments)* | Calls `POST /orders/preview`; returns live prices, ETA, and `confirmationId` (`requiresSecondConfirmation` if `> ₹2,000`) |
| `place_order` | `confirmationId`, `deliveryAddress`, optional `secondConfirmationId` | Calls `POST /orders`; places order atomically using single-use confirmation tokens |
| `track_order` | `orderId` (UUID) | Calls `GET /orders/:orderId`; returns current order status, items, and ETA |
| `cancel_order` | `orderId` (UUID) | Calls `POST /orders/:orderId/cancel`; cancels eligible orders |

---

## 6. Database Schema & Entity Relationships

Prisma schema (`packages/db/prisma/schema.prisma`) models:

```mermaid
erDiagram
    User ||--o| UserProfile : has
    User ||--o{ Cart : owns
    User ||--o{ Order : places
    User ||--o{ OrderConfirmation : creates
    Restaurant ||--o{ Dish : serves
    Restaurant ||--o{ Cart : scoped_to
    Restaurant ||--o{ Order : fulfills
    Cart ||--o{ CartItem : contains
    Cart ||--o{ OrderConfirmation : snapshots
    Cart ||--o{ Order : converts_to
    Dish ||--o{ CartItem : referenced_by
    Dish ||--o{ OrderItem : ordered_as
    OrderConfirmation ||--o| Order : authorizes
    Order ||--o{ OrderItem : contains
```

Key fields & invariants:
- **`Restaurant` (`restaurants`)**: `id` (`VarChar(16)`), `name`, `city`, `cuisine`, `lat`, `lng`, `rating`, `openHours`, `isOpen`, `priceBand`.
- **`Dish` (`dishes`)**: `id` (`VarChar(16)`), `restaurantId`, `name`, `vegType` (`veg`\|`egg`\|`nonveg`), `jainFriendly`, `spiceLevel`, `allergens` (`String[]` with GIN index), `price`, `prepMinutes`, `rating`.
- **`User` (`users`) & `UserProfile` (`user_profiles`)**: `email` (unique), `passwordHash`, `diet` (`veg`\|`jain`\|`eggetarian`\|`nonveg`), `allergens`, `city`, `budget`, `address`, `lat`, `lng`.
- **`Cart` (`carts`) & `CartItem` (`cart_items`)**: `restaurantId`, `version` (optimistic concurrency), `status` (`active`\|`checked_out`\|`abandoned`), `@@unique([cartId, dishId])`.
- **`OrderConfirmation` (`order_confirmations`)**: `cartVersion`, `cartSnapshotHash`, `totalAmount`, `token` (unique SHA-256 hash), `secondTokenHash` (unique), `expiresAt`, `secondConfirmedAt`, `usedAt`.
- **`Order` (`orders`) & `OrderItem` (`order_items`)**: `status` (`pending_confirmation`\|`PLACED`\|`confirmed`\|`preparing`\|`delivered`\|`cancelled`), `deliveryAddress`, `totalAmount`, ETA fields (`estimatedPrepMinutes`, `estimatedTravelMinutes`, `estimatedTotalMinutes`, `distanceKm`, `etaBasis`).

---

## 7. Validation, Guardrails & Error Handling

- **Schema Validation:** All API inputs are validated via Zod (`validateRequest`), and MCP tool arguments are validated by Zod schemas registered on `McpServer`.
- **Guardrails (`@bitebridge/core`):** Open-only restaurant search (`409 RESTAURANT_CLOSED`), saved diet/Jain/allergen/budget enforcement, single-restaurant cart constraint (`409 CART_RESTAURANT_CONFLICT`), and server-side price/total computation.
- **Error Sanitization:** `apps/api/src/middleware/error-handler.ts` maps Zod validation (`400`), malformed JSON (`400 INVALID_JSON`), oversized bodies (`413 PAYLOAD_TOO_LARGE`), Prisma `P2002`/`P2034` (`409`), Prisma `P1001`/`P1008`/`P2024` & init errors (`503 SERVICE_UNAVAILABLE`), and unexpected errors (`500 INTERNAL_SERVER_ERROR`) without leaking stack traces or DB credentials. `apps/mcp-server` returns sanitized JSON-RPC `-32700` / `-32603` and `413 PAYLOAD_TOO_LARGE` errors.

---

## 8. Security Measures

- `helmet` security headers (`crossOriginResourcePolicy: "cross-origin"`) and `x-powered-by` disabled on both `api` and `mcp-server`.
- Strict `CORS_ORIGIN` allowlist validation on `mcp-server` in production (`403 CORS_ORIGIN_FORBIDDEN` for unauthorized or malformed origins).
- `express-rate-limit` on `/auth/login`, `/auth/register`, `/api/eval/token`, and `/agent/chat`, with validated `TRUST_PROXY` (`"true"` rejected) and IPv6-safe `ipKeyGenerator`.
- `GenieAgent` MCP transport recovery resets only the failed client/transport reference without retrying mutating tool calls (`add_to_cart`, `place_order`, `cancel_order`).

---

## 9. Deployment Architecture (`vercel.json`)

- Single Vercel project with three services:
  - `web` (`apps/web`, Vite static output `dist`)
  - `api` (`apps/api`, Express serverless entrypoint `src/app.ts`)
  - `mcp-server` (`apps/mcp-server`, Express serverless entrypoint `src/server.ts`, bound to `api` via `API_BASE_URL`)
- Top-level `rewrites` route `/health`, `/auth/(.*)`, `/agent/(.*)`, `/profile`, `/restaurants`, `/restaurants/(.*)`, `/cart`, `/cart/(.*)`, `/orders`, `/orders/(.*)`, and `/api/eval/token` to `api`; `/mcp` to `mcp-server`; and `/(.*)` to `web`.
- Supabase PostgreSQL uses port `6543` (`DATABASE_URL` with `?pgbouncer=true`) at runtime and port `5432` (`DIRECT_URL`) for Prisma migrations.

---

## 10. Engineering Trade-offs & Known Limitations

- **Stateless MCP HTTP (`sessionIdGenerator: undefined`)**: Chosen for Vercel serverless compatibility and clean per-request auth isolation, trading off server-side MCP SSE session persistence.
- **In-Memory Agent Sessions & Rate-Limit Store**: Simple and zero-dependency for single-instance/Fluid Compute warm reuse, but not shared across multiple serverless instances or cold starts.
- **Optional Gemini with Deterministic Fallback**: Guarantees predictable behavior and testability without an API key, while supporting Gemini NLU when `GEMINI_API_KEY` is configured.
