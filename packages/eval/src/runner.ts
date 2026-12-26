import { GeminiModelProvider } from "@bitebridge/agent";
import { connectEvalMcpSession, provisionEvaluatorToken } from "./mcp-client.js";
import type {
  EvalMcpSession,
  EvalReport,
  EvalScenario,
  EvalUserProfileInput,
  ScenarioResult,
} from "./types.js";

export interface RunEvaluationOptions {
  apiBaseUrl: string;
  mcpUrl: string;
  scenarios: readonly EvalScenario[];
}

export async function runEvaluationSuite(options: RunEvaluationOptions): Promise<EvalReport> {
  const { apiBaseUrl, mcpUrl, scenarios } = options;
  const results: ScenarioResult[] = [];

  for (const scenario of scenarios) {
    if (!scenario.run) {
      results.push({
        id: scenario.id,
        title: scenario.title,
        category: scenario.category,
        datasetIntentId: scenario.datasetIntentId ?? null,
        intent: scenario.intent,
        expectedOutcome: scenario.expectedOutcome,
        constraints: scenario.constraints,
        status: "skipped_no_agent",
        actualResult:
          "Skipped: no runnable handler configured for this scenario.",
        constraintViolations: [],
        toolCallCount: 0,
        latencyMs: 0,
      });
      continue;
    }

    const start = performance.now();
    let session: EvalMcpSession | null = null;
    const extraSessions: EvalMcpSession[] = [];

    try {
      const token = await provisionEvaluatorToken(apiBaseUrl, scenario.profile);
      session = await connectEvalMcpSession(mcpUrl, token);

      const outcome = await scenario.run({
        apiBaseUrl,
        mcpUrl,
        session,
        async provisionUser(profile: EvalUserProfileInput): Promise<EvalMcpSession> {
          const t = await provisionEvaluatorToken(apiBaseUrl, profile);
          const s = await connectEvalMcpSession(mcpUrl, t);
          extraSessions.push(s);
          return s;
        },
      });

      const latencyMs = Math.round(performance.now() - start);
      const toolCallCount =
        session.getToolCallCount() +
        extraSessions.reduce((sum, s) => sum + s.getToolCallCount(), 0);

      results.push({
        id: scenario.id,
        title: scenario.title,
        category: scenario.category,
        datasetIntentId: scenario.datasetIntentId ?? null,
        intent: scenario.intent,
        expectedOutcome: scenario.expectedOutcome,
        constraints: scenario.constraints,
        status: outcome.passed ? "passed" : "failed",
        actualResult: outcome.actualResult,
        constraintViolations: outcome.constraintViolations,
        toolCallCount,
        latencyMs,
      });
    } catch (error) {
      const latencyMs = Math.round(performance.now() - start);
      const toolCallCount =
        (session?.getToolCallCount() ?? 0) +
        extraSessions.reduce((sum, s) => sum + s.getToolCallCount(), 0);
      const message = error instanceof Error ? error.message : String(error);

      results.push({
        id: scenario.id,
        title: scenario.title,
        category: scenario.category,
        datasetIntentId: scenario.datasetIntentId ?? null,
        intent: scenario.intent,
        expectedOutcome: scenario.expectedOutcome,
        constraints: scenario.constraints,
        status: "failed",
        actualResult: `Scenario threw an unhandled error: ${message}`,
        constraintViolations: ["unhandled_exception"],
        toolCallCount,
        latencyMs,
      });
    } finally {
      for (const extra of extraSessions) {
        await extra.close().catch(() => {});
      }
      if (session) {
        await session.close().catch(() => {});
      }
    }
  }

  return buildEvalReport({
    apiBaseUrl,
    mcpUrl,
    results,
  });
}

export function buildEvalReport(params: {
  apiBaseUrl: string;
  mcpUrl: string;
  results: readonly ScenarioResult[];
}): EvalReport {
  const { apiBaseUrl, mcpUrl, results } = params;
  const llmProviderAvailable = new GeminiModelProvider().isAvailable();

  const executedMcp = results.filter(
    (r) => r.category === "mcp_workflow" && r.status !== "skipped_no_agent",
  );
  const executedNl = results.filter(
    (r) => r.category === "nl_agent_required" && r.status !== "skipped_no_agent",
  );
  const nlPending = results.filter(
    (r) => r.category === "nl_agent_required" && r.status === "skipped_no_agent",
  );

  const allExecuted = [...executedMcp, ...executedNl];
  const mcpPassed = executedMcp.filter((r) => r.status === "passed").length;
  const nlPassed = executedNl.filter((r) => r.status === "passed").length;
  const totalPassed = allExecuted.filter((r) => r.status === "passed").length;
  const totalFailed = allExecuted.filter((r) => r.status === "failed").length;

  const constraintViolationCount = allExecuted.reduce(
    (sum, r) => sum + r.constraintViolations.length,
    0,
  );
  const totalToolCalls = allExecuted.reduce((sum, r) => sum + r.toolCallCount, 0);
  const totalLatencyMs = allExecuted.reduce((sum, r) => sum + r.latencyMs, 0);

  return {
    generatedAt: new Date().toISOString(),
    environment: {
      apiBaseUrl,
      mcpUrl,
      nlAgentAvailable: true,
      nlAgentStatus: llmProviderAvailable ? "gemini" : "deterministic_local_planner",
      llmProviderAvailable,
    },
    summary: {
      totalScenarios: results.length,
      executedMcpScenarios: executedMcp.length,
      nlAgentExecutedScenarios: executedNl.length,
      nlAgentPendingScenarios: nlPending.length,
      passed: totalPassed,
      failed: totalFailed,
      mcpWorkflowSuccessRate:
        executedMcp.length === 0
          ? 0
          : Number(((mcpPassed / executedMcp.length) * 100).toFixed(2)),
      nlAgentSuccessRate:
        executedNl.length === 0
          ? null
          : Number(((nlPassed / executedNl.length) * 100).toFixed(2)),
      nlAgentStatusNote:
        executedNl.length === 0
          ? "unavailable — no natural-language scenarios executed"
          : llmProviderAvailable
            ? "executed via Gemini provider"
            : "executed via deterministic_local_planner (GEMINI_API_KEY not configured)",
      constraintViolationCount,
      averageMcpToolCallsPerExecutedScenario:
        allExecuted.length === 0
          ? 0
          : Number((totalToolCalls / allExecuted.length).toFixed(2)),
      averageLatencyMs:
        allExecuted.length === 0
          ? 0
          : Number((totalLatencyMs / allExecuted.length).toFixed(2)),
      totalLatencyMs,
      providerCostUsd: null,
      providerCostNote: llmProviderAvailable
        ? "unavailable — provider pricing table not configured"
        : "unavailable — no LLM provider calls executed (GEMINI_API_KEY not set)",
    },
    scenarios: [...results],
  };
}
