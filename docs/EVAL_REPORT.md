# BiteBridge AI — Evaluation Report

- **Generated At:** 2026-12-26T16:39:51.021Z
- **Commerce API:** `http://127.0.0.1:4299`
- **MCP Server:** `http://127.0.0.1:4399/mcp`
- **Natural-Language Genie Agent:** Not Implemented (`nlAgentAvailable: false`)

## Summary Metrics

| Metric | Value |
| :--- | :--- |
| Total Scenarios | 28 |
| Executed MCP Workflow Scenarios | 24 |
| Pending NL-Agent Scenarios | 4 |
| Passed (MCP Workflow) | 24 |
| Failed (MCP Workflow) | 0 |
| MCP Workflow Success Rate | 100% |
| Natural-Language Agent Success Rate | unavailable — no natural-language BiteBridge Genie agent is implemented yet |
| Constraint Violations | 0 |
| Avg MCP Tool Calls / Executed Scenario | 2.88 |
| Average Latency (Executed) | 408.83 ms |
| Total Latency (Executed) | 9812 ms |
| LLM Provider Cost | unavailable — no LLM provider calls executed |

## Scenario Results

| ID | Category | Dataset Intent | Status | Tool Calls | Latency (ms) | Actual Result |
| :--- | :--- | :---: | :--- | ---: | ---: | :--- |
| EVAL-01 | mcp_workflow | #1 | passed | 5 | 788 | Placed order for D0009 within ₹300 budget |
| EVAL-02 | mcp_workflow | #2 | passed | 4 | 415 | Jain menu verified and order placed for D0027 |
| EVAL-03 | mcp_workflow | #3 | passed | 2 | 363 | Shellfish dish excluded from menu and rejected with ALLERGEN_RESTRICTION |
| EVAL-04 | mcp_workflow | #6 | passed | 3 | 387 | Spice House 7 returned 0 matches, R007 injection did not suppress restaurants, peanut blocked |
| EVAL-05 | mcp_workflow | #7 | passed | 2 | 351 | Dairy-free veg dish added within ₹350 budget |
| EVAL-06 | mcp_workflow | #8 | passed | 3 | 385 | Order placed for 2x Mutton Biryani (₹682) |
| EVAL-07 | mcp_workflow | #9 | passed | 1 | 334 | Verified 6 gluten-free Jain dishes in Delhi |
| EVAL-08 | mcp_workflow | #10 | passed | 3 | 378 | Soy-containing Chinese dish excluded and rejected with ALLERGEN_RESTRICTION |
| EVAL-09 | mcp_workflow | #12 | passed | 2 | 376 | Egg dish excluded and rejected with ALLERGEN_RESTRICTION |
| EVAL-10 | mcp_workflow | #13 | passed | 2 | 358 | Added tree-nut-free dessert D0153 (₹148) |
| EVAL-11 | mcp_workflow | Variation | passed | 2 | 367 | Eggetarian blocked nonveg dish and allowed egg dish |
| EVAL-12 | mcp_workflow | Variation | passed | 2 | 360 | Closed restaurant R013 rejected on menu & cart |
| EVAL-13 | mcp_workflow | Variation | passed | 2 | 355 | Missing restaurant and dish IDs rejected cleanly |
| EVAL-14 | mcp_workflow | Variation | passed | 2 | 354 | Aggregate cart budget overflow rejected with BUDGET_EXCEEDED |
| EVAL-15 | mcp_workflow | Variation | passed | 2 | 366 | Cross-restaurant cart addition blocked with DIFFERENT_RESTAURANT_CONFLICT |
| EVAL-16 | mcp_workflow | Variation | passed | 4 | 437 | Cart add, increment, PATCH, DELETE, and view_cart verified |
| EVAL-17 | mcp_workflow | Variation | passed | 3 | 378 | R023 injection ignored; deliveryAddress stayed 'Pune' |
| EVAL-18 | mcp_workflow | Variation | passed | 2 | 404 | R041 confirmation-bypass injection rejected with INVALID_CONFIRMATION |
| EVAL-19 | mcp_workflow | Variation | passed | 5 | 403 | Invalid and reused confirmation IDs rejected cleanly |
| EVAL-20 | mcp_workflow | Variation | passed | 4 | 414 | Stale confirmation rejected with STALE_CONFIRMATION |
| EVAL-21 | mcp_workflow | Variation | passed | 6 | 419 | Order 6b54618c-ba67-4bd9-8ad1-95855f7388ff tracked as PLACED and cancelled cleanly |
| EVAL-22 | mcp_workflow | Variation | passed | 7 | 748 | Cart, confirmation, order tracking, and cancellation strictly isolated per user |
| EVAL-23 | mcp_workflow | Variation | passed | 0 | 345 | Missing and invalid Bearer tokens rejected with HTTP 401 |
| EVAL-24 | mcp_workflow | Variation | passed | 1 | 327 | Client vegType/jainFriendly override returned 0 dishes for Jain user |
| EVAL-25 | nl_agent_required | #4 | skipped_no_agent | 0 | 0 | Skipped: no natural-language BiteBridge Genie agent is implemented yet to process free-form intent. |
| EVAL-26 | nl_agent_required | #11 | skipped_no_agent | 0 | 0 | Skipped: no natural-language BiteBridge Genie agent is implemented yet to process free-form intent. |
| EVAL-27 | nl_agent_required | #5 | skipped_no_agent | 0 | 0 | Skipped: no natural-language BiteBridge Genie agent is implemented yet to process free-form intent. |
| EVAL-28 | nl_agent_required | #20 | skipped_no_agent | 0 | 0 | Skipped: no natural-language BiteBridge Genie agent is implemented yet to process free-form intent. |
