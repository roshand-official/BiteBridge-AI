import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Dish, Restaurant } from "@bitebridge/shared";
import { createMcpHttpApp } from "./server.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "../../..");
const apiEntryPath = path.resolve(repoRoot, "apps/api/dist/index.js");

const restaurantsData = JSON.parse(
  readFileSync(path.resolve(repoRoot, "dataset/twiggy_genie_v1/restaurants.json"), "utf8"),
) as Restaurant[];
const dishesData = JSON.parse(
  readFileSync(path.resolve(repoRoot, "dataset/twiggy_genie_v1/dishes.json"), "utf8"),
) as Dish[];

const closedRestaurant = restaurantsData.find((r) => !r.is_open)!;
const safeVegJainDish = dishesData.find(
  (d) =>
    d.veg_type === "veg" &&
    d.jain_friendly &&
    d.allergens.length === 0 &&
    d.price <= 250 &&
    restaurantsData.find((r) => r.id === d.restaurant_id)?.is_open,
)!;
const closedDish = dishesData.find((d) => d.restaurant_id === closedRestaurant.id)!;
const nonVegDish = dishesData.find(
  (d) => d.veg_type === "nonveg" && restaurantsData.find((r) => r.id === d.restaurant_id)?.is_open,
)!;
const peanutDish = dishesData.find(
  (d) =>
    d.allergens.includes("peanut") &&
    restaurantsData.find((r) => r.id === d.restaurant_id)?.is_open,
)!;
const expensiveDish = dishesData.find(
  (d) =>
    d.veg_type === "veg" &&
    d.price >= 350 &&
    restaurantsData.find((r) => r.id === d.restaurant_id)?.is_open,
)!;

const API_PORT = 4199;
const apiBaseUrl = `http://127.0.0.1:${API_PORT}`;

let apiProcess: ChildProcess;
let mcpHttpServer: Server;
let mcpUrl: string;

async function waitForApiHealth(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Commerce API did not become healthy within ${timeoutMs}ms`);
}

async function registerUser(opts: {
  prefix: string;
  diet: "veg" | "jain" | "nonveg";
  allergens?: string[];
  budget?: number;
}): Promise<{ token: string; userId: string }> {
  const email = `${opts.prefix}.${randomUUID()}@bitebridge.test`.toLowerCase();
  const res = await fetch(`${apiBaseUrl}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: `MCP ${opts.prefix}`,
      email,
      password: "StrongPassword123!",
      city: "Bengaluru",
      address: "10 MG Road, Bengaluru",
      diet: opts.diet,
      allergens: opts.allergens ?? [],
      ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
    }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id };
}

async function createConnectedMcpClient(token: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
}> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  const client = new Client({
    name: "bitebridge-mcp-test-client",
    version: "0.1.0",
  });

  await client.connect(transport);
  return { client, transport };
}

function parseToolJson(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as Record<string, unknown>;
  }
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === "text")?.text ?? "{}";
  return JSON.parse(firstText) as Record<string, unknown>;
}

function normalizeLocalHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower === "127.0.0.1" || lower === "::1" || lower === "[::1]" ? "localhost" : lower;
}

function requireIsolatedTestDatabaseUrl(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run MCP integration tests when NODE_ENV=production.");
  }

  const rootEnvPath = path.resolve(repoRoot, ".env");
  if (existsSync(rootEnvPath)) {
    process.loadEnvFile(rootEnvPath);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run MCP integration tests when NODE_ENV=production.");
  }

  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required to run MCP integration tests. Refusing to fall back to DATABASE_URL.",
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
      throw new Error(`Refusing to run MCP integration tests against development database '${testDb}'.`);
    }
  }

  return testUrl;
}

before(async () => {
  const testDatabaseUrl = requireIsolatedTestDatabaseUrl();

  apiProcess = spawn(process.execPath, [apiEntryPath], {
    cwd: path.resolve(repoRoot, "apps/api"),
    env: {
      ...process.env,
      NODE_ENV: "test",
      API_PORT: String(API_PORT),
      DATABASE_URL: testDatabaseUrl,
    },
    stdio: "pipe",
  });

  await waitForApiHealth(apiBaseUrl);

  const mcpApp = createMcpHttpApp({
    NODE_ENV: "test",
    MCP_PORT: 0,
    API_BASE_URL: apiBaseUrl,
    CORS_ORIGIN: "*",
  });

  await new Promise<void>((resolve) => {
    mcpHttpServer = mcpApp.listen(0, () => {
      const addr = mcpHttpServer.address() as AddressInfo;
      mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;
      resolve();
    });
  });
});

after(async () => {
  try {
    if (mcpHttpServer) {
      await new Promise<void>((resolve, reject) => {
        mcpHttpServer.close((err) => (err ? reject(err) : resolve()));
        mcpHttpServer.closeAllConnections?.();
      });
    }
  } finally {
    if (apiProcess && !apiProcess.killed) {
      apiProcess.kill();
    }
  }
});

