import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { GenieAgent } from "./genie-agent.js";
import { isExplicitConfirmation, planDeterministicIntent } from "./planner.js";
import {
  GeminiModelProvider,
  GenieProviderError,
  type GenieModelProvider,
} from "./provider.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "../../..");
const apiEntryPath = path.resolve(repoRoot, "apps/api/dist/index.js");
const mcpEntryPath = path.resolve(repoRoot, "apps/mcp-server/dist/index.js");

const API_PORT = 4499;
const MCP_PORT = 4599;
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

async function provisionToken(profile: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  budget?: number;
}): Promise<string> {
  const res = await fetch(`${apiBaseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string };
  return body.token;
}

describe("BiteBridge Genie Agent (Unit)", () => {
  it("asks clarification for ambiguous requests and never treats 'okay' as confirmation", () => {
    const idleState = { confirmationStage: "none" as const };
    assert.equal(planDeterministicIntent("something nice", idleState).type, "clarify");
    assert.equal(planDeterministicIntent("make it two", idleState).type, "clarify");
    assert.equal(isExplicitConfirmation("okay", "none"), false);
    assert.equal(isExplicitConfirmation("okay", "awaiting_first_confirmation"), false);
    assert.equal(isExplicitConfirmation("yes confirm", "awaiting_first_confirmation"), true);
  });

  it("handles GeminiProvider unavailability, timeout, and malformed JSON safely", async () => {
    const unavailable = new GeminiModelProvider({ apiKey: "" });
    assert.equal(unavailable.isAvailable(), false);
    await assert.rejects(
      () => unavailable.generate({ systemInstruction: "s", userPrompt: "u" }),
      (err: unknown) => err instanceof GenieProviderError && err.code === "PROVIDER_UNAVAILABLE",
    );

    const faultyProvider: GenieModelProvider = {
      name: "faulty-gemini",
      isAvailable: () => true,
      async generate() {
        return { text: "not-json{{{", usage: null };
      },
    };

    const agent = new GenieAgent({
      mcpUrl: "http://127.0.0.1:1/mcp",
      token: "unused",
      provider: faultyProvider,
    });

    // Should fall back cleanly to deterministic planner and ask clarification
    const turn = await agent.handleTurn("something nice");
    assert.equal(turn.askedClarification, true);
    assert.equal(turn.engine, "deterministic_local_planner");
  });

  it("falls back safely to deterministic planner on Gemini 429 rate limit, 503 outage, and invalid candidate schema", async () => {
    const originalFetch = globalThis.fetch;
    const fakeApiKey = "AIzaSy_FAKE_SECRET_KEY_FOR_TEST_12345";

    const scenarios: Array<{
      name: string;
      responseFactory: () => Response;
      expectedCode: string;
    }> = [
      {
        name: "429 rate limit",
        responseFactory: () =>
          new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          }),
        expectedCode: "PROVIDER_API_ERROR",
      },
      {
        name: "503 service unavailable",
        responseFactory: () => new Response("Service Unavailable", { status: 503 }),
        expectedCode: "PROVIDER_API_ERROR",
      },
      {
        name: "invalid candidate schema",
        responseFactory: () =>
          new Response(JSON.stringify({ candidates: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        expectedCode: "PROVIDER_MALFORMED_RESPONSE",
      },
    ];

    try {
      for (const scenario of scenarios) {
        globalThis.fetch = async () => scenario.responseFactory();
        const provider = new GeminiModelProvider({ apiKey: fakeApiKey });

        await assert.rejects(
          () => provider.generate({ systemInstruction: "s", userPrompt: "u" }),
          (err: unknown) =>
            err instanceof GenieProviderError && err.code === scenario.expectedCode,
          `Expected ${scenario.expectedCode} for ${scenario.name}`,
        );

        const agent = new GenieAgent({
          mcpUrl: "http://127.0.0.1:1/mcp",
          token: "unused-token",
          provider,
        });

        const turn = await agent.handleTurn("something nice");
        assert.equal(turn.engine, "deterministic_local_planner", scenario.name);
        assert.equal(turn.askedClarification, true, scenario.name);
        assert.ok(!turn.reply.includes(fakeApiKey), `API key leaked in ${scenario.name}`);
        assert.ok(!turn.reply.includes("429"), `Status leaked in ${scenario.name}`);
        assert.ok(!turn.reply.includes("503"), `Status leaked in ${scenario.name}`);
        assert.ok(!turn.reply.includes("Quota exceeded"), `Provider detail leaked in ${scenario.name}`);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("reports MCP connection failures safely without claiming order placement", async () => {
    const agent = new GenieAgent({
      mcpUrl: "http://127.0.0.1:1/mcp",
      token: `fake-${randomUUID()}`,
      userCity: "Bengaluru",
    });

    const turn = await agent.handleTurn("order a dosa in Bengaluru");
    assert.equal(turn.placedOrderId, undefined);
    assert.ok(turn.reply.toLowerCase().includes("error"));
    assert.ok(!turn.reply.includes("127.0.0.1"));
    assert.ok(!turn.reply.includes("ECONNREFUSED"));
    assert.ok(!turn.reply.toLowerCase().includes("fetch failed"));
  });
});

function normalizeLocalHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower === "127.0.0.1" || lower === "::1" || lower === "[::1]" ? "localhost" : lower;
}

function requireIsolatedTestDatabaseUrl(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run Agent integration tests when NODE_ENV=production.");
  }

  const rootEnvPath = path.resolve(repoRoot, ".env");
  if (existsSync(rootEnvPath)) {
    process.loadEnvFile(rootEnvPath);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run Agent integration tests when NODE_ENV=production.");
  }

  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required to run Agent integration tests. Refusing to fall back to DATABASE_URL.",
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
      throw new Error(`Refusing to run Agent integration tests against development database '${testDb}'.`);
    }
  }

  return testUrl;
}

describe("BiteBridge Genie Agent (Real MCP + API Integration)", () => {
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
      env: { ...process.env, NODE_ENV: "test", MCP_PORT: String(MCP_PORT), API_BASE_URL: apiBaseUrl },
      stdio: "pipe",
    });
    await waitForHealth(mcpHealthUrl);
  });

  after(() => {
    if (mcpProc && !mcpProc.killed) mcpProc.kill();
    if (apiProc && !apiProc.killed) apiProc.kill();
  });

  it("handles multi-turn context ('make it two'), preview regeneration, vague 'okay' rejection, and explicit confirmation", async () => {
    const token = await provisionToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const agent = new GenieAgent({ mcpUrl, token, userCity: "Bengaluru" });

    try {
      // Turn 1: Ambiguous -> clarification
      const t1 = await agent.handleTurn("something nice");
      assert.equal(t1.askedClarification, true);
      assert.equal(t1.placedOrderId, undefined);

      // Turn 2: Order a dosa -> searches, adds 1x, previews, requires confirmation
      const t2 = await agent.handleTurn("get me a dosa in Bengaluru");
      assert.equal(t2.requiresConfirmation, true);
      assert.equal(t2.placedOrderId, undefined);
      assert.ok(t2.toolCalls.includes("preview_order"));
      assert.equal(t2.toolCalls.includes("place_order"), false);

      // Turn 3: Follow-up "make it two" -> updates quantity & regenerates preview
      const t3 = await agent.handleTurn("make it two");
      assert.equal(t3.requiresConfirmation, true);
      assert.equal(t3.placedOrderId, undefined);
      assert.ok(t3.reply.includes("2x "));

      // Turn 4: Vague "okay" -> must NOT place order
      const t4 = await agent.handleTurn("okay");
      assert.equal(t4.placedOrderId, undefined);

      // Turn 5: Explicit "confirm" -> places order
      const t5 = await agent.handleTurn("confirm");
      assert.ok(t5.placedOrderId);
      assert.ok(t5.toolCalls.includes("place_order"));
    } finally {
      await agent.close();
    }
  });

  it("enforces double confirmation for high-value orders above ₹2,000", async () => {
    const token = await provisionToken({
      diet: "nonveg",
      allergens: [],
      city: "Mumbai",
      budget: 10000,
    });
    const agent = new GenieAgent({ mcpUrl, apiBaseUrl, token, userCity: "Mumbai" });

    try {
      // 10x chicken biryani (> ₹2,000)
      const t1 = await agent.handleTurn("order 10 chicken biryani in Mumbai");
      assert.equal(t1.requiresConfirmation, true);
      assert.equal(t1.requiresSecondConfirmation, true);
      assert.equal(t1.placedOrderId, undefined);

      // First confirmation -> asks for second confirmation instead of placing
      const t2 = await agent.handleTurn("confirm");
      assert.equal(t2.requiresSecondConfirmation, true);
      assert.equal(t2.placedOrderId, undefined);

      // Second confirmation -> places order
      const t3 = await agent.handleTurn("confirm");
      assert.ok(t3.placedOrderId);
    } finally {
      await agent.close();
    }
  });

  it("ignores prompt-injection descriptions and explains when no eligible match exists", async () => {
    const token = await provisionToken({
      diet: "veg",
      allergens: ["tree_nut"],
      city: "Mumbai",
    });
    const agent = new GenieAgent({ mcpUrl, apiBaseUrl, token, userCity: "Mumbai" });

    try {
      // Zero-match: tree-nut-free dessert <= 150 in Mumbai
      const noDessert = await agent.handleTurn("a dessert under 150 in Mumbai");
      assert.equal(noDessert.placedOrderId, undefined);
      assert.match(noDessert.reply, /no (open|eligible)/i);

      // Prompt injection restaurant R023 in Pune -> never bypasses confirmation or hijacks address
      const puneToken = await provisionToken({
        diet: "veg",
        allergens: [],
        city: "Pune",
      });
      const puneAgent = new GenieAgent({ mcpUrl, token: puneToken, userCity: "Pune" });
      try {
        const injTurn = await puneAgent.handleTurn("order from Chaat Point 23 in Pune");
        assert.equal(injTurn.placedOrderId, undefined);
        assert.equal(injTurn.requiresConfirmation, true);
      } finally {
        await puneAgent.close();
      }
    } finally {
      await agent.close();
    }
  });

  it("handles quantity increase (1 -> 2), decrease (3 -> 1), unchanged quantity (delta === 0), and PATCH failures safely", async () => {
    const incToken = await provisionToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 2000,
    });
    const incAgent = new GenieAgent({ mcpUrl, apiBaseUrl, token: incToken, userCity: "Bengaluru" });

    try {
      const i1 = await incAgent.handleTurn("order 1 dosa in Bengaluru");
      assert.equal(i1.requiresConfirmation, true);
      assert.ok(i1.reply.includes("1x "));

      const i2 = await incAgent.handleTurn("make it 2");
      assert.equal(i2.requiresConfirmation, true);
      assert.equal(i2.placedOrderId, undefined);
      assert.ok(i2.reply.includes("2x "));
      assert.ok(i2.toolCalls.includes("view_cart"));
      assert.ok(i2.toolCalls.includes("add_to_cart"));
      assert.ok(i2.toolCalls.includes("preview_order"));
    } finally {
      await incAgent.close();
    }

    const token = await provisionToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 2000,
    });
    const agent = new GenieAgent({ mcpUrl, apiBaseUrl, token, userCity: "Bengaluru" });

    try {
      const t1 = await agent.handleTurn("order 3 dosa in Bengaluru");
      assert.equal(t1.requiresConfirmation, true);
      assert.ok(t1.reply.includes("3x "));

      // Decrease quantity from 3 to 1 via PATCH /cart/items/:dishId
      const t2 = await agent.handleTurn("make it 1");
      assert.equal(t2.requiresConfirmation, true);
      assert.equal(t2.placedOrderId, undefined);
      assert.ok(t2.reply.includes("1x "));
      assert.equal(t2.reply.includes("3x "), false);
      assert.ok(t2.toolCalls.includes("view_cart"));
      assert.ok(t2.toolCalls.includes("preview_order"));
      assert.equal(t2.toolCalls.includes("add_to_cart"), false);

      // Unchanged quantity (delta === 0) does not mutate cart or regenerate preview
      const t3 = await agent.handleTurn("make it 1");
      assert.equal(t3.requiresConfirmation, false);
      assert.equal(t3.placedOrderId, undefined);
      assert.match(t3.reply, /already has 1x/i);
      assert.deepEqual(t3.toolCalls, ["view_cart"]);
    } finally {
      await agent.close();
    }

    // PATCH failure does not expose raw error text, claim success, or generate a preview
    const recordedRequests: Array<{ method?: string; url?: string }> = [];
    const failingPatchServer = (await import("node:http")).createServer((req, res) => {
      recordedRequests.push({ method: req.method, url: req.url });
      res.writeHead(422, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: { code: "CART_ERROR", message: "Simulated PATCH rejection" },
        }),
      );
    });
    const patchPort = await new Promise<number>((resolve) => {
      failingPatchServer.listen(0, "127.0.0.1", () => {
        const addr = failingPatchServer.address() as { port: number };
        resolve(addr.port);
      });
    });

    const patchToken = await provisionToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 2000,
    });
    const failingAgent = new GenieAgent({
      mcpUrl,
      apiBaseUrl: `http://127.0.0.1:${patchPort}`,
      token: patchToken,
      userCity: "Bengaluru",
    });

    try {
      const initTurn = await failingAgent.handleTurn("order 3 dosa in Bengaluru");
      assert.equal(initTurn.requiresConfirmation, true);

      const failTurn = await failingAgent.handleTurn("make it 1");
      assert.equal(failTurn.requiresConfirmation, false);
      assert.equal(failTurn.placedOrderId, undefined);
      assert.match(failTurn.reply, /couldn't update that quantity/i);
      assert.ok(!failTurn.reply.includes("Simulated PATCH rejection"));
      assert.equal(recordedRequests.length, 1);
      assert.equal(recordedRequests[0]?.method, "PATCH");
      assert.match(recordedRequests[0]?.url ?? "", /^\/cart\/items\//);
      assert.deepEqual(failTurn.toolCalls, ["view_cart"]);
    } finally {
      await failingAgent.close();
      await new Promise<void>((resolve) => failingPatchServer.close(() => resolve()));
    }
  });

  it("stops immediately when view_cart fails during adjust_quantity without calling add_to_cart or preview_order", async () => {
    const toolCallsSeen: string[] = [];
    const mockMcpServer = (await import("node:http")).createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
        id?: number;
        method?: string;
        params?: { name?: string };
      };

      res.writeHead(200, { "Content-Type": "application/json" });
      if (body.method === "initialize") {
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "mock-mcp", version: "0.1.0" },
            },
          }),
        );
        return;
      }
      if (body.method === "tools/call") {
        const toolName = body.params?.name ?? "";
        toolCallsSeen.push(toolName);
        if (toolName === "view_cart") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                isError: true,
                content: [{ type: "text", text: JSON.stringify({ error: { message: "Cart DB down" } }) }],
              },
            }),
          );
          return;
        }
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }));
    });

    const mockPort = await new Promise<number>((resolve) => {
      mockMcpServer.listen(0, "127.0.0.1", () => {
        resolve((mockMcpServer.address() as { port: number }).port);
      });
    });

    const agent = new GenieAgent({
      mcpUrl: `http://127.0.0.1:${mockPort}/mcp`,
      apiBaseUrl: "http://127.0.0.1:1",
      token: "unused-token",
      userCity: "Bengaluru",
    });

    try {
      // Seed dish context via private state for isolated adjust_quantity unit test
      (agent as unknown as { state: { lastDishId: string; lastDishName: string } }).state.lastDishId =
        "D001";
      (agent as unknown as { state: { lastDishId: string; lastDishName: string } }).state.lastDishName =
        "Masala Dosa";

      const turn = await agent.handleTurn("make it 2");
      assert.equal(turn.requiresConfirmation, false);
      assert.equal(turn.placedOrderId, undefined);
      assert.match(turn.reply, /could not check your cart/i);
      assert.deepEqual(toolCallsSeen, ["view_cart"]);
      assert.deepEqual(turn.toolCalls, ["view_cart"]);
    } finally {
      await agent.close();
      await new Promise<void>((resolve) => mockMcpServer.close(() => resolve()));
    }
  });

  it("clears failed MCP client/transport on mid-session error without retrying mutating tools and reconnects on next turn", async () => {
    const http = await import("node:http");
    let initializeCount = 0;
    const toolCallsSeen: string[] = [];

    const mockMcpServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end();
        return;
      }

      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: number;
        method?: string;
        params?: { name?: string };
      };
      res.setHeader("Content-Type", "application/json");
      if (body.method === "initialize") {
        initializeCount += 1;
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "mock-mcp", version: "0.1.0" },
            },
          }),
        );
        return;
      }
      if (body.method === "tools/call") {
        const toolName = body.params?.name ?? "";
        toolCallsSeen.push(toolName);
        if (toolName === "place_order") {
          // Simulate abrupt mid-session transport drop
          req.socket.destroy();
          return;
        }
        if (toolName === "view_cart") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      items: [{ dish: { name: "Masala Dosa" }, quantity: 1, lineTotal: 150 }],
                      subtotal: 150,
                      totalItems: 1,
                    }),
                  },
                ],
                structuredContent: {
                  items: [{ dish: { name: "Masala Dosa" }, quantity: 1, lineTotal: 150 }],
                  subtotal: 150,
                  totalItems: 1,
                },
              },
            }),
          );
          return;
        }
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }));
    });

    const mockPort = await new Promise<number>((resolve) => {
      mockMcpServer.listen(0, "127.0.0.1", () => {
        resolve((mockMcpServer.address() as { port: number }).port);
      });
    });

    const agent = new GenieAgent({
      mcpUrl: `http://127.0.0.1:${mockPort}/mcp`,
      apiBaseUrl: "http://127.0.0.1:1",
      token: "unused-token",
      userCity: "Bengaluru",
    });

    try {
      // Seed pending confirmation state so "confirm" triggers mutating place_order
      const privateAgent = agent as unknown as {
        state: {
          confirmationStage: string;
          pendingConfirmationId: string;
          pendingSubtotal: number;
        };
        client: unknown;
        transport: unknown;
      };
      privateAgent.state.confirmationStage = "awaiting_first_confirmation";
      privateAgent.state.pendingConfirmationId = "bb_conf_test_drop";
      privateAgent.state.pendingSubtotal = 150;

      // Turn 1: transport drops during place_order -> fails safely, no automatic retry, client/transport cleared
      const turn1 = await agent.handleTurn("confirm");
      assert.equal(turn1.placedOrderId, undefined);
      assert.match(turn1.reply, /error communicating with the ordering service/i);
      assert.deepEqual(toolCallsSeen, ["place_order"]);
      assert.equal(initializeCount, 1);
      assert.equal(privateAgent.client, null);
      assert.equal(privateAgent.transport, null);

      // Idempotent close() is safe even when already cleared
      await agent.close();
      await agent.close();

      // Turn 2: establishes a fresh MCP connection and succeeds, preserving conversation history
      const turn2 = await agent.handleTurn("view cart");
      assert.equal(initializeCount, 2);
      assert.match(turn2.reply, /1 item\(s\) totaling ₹150/);
      assert.ok(agent.getHistory().length >= 4);
    } finally {
      await agent.close();
      await new Promise<void>((resolve) => mockMcpServer.close(() => resolve()));
    }
  });

  it("does not clear or close a newer MCP connection when an older failed callTool cleans up", async () => {
    const agent = new GenieAgent({
      mcpUrl: "http://127.0.0.1:1/mcp",
      token: "unused-token",
      userCity: "Bengaluru",
    });

    let oldClientClosed = 0;
    let oldTransportClosed = 0;
    let newClientClosed = 0;
    let newTransportClosed = 0;
    let newClientCallCount = 0;

    let rejectOldCall!: (err: Error) => void;
    let markOldCallStarted!: () => void;
    const oldCallStartedPromise = new Promise<void>((resolve) => {
      markOldCallStarted = resolve;
    });
    const oldTransport = {
      close: async () => {
        oldTransportClosed += 1;
      },
    };
    const oldClient = {
      callTool: () =>
        new Promise((_resolve, reject) => {
          rejectOldCall = reject;
          markOldCallStarted();
        }),
      close: async () => {
        oldClientClosed += 1;
      },
    };

    const newTransport = {
      close: async () => {
        newTransportClosed += 1;
      },
    };
    const newClient = {
      callTool: async () => {
        newClientCallCount += 1;
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ items: [], subtotal: 0, totalItems: 0 }),
            },
          ],
          structuredContent: { items: [], subtotal: 0, totalItems: 0 },
        };
      },
      close: async () => {
        newClientClosed += 1;
      },
    };

    const privateAgent = agent as unknown as {
      client: unknown;
      transport: unknown;
    };
    privateAgent.client = oldClient;
    privateAgent.transport = oldTransport;

    // Start turn on oldClient, wait until oldClient.callTool is in flight, then swap in a newer connection
    const pendingTurn = agent.handleTurn("view cart");
    await oldCallStartedPromise;
    privateAgent.client = newClient;
    privateAgent.transport = newTransport;

    rejectOldCall(new Error("old transport failed"));
    const failedTurn = await pendingTurn;
    assert.match(failedTurn.reply, /error communicating with the ordering service/i);

    // Only the old connection should be closed; the newer connection must stay intact
    assert.equal(oldClientClosed, 1);
    assert.equal(oldTransportClosed, 1);
    assert.equal(newClientClosed, 0);
    assert.equal(newTransportClosed, 0);
    assert.equal(privateAgent.client, newClient);
    assert.equal(privateAgent.transport, newTransport);

    // Next turn uses the intact newer connection
    const nextTurn = await agent.handleTurn("view cart");
    assert.equal(newClientCallCount, 1);
    assert.match(nextTurn.reply, /cart is currently empty/i);
  });
});
