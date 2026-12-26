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
    if (scenario.category === "nl_agent_required" || !scenario.run) {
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
          "Skipped: no natural-language BiteBridge Genie agent is implemented yet to process free-form intent.",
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

  const executed = results.filter((r) => r.category === "mcp_workflow");
  const nlPending = results.filter((r) => r.category === "nl_agent_required");
  const passed = executed.filter((r) => r.status === "passed").length;
  const failed = executed.filter((r) => r.status === "failed").length;

  const constraintViolationCount = executed.reduce(
    (sum, r) => sum + r.constraintViolations.length,
    0,
  );
  const totalToolCalls = executed.reduce((sum, r) => sum + r.toolCallCount, 0);
  const totalLatencyMs = executed.reduce((sum, r) => sum + r.latencyMs, 0);

  return {
    generatedAt: new Date().toISOString(),
    environment: {
      apiBaseUrl,
      mcpUrl,
      nlAgentAvailable: false,
      nlAgentStatus: "not_implemented",
    },
    summary: {
      totalScenarios: results.length,
      executedMcpScenarios: executed.length,
      nlAgentPendingScenarios: nlPending.length,
      passed,
      failed,
      mcpWorkflowSuccessRate:
        executed.length === 0 ? 0 : Number(((passed / executed.length) * 100).toFixed(2)),
      nlAgentSuccessRate: null,
      nlAgentStatusNote:
        "unavailable — no natural-language BiteBridge Genie agent is implemented yet",
      constraintViolationCount,
      averageMcpToolCallsPerExecutedScenario:
        executed.length === 0 ? 0 : Number((totalToolCalls / executed.length).toFixed(2)),
      averageLatencyMs:
        executed.length === 0 ? 0 : Number((totalLatencyMs / executed.length).toFixed(2)),
      totalLatencyMs,
      providerCostUsd: null,
      providerCostNote: "unavailable — no LLM provider calls executed",
    },
    scenarios: [...results],
  };
}
