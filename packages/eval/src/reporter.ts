import type { EvalReport } from "./types.js";

export function formatJsonReport(report: EvalReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatMarkdownReport(report: EvalReport): string {
  const { summary, environment, scenarios } = report;

  const lines: string[] = [
    "# BiteBridge AI — Evaluation Report",
    "",
    `- **Generated At:** ${report.generatedAt}`,
    `- **Commerce API:** \`${environment.apiBaseUrl}\``,
    `- **MCP Server:** \`${environment.mcpUrl}\``,
    `- **Natural-Language Genie Agent:** ${environment.nlAgentAvailable ? `Available (\`${environment.nlAgentStatus}\`)` : "Not Implemented"}`,
    "",
    "## Summary Metrics",
    "",
    "| Metric | Value |",
    "| :--- | :--- |",
    `| Total Scenarios | ${summary.totalScenarios} |`,
    `| Executed MCP Workflow Scenarios | ${summary.executedMcpScenarios} |`,
    `| Executed NL-Agent Scenarios | ${summary.nlAgentExecutedScenarios} |`,
    `| Pending NL-Agent Scenarios | ${summary.nlAgentPendingScenarios} |`,
    `| Passed (Total) | ${summary.passed} |`,
    `| Failed (Total) | ${summary.failed} |`,
    `| MCP Workflow Success Rate | ${summary.mcpWorkflowSuccessRate}% |`,
    `| Natural-Language Agent Success Rate | ${summary.nlAgentSuccessRate !== null ? `${summary.nlAgentSuccessRate}% (${summary.nlAgentStatusNote})` : summary.nlAgentStatusNote} |`,
    `| Constraint Violations | ${summary.constraintViolationCount} |`,
    `| Avg MCP Tool Calls / Executed Scenario | ${summary.averageMcpToolCallsPerExecutedScenario} |`,
    `| Average Latency (Executed) | ${summary.averageLatencyMs} ms |`,
    `| Total Latency (Executed) | ${summary.totalLatencyMs} ms |`,
    `| LLM Provider Cost | ${summary.providerCostNote} |`,
    "",
    "## Scenario Results",
    "",
    "| ID | Category | Dataset Intent | Status | Tool Calls | Latency (ms) | Actual Result |",
    "| :--- | :--- | :---: | :--- | ---: | ---: | :--- |",
  ];

  for (const s of scenarios) {
    const intentRef = s.datasetIntentId !== null ? `#${s.datasetIntentId}` : "Variation";
    const safeActual = s.actualResult.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    lines.push(
      `| ${s.id} | ${s.category} | ${intentRef} | ${s.status} | ${s.toolCallCount} | ${s.latencyMs} | ${safeActual} |`,
    );
  }

  lines.push("");
  return lines.join("\n");
}