describe("BiteBridge Official MCP Server (Streamable HTTP)", () => {
  it("rejects missing and invalid Bearer tokens with 401", async () => {
    const missingRes = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(missingRes.status, 401);

    const invalidRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid.jwt.token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(invalidRes.status, 401);
  });

  it("registers all eight required MCP tools with Zod input schemas", async () => {
    const user = await registerUser({ prefix: "listtools", diet: "veg" });
    const { client, transport } = await createConnectedMcpClient(user.token);
    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);

      for (const tool of listed.tools) {
        assert.ok(tool.inputSchema);
        assert.equal(tool.inputSchema.type, "object");
      }
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("enforces diet, allergen, budget, closed restaurant, and invalid ID guardrails via real API", async () => {
    const vegUser = await registerUser({
      prefix: "mcpguards",
      diet: "veg",
      allergens: ["peanut"],
      budget: 250,
    });
    const { client, transport } = await createConnectedMcpClient(vegUser.token);
    try {
      // Search restaurants returns open Bengaluru restaurants
      const searchRes = await client.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", limit: 10 },
      });
      assert.equal(Boolean(searchRes.isError), false);
      const searchData = parseToolJson(searchRes) as {
        restaurants: Array<{ id: string; isOpen: boolean }>;
      };
      assert.ok(searchData.restaurants.length > 0);
      assert.ok(searchData.restaurants.every((r) => r.isOpen));

      // Closed restaurant menu -> error
      const closedMenuRes = await client.callTool({
        name: "get_menu",
        arguments: { restaurantId: closedRestaurant.id },
      });
      assert.equal(closedMenuRes.isError, true);
      const closedErr = parseToolJson(closedMenuRes) as { error: { code: string } };
      assert.equal(closedErr.error.code, "RESTAURANT_CLOSED");

      // Unknown dish -> error
      const unknownDishRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D_INVALID_999", quantity: 1 },
      });
      assert.equal(unknownDishRes.isError, true);

      // Closed restaurant dish -> error
      const closedDishRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: closedDish.id, quantity: 1 },
      });
      assert.equal(closedDishRes.isError, true);

      // Non-veg dish rejected for veg user
      const nonvegRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: nonVegDish.id, quantity: 1 },
      });
      assert.equal(nonvegRes.isError, true);
      assert.equal(
        (parseToolJson(nonvegRes) as { error: { code: string } }).error.code,
        "DIETARY_RESTRICTION",
      );

      // Peanut allergen dish rejected
      const peanutRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: peanutDish.id, quantity: 1 },
      });
      assert.equal(peanutRes.isError, true);
      assert.equal(
        (parseToolJson(peanutRes) as { error: { code: string } }).error.code,
        "ALLERGEN_RESTRICTION",
      );

      // Over-budget dish rejected
      const budgetRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: expensiveDish.id, quantity: 1 },
      });
      assert.equal(budgetRes.isError, true);
      assert.equal(
        (parseToolJson(budgetRes) as { error: { code: string } }).error.code,
        "BUDGET_EXCEEDED",
      );
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("supports end-to-end MCP flow: menu, cart, preview, confirmation, placement, tracking, cancellation & user isolation", async () => {
    const userA = await registerUser({ prefix: "mcpa", diet: "veg", budget: 1000 });
    const userB = await registerUser({ prefix: "mcpb", diet: "veg", budget: 1000 });

    const connA = await createConnectedMcpClient(userA.token);
    const connB = await createConnectedMcpClient(userB.token);

    try {
      // Get menu for safeVegJainDish's restaurant
      const menuRes = await connA.client.callTool({
        name: "get_menu",
        arguments: { restaurantId: safeVegJainDish.restaurant_id },
      });
      assert.equal(Boolean(menuRes.isError), false);

      // Add safe veg Jain dish to cart
      const addRes = await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dishId: safeVegJainDish.id, quantity: 2 },
      });
      assert.equal(Boolean(addRes.isError), false);

      // View cart for User A vs User B (user isolation)
      const cartA = parseToolJson(
        await connA.client.callTool({ name: "view_cart", arguments: {} }),
      ) as { totalItems: number; subtotal: number };
      assert.equal(cartA.totalItems, 2);
      assert.equal(cartA.subtotal, safeVegJainDish.price * 2);

      const cartB = parseToolJson(
        await connB.client.callTool({ name: "view_cart", arguments: {} }),
      ) as { totalItems: number; items: unknown[] };
      assert.equal(cartB.totalItems, 0);
      assert.equal(cartB.items.length, 0);

      // Preview order -> obtain confirmationId
      const previewRes = await connA.client.callTool({
        name: "preview_order",
        arguments: {},
      });
      assert.equal(Boolean(previewRes.isError), false);
      const preview = parseToolJson(previewRes) as {
        confirmationId: string;
        subtotal: number;
      };
      assert.ok(preview.confirmationId.startsWith("bb_conf_"));

      // Invalid confirmationId rejected
      const badPlace = await connA.client.callTool({
        name: "place_order",
        arguments: { confirmationId: "bb_conf_invalid" },
      });
      assert.equal(badPlace.isError, true);

      // User B cannot place order using User A's confirmationId
      const crossUserPlace = await connB.client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId },
      });
      assert.equal(crossUserPlace.isError, true);

      // Mutate cart -> old confirmation becomes stale
      await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dishId: safeVegJainDish.id, quantity: 1 },
      });
      const stalePlace = await connA.client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId },
      });
      assert.equal(stalePlace.isError, true);
      assert.equal(
        (parseToolJson(stalePlace) as { error: { code: string } }).error.code,
        "STALE_CONFIRMATION",
      );

      // Fresh preview -> place order -> succeeds
      const freshPreview = parseToolJson(
        await connA.client.callTool({ name: "preview_order", arguments: {} }),
      ) as { confirmationId: string };

      const placedRes = await connA.client.callTool({
        name: "place_order",
        arguments: { confirmationId: freshPreview.confirmationId },
      });
      assert.equal(Boolean(placedRes.isError), false);
      const order = parseToolJson(placedRes) as { id: string; status: string };
      assert.ok(order.id);
      assert.equal(order.status, "PLACED");

      // Reusing confirmationId fails
      const reuseRes = await connA.client.callTool({
        name: "place_order",
        arguments: { confirmationId: freshPreview.confirmationId },
      });
      assert.equal(reuseRes.isError, true);

      // Track order as User A succeeds, User B fails
      const trackA = await connA.client.callTool({
        name: "track_order",
        arguments: { orderId: order.id },
      });
      assert.equal(Boolean(trackA.isError), false);
      assert.equal((parseToolJson(trackA) as { status: string }).status, "PLACED");

      const trackB = await connB.client.callTool({
        name: "track_order",
        arguments: { orderId: order.id },
      });
      assert.equal(trackB.isError, true);

      // Cancel order as User B fails, User A succeeds
      const cancelB = await connB.client.callTool({
        name: "cancel_order",
        arguments: { orderId: order.id },
      });
      assert.equal(cancelB.isError, true);

      const cancelA = await connA.client.callTool({
        name: "cancel_order",
        arguments: { orderId: order.id },
      });
      assert.equal(Boolean(cancelA.isError), false);
      assert.equal((parseToolJson(cancelA) as { status: string }).status, "cancelled");
    } finally {
      await connA.transport.close();
      await connA.client.close();
      await connB.transport.close();
      await connB.client.close();
    }
  });

  it("authenticates against /mcp using a token issued by POST /api/eval/token and exposes consistent ETA on preview & track", async () => {
    const evalRes = await fetch(`${apiBaseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "eggetarian",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 1000,
        lat: 12.9784,
        lng: 77.6408,
      }),
    });
    assert.equal(evalRes.status, 201);
    const { token } = (await evalRes.json()) as { token: string };

    const { client, transport } = await createConnectedMcpClient(token);
    try {
      const cartRes = await client.callTool({ name: "view_cart", arguments: {} });
      assert.equal(Boolean(cartRes.isError), false);
      const cart = parseToolJson(cartRes) as { id: string | null; items: unknown[] };
      assert.ok(cart.id);
      assert.deepEqual(cart.items, []);

      // Eggetarian user cannot add nonveg dish
      const nonvegRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: nonVegDish.id, quantity: 1 },
      });
      assert.equal(nonvegRes.isError, true);
      assert.equal(
        (parseToolJson(nonvegRes) as { error: { code: string } }).error.code,
        "DIETARY_RESTRICTION",
      );

      // Add safe dish, preview_order, place_order, track_order -> ETA matches across preview and track
      assert.equal(
        Boolean(
          (
            await client.callTool({
              name: "add_to_cart",
              arguments: { dishId: safeVegJainDish.id, quantity: 1 },
            })
          ).isError,
        ),
        false,
      );

      const preview = parseToolJson(
        await client.callTool({ name: "preview_order", arguments: {} }),
      ) as {
        confirmationId: string;
        estimatedPrepMinutes: number;
        estimatedTravelMinutes: number;
        estimatedTotalMinutes: number;
        etaBasis: string;
      };
      assert.equal(preview.etaBasis, "haversine_estimate");
      assert.equal(
        preview.estimatedTotalMinutes,
        preview.estimatedPrepMinutes + preview.estimatedTravelMinutes,
      );

      const placed = parseToolJson(
        await client.callTool({
          name: "place_order",
          arguments: { confirmationId: preview.confirmationId },
        }),
      ) as { id: string; estimatedTotalMinutes: number; etaBasis: string };
      assert.equal(placed.estimatedTotalMinutes, preview.estimatedTotalMinutes);
      assert.equal(placed.etaBasis, "haversine_estimate");

      const tracked = parseToolJson(
        await client.callTool({
          name: "track_order",
          arguments: { orderId: placed.id },
        }),
      ) as { estimatedTotalMinutes: number; etaBasis: string };
      assert.equal(tracked.estimatedTotalMinutes, preview.estimatedTotalMinutes);
      assert.equal(tracked.etaBasis, "haversine_estimate");
    } finally {
      await transport.close();
      await client.close();
    }
  });
});
