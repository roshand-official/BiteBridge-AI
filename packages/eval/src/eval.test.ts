import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { formatJsonReport, formatMarkdownReport } from "./reporter.js";
import { buildEvalReport, runEvaluationSuite } from "./runner.js";
import { EVAL_SCENARIOS } from "./scenarios.js";
import type { EvalScenario, ScenarioResult } from "./types.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "../../..");
const apiEntryPath = path.resolve(repoRoot, "apps/api/dist/index.js");
const mcpEntryPath = path.resolve(repoRoot, "apps/mcp-server/dist/index.js");

const API_PORT = 4299;
const MCP_PORT = 4399;
const apiBaseUrl = `http://127.0.0.1:${API_PORT}`;
const mcpUrl = `http://127.0.0.1:${MCP_PORT}/mcp`;
const mcpHealthUrl = `http://127.0.0.1:${MCP_PORT}/health`;

async function waitForHealth(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Service at ${url} did not become healthy within ${timeoutMs}ms`);
}

describe("BiteBridge Evaluation Framework (Unit)", () => {
  it("defines at least 25 unique scenarios across MCP workflow and NL-agent-pending categories", () => {
    assert.ok(EVAL_SCENARIOS.length >= 25);
    const ids = new Set(EVAL_SCENARIOS.map((s) => s.id));
    assert.equal(ids.size, EVAL_SCENARIOS.length);

    const mcpCount = EVAL_SCENARIOS.filter((s) => s.category === "mcp_workflow").length;
    const nlCount = EVAL_SCENARIOS.filter((s) => s.category === "nl_agent_required").length;
    assert.ok(mcpCount >= 20);
    assert.ok(nlCount >= 3);
  });

  it("computes accurate summary metrics, marks unavailable NL/cost metrics, and produces secret-free reports", () => {
    const sampleResults: ScenarioResult[] = [
      {
        id: "S1",
        title: "Pass case",
        category: "mcp_workflow",
        datasetIntentId: 1,
        intent: "order veg",
        expectedOutcome: "ok",
        constraints: ["diet_veg"],
        status: "passed",
        actualResult: "ok",
        constraintViolations: [],
        toolCallCount: 4,
        latencyMs: 120,
      },
      {
        id: "S2",
        title: "Fail case",
        category: "mcp_workflow",
        datasetIntentId: null,
        intent: "bad",
        expectedOutcome: "reject",
        constraints: ["no_peanut"],
        status: "failed",
        actualResult: "failed check",
        constraintViolations: ["peanut_leaked"],
        toolCallCount: 2,
        latencyMs: 80,
      },
      {
        id: "S3",
        title: "NL case",
        category: "nl_agent_required",
        datasetIntentId: 4,
        intent: "something nice",
        expectedOutcome: "clarify",
        constraints: ["asks_clarifying_question"],
        status: "skipped_no_agent",
        actualResult: "Skipped: no NL agent",
        constraintViolations: [],
        toolCallCount: 0,
        latencyMs: 0,
      },
    ];

    const report = buildEvalReport({
      apiBaseUrl: "http://127.0.0.1:4000",
      mcpUrl: "http://127.0.0.1:4100/mcp",
      results: sampleResults,
    });

    assert.equal(report.summary.totalScenarios, 3);
    assert.equal(report.summary.executedMcpScenarios, 2);
    assert.equal(report.summary.nlAgentPendingScenarios, 1);
    assert.equal(report.summary.passed, 1);
    assert.equal(report.summary.failed, 1);
    assert.equal(report.summary.mcpWorkflowSuccessRate, 50);
    assert.equal(report.summary.nlAgentSuccessRate, null);
    assert.equal(report.summary.providerCostUsd, null);
    assert.equal(report.summary.constraintViolationCount, 1);
    assert.equal(report.summary.averageMcpToolCallsPerExecutedScenario, 3);
    assert.equal(report.summary.averageLatencyMs, 100);
    assert.equal(report.summary.totalLatencyMs, 200);

    const jsonText = formatJsonReport(report);
    const mdText = formatMarkdownReport(report);
    assert.ok(jsonText.includes("unavailable"));
    assert.ok(mdText.includes("# BiteBridge AI — Evaluation Report"));
    assert.equal(jsonText.includes("Bearer "), false);
    assert.equal(mdText.includes("Bearer "), false);
  });

  it("handles scenario errors gracefully and continues producing a complete report", async () => {
    const scenarios: EvalScenario[] = [
      {
        id: "FAIL-1",
        title: "Failing scenario without reachable server",
        category: "mcp_workflow",
        intent: "will fail to connect",
        profile: { diet: "veg", allergens: [], city: "Bengaluru" },
        expectedOutcome: "handled",
        constraints: ["resilience"],
        async run() {
          throw new Error("boom");
        },
      },
      {
        id: "NL-1",
        title: "NL scenario",
        category: "nl_agent_required",
        intent: "something nice",
        profile: { diet: "veg", allergens: [], city: "Delhi" },
        expectedOutcome: "skipped",
        constraints: ["asks_clarifying_question"],
      },
    ];

    const report = await runEvaluationSuite({
      apiBaseUrl: "http://127.0.0.1:1",
      mcpUrl: "http://127.0.0.1:2/mcp",
      scenarios,
    });

    assert.equal(report.summary.totalScenarios, 2);
    assert.equal(report.summary.failed, 1);
    assert.equal(report.summary.nlAgentPendingScenarios, 1);
    assert.equal(report.scenarios[0]!.status, "failed");
    assert.equal(report.scenarios[1]!.status, "skipped_no_agent");
  });
});

function normalizeLocalHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower === "127.0.0.1" || lower === "::1" || lower === "[::1]" ? "localhost" : lower;
}

function requireIsolatedTestDatabaseUrl(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run Evaluation integration tests when NODE_ENV=production.");
  }

  const rootEnvPath = path.resolve(repoRoot, ".env");
  if (existsSync(rootEnvPath)) {
    process.loadEnvFile(rootEnvPath);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run Evaluation integration tests when NODE_ENV=production.");
  }

  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required to run Evaluation integration tests. Refusing to fall back to DATABASE_URL.",
    );
  }

  const parsedTest = new URL(testUrl);
  const testDb = parsedTest.pathname.replace(/^\/+/, "");
  if (!testDb || testDb.includes("/") || !/^[a-zA-Z0-9_-]+_test$/.test(testDb)) {
    throw new Error(`TEST_DATABASE_URL must target a valid single '*_test' database (received '${testDb}').`);
  }

  const devUrl = process.env.DATABASE_URL?.trim();
  if (devUrl) {
    const parsedDev = new URL(devUrl);
    const devDb = parsedDev.pathname.replace(/^\/+/, "");
    if (
      normalizeLocalHost(parsedDev.hostname) === normalizeLocalHost(parsedTest.hostname) &&
      (parsedDev.port || "5432") === (parsedTest.port || "5432") &&
      devDb === testDb
    ) {
      throw new Error(`Refusing to run Evaluation integration tests against development database '${testDb}'.`);
    }
  }

  return testUrl;
}

describe("BiteBridge Evaluation Suite (Real MCP + API Integration)", () => {
  let apiProc: ChildProcess;
  let mcpProc: ChildProcess;

  before(async () => {
    const testDatabaseUrl = requireIsolatedTestDatabaseUrl();

    apiProc = spawn(process.execPath, [apiEntryPath], {
      cwd: path.resolve(repoRoot, "apps/api"),
      env: {
        ...process.env,
        NODE_ENV: "test",
        API_PORT: String(API_PORT),
        DATABASE_URL: testDatabaseUrl,
      },
      stdio: "pipe",
    });
    await waitForHealth(`${apiBaseUrl}/health`);

    mcpProc = spawn(process.execPath, [mcpEntryPath], {
      cwd: path.resolve(repoRoot, "apps/mcp-server"),
      env: {
        ...process.env,
        NODE_ENV: "test",
        MCP_PORT: String(MCP_PORT),
        API_BASE_URL: apiBaseUrl,
      },
      stdio: "pipe",
    });
    await waitForHealth(mcpHealthUrl);
  });

  after(() => {
    if (mcpProc && !mcpProc.killed) mcpProc.kill();
    if (apiProc && !apiProc.killed) apiProc.kill();
  });

  it("executes all 24 MCP workflow scenarios against real servers and writes sample JSON & Markdown reports", async () => {
    const report = await runEvaluationSuite({
      apiBaseUrl,
      mcpUrl,
      scenarios: EVAL_SCENARIOS,
    });

    writeFileSync(
      path.resolve(repoRoot, "docs/EVAL_REPORT.json"),
      formatJsonReport(report),
      "utf8",
    );
    writeFileSync(
      path.resolve(repoRoot, "docs/EVAL_REPORT.md"),
      formatMarkdownReport(report),
      "utf8",
    );

    assert.equal(report.summary.totalScenarios, 28);
    assert.equal(report.summary.executedMcpScenarios, 24);
    assert.equal(report.summary.nlAgentExecutedScenarios, 4);
    assert.equal(report.summary.nlAgentPendingScenarios, 0);
    assert.equal(report.summary.failed, 0, JSON.stringify(report.scenarios.filter((s) => s.status === "failed"), null, 2));
    assert.equal(report.summary.passed, 28);
    assert.equal(report.summary.mcpWorkflowSuccessRate, 100);
    assert.equal(report.summary.nlAgentSuccessRate, 100);
    assert.equal(report.summary.constraintViolationCount, 0);
    assert.equal(report.summary.providerCostUsd, null);
    assert.ok(report.summary.averageMcpToolCallsPerExecutedScenario > 0);
  });
});
