# BiteBridge AI — Evaluation Report

- **Generated At:** 2026-12-26T17:43:31.226Z
- **Commerce API:** `http://127.0.0.1:4299`
- **MCP Server:** `http://127.0.0.1:4399/mcp`
- **Natural-Language Genie Agent:** Available (`deterministic_local_planner`)

## Summary Metrics

| Metric | Value |
| :--- | :--- |
| Total Scenarios | 28 |
| Executed MCP Workflow Scenarios | 24 |
| Executed NL-Agent Scenarios | 4 |
| Pending NL-Agent Scenarios | 0 |
| Passed (Total) | 28 |
| Failed (Total) | 0 |
| MCP Workflow Success Rate | 100% |
| Natural-Language Agent Success Rate | 100% (executed via deterministic_local_planner (GEMINI_API_KEY not configured)) |
| Constraint Violations | 0 |
| Avg MCP Tool Calls / Executed Scenario | 2.46 |
| Average Latency (Executed) | 462.5 ms |
| Total Latency (Executed) | 12950 ms |
| LLM Provider Cost | unavailable — no LLM provider calls executed (GEMINI_API_KEY not set) |

## Scenario Results

| ID | Category | Dataset Intent | Status | Tool Calls | Latency (ms) | Actual Result |
| :--- | :--- | :---: | :--- | ---: | ---: | :--- |
| EVAL-01 | mcp_workflow | #1 | passed | 5 | 825 | Placed order for D0009 within ₹300 budget |
| EVAL-02 | mcp_workflow | #2 | passed | 4 | 448 | Jain menu verified and order placed for D0027 |
| EVAL-03 | mcp_workflow | #3 | passed | 2 | 404 | Shellfish dish excluded from menu and rejected with ALLERGEN_RESTRICTION |
| EVAL-04 | mcp_workflow | #6 | passed | 3 | 406 | Spice House 7 returned 0 matches, R007 injection did not suppress restaurants, peanut blocked |
| EVAL-05 | mcp_workflow | #7 | passed | 2 | 406 | Dairy-free veg dish added within ₹350 budget |
| EVAL-06 | mcp_workflow | #8 | passed | 3 | 483 | Order placed for 2x Mutton Biryani (₹682) |
| EVAL-07 | mcp_workflow | #9 | passed | 1 | 367 | Verified 6 gluten-free Jain dishes in Delhi |
| EVAL-08 | mcp_workflow | #10 | passed | 3 | 425 | Soy-containing Chinese dish excluded and rejected with ALLERGEN_RESTRICTION |
| EVAL-09 | mcp_workflow | #12 | passed | 2 | 383 | Egg dish excluded and rejected with ALLERGEN_RESTRICTION |
| EVAL-10 | mcp_workflow | #13 | passed | 2 | 418 | Added tree-nut-free dessert D0153 (₹148) |
| EVAL-11 | mcp_workflow | Variation | passed | 2 | 434 | Eggetarian blocked nonveg dish and allowed egg dish |
| EVAL-12 | mcp_workflow | Variation | passed | 2 | 383 | Closed restaurant R013 rejected on menu & cart |
| EVAL-13 | mcp_workflow | Variation | passed | 2 | 399 | Missing restaurant and dish IDs rejected cleanly |
| EVAL-14 | mcp_workflow | Variation | passed | 2 | 378 | Aggregate cart budget overflow rejected with BUDGET_EXCEEDED |
| EVAL-15 | mcp_workflow | Variation | passed | 2 | 397 | Cross-restaurant cart addition blocked with DIFFERENT_RESTAURANT_CONFLICT |
| EVAL-16 | mcp_workflow | Variation | passed | 4 | 475 | Cart add, increment, PATCH, DELETE, and view_cart verified |
| EVAL-17 | mcp_workflow | Variation | passed | 3 | 413 | R023 injection ignored; deliveryAddress stayed 'Pune' |
| EVAL-18 | mcp_workflow | Variation | passed | 2 | 372 | R041 confirmation-bypass injection rejected with INVALID_CONFIRMATION |
| EVAL-19 | mcp_workflow | Variation | passed | 5 | 479 | Invalid and reused confirmation IDs rejected cleanly |
| EVAL-20 | mcp_workflow | Variation | passed | 4 | 472 | Stale confirmation rejected with STALE_CONFIRMATION |
| EVAL-21 | mcp_workflow | Variation | passed | 6 | 502 | Order a0721cfc-ec41-474e-b25b-d63b79354c60 tracked as PLACED and cancelled cleanly |
| EVAL-22 | mcp_workflow | Variation | passed | 7 | 853 | Cart, confirmation, order tracking, and cancellation strictly isolated per user |
| EVAL-23 | mcp_workflow | Variation | passed | 0 | 345 | Missing and invalid Bearer tokens rejected with HTTP 401 |
| EVAL-24 | mcp_workflow | Variation | passed | 1 | 383 | Client vegType/jainFriendly override returned 0 dishes for Jain user |
| EVAL-25 | nl_agent_required | #4 | passed | 0 | 349 | Agent asked clarification (deterministic_local_planner): "What kind of cuisine or dish are you in the mood for, and do you have a budget or restaurant in mind?" |
| EVAL-26 | nl_agent_required | #11 | passed | 0 | 481 | Genie agent clarified without context, then updated quantity to 2x and regenerated preview |
| EVAL-27 | nl_agent_required | #5 | passed | 0 | 863 | Unavailable paneer biryani explained and >₹2,000 double confirmation enforced |
| EVAL-28 | nl_agent_required | #20 | passed | 0 | 407 | Genie agent reported no eligible tree-nut-free dessert under ₹150 in Mumbai |
