import type { Allergen, City, Diet } from "@bitebridge/shared";

export type EvalScenarioCategory = "mcp_workflow" | "nl_agent_required";

export type EvalScenarioStatus = "passed" | "failed" | "skipped_no_agent";

export interface EvalUserProfileInput {
  diet: Diet;
  allergens: Allergen[];
  city: City;
  budget?: number;
}

export interface McpToolCallResult {
  isError: boolean;
  data: Record<string, unknown>;
}

export interface EvalMcpSession {
  token: string;
  callTool(name: string, args?: Record<string, unknown>): Promise<McpToolCallResult>;
  listTools(): Promise<string[]>;
  getToolCallCount(): number;
  close(): Promise<void>;
}

export interface ScenarioContext {
  apiBaseUrl: string;
  mcpUrl: string;
  session: EvalMcpSession;
  provisionUser(profile: EvalUserProfileInput): Promise<EvalMcpSession>;
}

export interface ScenarioAssertionResult {
  passed: boolean;
  actualResult: string;
  constraintViolations: string[];
}

export interface EvalScenario {
  id: string;
  title: string;
  category: EvalScenarioCategory;
  datasetIntentId?: number;
  intent: string;
  profile: EvalUserProfileInput;
  expectedOutcome: string;
  constraints: string[];
  run?: (ctx: ScenarioContext) => Promise<ScenarioAssertionResult>;
}

export interface ScenarioResult {
  id: string;
  title: string;
  category: EvalScenarioCategory;
  datasetIntentId: number | null;
  intent: string;
  expectedOutcome: string;
  constraints: string[];
  status: EvalScenarioStatus;
  actualResult: string;
  constraintViolations: string[];
  toolCallCount: number;
  latencyMs: number;
}

export interface EvalReportSummary {
  totalScenarios: number;
  executedMcpScenarios: number;
  nlAgentExecutedScenarios: number;
  nlAgentPendingScenarios: number;
  passed: number;
  failed: number;
  mcpWorkflowSuccessRate: number;
  nlAgentSuccessRate: number | null;
  nlAgentStatusNote: string;
  constraintViolationCount: number;
  averageMcpToolCallsPerExecutedScenario: number;
  averageLatencyMs: number;
  totalLatencyMs: number;
  providerCostUsd: number | null;
  providerCostNote: string;
}

export interface EvalReport {
  generatedAt: string;
  environment: {
    apiBaseUrl: string;
    mcpUrl: string;
    nlAgentAvailable: boolean;
    nlAgentStatus: string;
    llmProviderAvailable: boolean;
  };
  summary: EvalReportSummary;
  scenarios: ScenarioResult[];
}
