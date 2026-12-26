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
- Unit tests for report aggregation, unavailable NL-agent/cost reporting, and failure isolation.
- An end-to-end integration test that starts the real Commerce API and MCP Server against PostgreSQL, executes all **28 scenarios** (24 direct MCP workflow scenarios + 4 NL-agent-pending scenarios), and writes the generated sample reports to:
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
- `EVAL_JSON_OUT` (default: `docs/EVAL_REPORT.json`)
- `EVAL_MD_OUT` (default: `docs/EVAL_REPORT.md`)

## Honest Reporting of Natural-Language Agent Metrics

- BiteBridge AI does not yet include a natural-language Genie LLM agent.
- Therefore, **direct MCP workflow scenarios** (`mcp_workflow`) are executed and scored against the real MCP server and database, while **natural-language-only scenarios** (`nl_agent_required`: ambiguous queries, missing context, >₹2,000 confirmation policy, zero-match alternative suggestions) are marked `skipped_no_agent`.
- `nlAgentSuccessRate` and `providerCostUsd` are reported as `null` (`unavailable`) rather than fabricated.

## Distance-Based Delivery ETA Model

- `estimatedPrepMinutes`: maximum `prepMinutes` across all items in the order.
- When customer `(lat, lng)` coordinates are present on `UserProfile`:
  - `straightLineKm` is computed via the Haversine formula between restaurant and customer coordinates.
  - `distanceKm = straightLineKm * 1.3` (rounded to 2 decimals).
  - `estimatedTravelMinutes = Math.max(5, Math.round((roadDistanceKm / 22) * 60))` (22 km/h average urban speed, 5-minute minimum).
  - `estimatedTotalMinutes = estimatedPrepMinutes + estimatedTravelMinutes`, with `etaBasis: "haversine_estimate"`.
- When customer coordinates are missing, `estimatedTravelMinutes`, `estimatedTotalMinutes`, and `distanceKm` are `null`, with `etaBasis: "prep_only_no_user_coordinates"`.
