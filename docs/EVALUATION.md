# BiteBridge AI — Evaluation Guide

This document explains how to run the `@bitebridge/eval` evaluation suite against the real BiteBridge Commerce API, Official MCP Server (Streamable HTTP), and PostgreSQL.

## Prerequisites

1. PostgreSQL running with migrations applied and the `twiggy_genie_v1` dataset imported:
   ```powershell
   pnpm --filter @bitebridge/db import:dataset
   ```
2. Build the workspace:
   ```powershell
   pnpm build
   ```

## Running the Automated Evaluation Tests

The `@bitebridge/eval` test suite (`packages/eval/src/eval.test.ts`) includes:
- Unit tests for report aggregation, unavailable provider-cost reporting, and failure isolation.
- An end-to-end integration test that starts the real Commerce API and MCP Server against PostgreSQL, executes **28 scenarios** (24 direct MCP workflow scenarios + 4 natural-language Genie agent scenarios using `@bitebridge/agent`), and writes the generated sample reports to:
  - `docs/EVAL_REPORT.json`
  - `docs/EVAL_REPORT.md`

Run:
```powershell
pnpm --filter @bitebridge/eval test
```

## Running the Standalone Evaluation CLI

If the Commerce API (`http://127.0.0.1:4000`) and MCP Server (`http://127.0.0.1:4100/mcp`) are already running:

```powershell
pnpm --filter @bitebridge/eval eval
```

Optional environment variables:
- `API_BASE_URL` (default: `http://127.0.0.1:4000`)
- `MCP_URL` (default: `http://127.0.0.1:4100/mcp`)
- `EVAL_API_SECRET` (sent as `x-eval-secret` when provisioning evaluator tokens if configured)
- `EVAL_JSON_OUT` (default: `docs/EVAL_REPORT.json`)
- `EVAL_MD_OUT` (default: `docs/EVAL_REPORT.md`)

## Evaluator Endpoint Security (`POST /api/eval/token`)

- **Development / Test without `EVAL_API_SECRET`:** Issues isolated evaluator user tokens directly for local evaluation runs.
- **Configured `EVAL_API_SECRET` (min 16 characters, any environment):** Requires a matching `x-eval-secret` header (validated via SHA-256 + constant-time `timingSafeEqual`); missing or invalid headers are rejected with `401` / `403` without creating database records.
- **Production without `EVAL_API_SECRET`:** Endpoint is disabled and returns `403 EVAL_DISABLED`.

## Honest Reporting of Natural-Language Agent & Cost Metrics

- `@bitebridge/agent` (`GenieAgent`) executes the 4 natural-language evaluation scenarios (`EVAL-25` through `EVAL-28`) against the real MCP server and Commerce API.
- When `GEMINI_API_KEY` is configured, `GenieAgent` uses `GeminiModelProvider` and records actual token usage; when `GEMINI_API_KEY` is unset or unavailable, `GenieAgent` falls back to `deterministic_local_planner` and `providerCostUsd` is reported as `null` (`unavailable`) rather than fabricated.

## Distance-Based Delivery ETA Model

- `estimatedPrepMinutes`: maximum `prepMinutes` across all items in the order.
- When customer `(lat, lng)` coordinates are present on `UserProfile`:
  - `straightLineKm` is computed via the Haversine formula between restaurant and customer coordinates.
  - `distanceKm = straightLineKm * 1.3` (rounded to 2 decimals).
  - `estimatedTravelMinutes = Math.max(5, Math.round((roadDistanceKm / 22) * 60))` (22 km/h average urban speed, 5-minute minimum).
  - `estimatedTotalMinutes = estimatedPrepMinutes + estimatedTravelMinutes`, with `etaBasis: "haversine_estimate"`.
- When customer coordinates are missing, `estimatedTravelMinutes`, `estimatedTotalMinutes`, and `distanceKm` are `null`, with `etaBasis: "prep_only_no_user_coordinates"`.
