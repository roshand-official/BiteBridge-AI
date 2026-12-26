import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatJsonReport, formatMarkdownReport } from "./reporter.js";
import { runEvaluationSuite } from "./runner.js";
import { EVAL_SCENARIOS } from "./scenarios.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "../../..");

async function main(): Promise<void> {
  const apiBaseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:4000";
  const mcpUrl = process.env.MCP_URL ?? "http://127.0.0.1:4100/mcp";
  const jsonOut = process.env.EVAL_JSON_OUT ?? path.resolve(repoRoot, "docs/EVAL_REPORT.json");
  const mdOut = process.env.EVAL_MD_OUT ?? path.resolve(repoRoot, "docs/EVAL_REPORT.md");

  const report = await runEvaluationSuite({
    apiBaseUrl,
    mcpUrl,
    scenarios: EVAL_SCENARIOS,
  });

  writeFileSync(jsonOut, formatJsonReport(report), "utf8");
  writeFileSync(mdOut, formatMarkdownReport(report), "utf8");

  console.log(
    `[eval] Completed ${report.summary.executedMcpScenarios} MCP scenarios (${report.summary.passed} passed, ${report.summary.failed} failed) and ${report.summary.nlAgentPendingScenarios} NL-agent-pending scenarios.`,
  );
  console.log(`[eval] Wrote JSON report: ${jsonOut}`);
  console.log(`[eval] Wrote Markdown report: ${mdOut}`);

  if (report.summary.failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[eval] Fatal error:", err);
  process.exit(1);
});
