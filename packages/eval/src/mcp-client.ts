import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { EvalMcpSession, EvalUserProfileInput, McpToolCallResult } from "./types.js";

export async function provisionEvaluatorToken(
  apiBaseUrl: string,
  profile: EvalUserProfileInput,
): Promise<string> {
  const evalSecret = process.env.EVAL_API_SECRET?.trim();
  const res = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/eval/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(evalSecret ? { "x-eval-secret": evalSecret } : {}),
    },
    body: JSON.stringify(profile),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to provision eval token (${res.status}): ${text}`);
  }

  const body = (await res.json()) as { token?: string };
  if (!body.token) {
    throw new Error("POST /api/eval/token response missing token");
  }
  return body.token;
}

export async function connectEvalMcpSession(
  mcpUrl: string,
  token: string,
): Promise<EvalMcpSession> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  const client = new Client({
    name: "bitebridge-eval-runner",
    version: "0.1.0",
  });

  await client.connect(transport);

  let toolCallCount = 0;

  return {
    token,
    async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolCallResult> {
      toolCallCount += 1;
      const result = await client.callTool({ name, arguments: args });
      let data: Record<string, unknown> = {};
      if (result.structuredContent && typeof result.structuredContent === "object") {
        data = result.structuredContent as Record<string, unknown>;
      } else {
        const content = result.content as Array<{ type: string; text?: string }>;
        const text = content.find((c) => c.type === "text")?.text;
        if (text) {
          try {
            data = JSON.parse(text) as Record<string, unknown>;
          } catch {
            data = { rawText: text };
          }
        }
      }
      return {
        isError: Boolean(result.isError),
        data,
      };
    },
    async listTools(): Promise<string[]> {
      const listed = await client.listTools();
      return listed.tools.map((t) => t.name);
    },
    getToolCallCount(): number {
      return toolCallCount;
    },
    async close(): Promise<void> {
      await transport.close();
      await client.close();
    },
  };
}
