import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import express from "express";
import type { Dish, Restaurant } from "@bitebridge/shared";
import { MAX_CART_ITEM_QUANTITY } from "@bitebridge/shared";
import { createMcpHttpApp, mcpErrorHandler } from "./server.js";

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

  it("rejects invalid Zod tool arguments and missing fields without mutating state", async () => {
    const user = await registerUser({ prefix: "zodval", diet: "veg", budget: 2000 });
    const { client, transport } = await createConnectedMcpClient(user.token);

    try {
      const invalidCases: Array<{ name: string; arguments: Record<string, unknown> }> = [
        { name: "search_restaurants", arguments: { city: "Atlantis" } },
        { name: "search_restaurants", arguments: { minRating: 6 } },
        { name: "search_restaurants", arguments: { limit: 51 } },
        { name: "get_menu", arguments: {} },
        { name: "get_menu", arguments: { restaurantId: safeVegJainDish.restaurant_id, vegType: "vegan" } },
        { name: "add_to_cart", arguments: { dishId: safeVegJainDish.id, quantity: 0 } },
        {
          name: "add_to_cart",
          arguments: { dishId: safeVegJainDish.id, quantity: MAX_CART_ITEM_QUANTITY + 1 },
        },
        { name: "place_order", arguments: {} },
        { name: "track_order", arguments: { orderId: "not-a-uuid" } },
        { name: "cancel_order", arguments: { orderId: "not-a-uuid" } },
      ];

      for (const tc of invalidCases) {
        const res = await client.callTool({ name: tc.name, arguments: tc.arguments });
        assert.equal(res.isError, true, `Expected isError=true for ${tc.name}`);
        const content = res.content as Array<{ type: string; text?: string }>;
        const text = content.find((c) => c.type === "text")?.text ?? "";
        assert.ok(
          text.includes("-32602") &&
            text.includes(`Input validation error: Invalid arguments for tool ${tc.name}`),
          `Expected MCP -32602 validation error for ${tc.name}, got: ${text}`,
        );
      }

      // Verify no unintended cart mutation occurred
      const cartAfter = parseToolJson(
        await client.callTool({ name: "view_cart", arguments: {} }),
      ) as { items: unknown[]; totalItems: number };
      assert.equal(cartAfter.totalItems, 0);
      assert.deepEqual(cartAfter.items, []);
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("rejects calls to an unknown tool name", async () => {
    const user = await registerUser({ prefix: "unktool", diet: "veg" });
    const { client, transport } = await createConnectedMcpClient(user.token);

    try {
      const res = await client.callTool({ name: "nonexistent_tool", arguments: {} });
      assert.equal(res.isError, true);
      const content = res.content as Array<{ type: string; text?: string }>;
      const text = content.find((c) => c.type === "text")?.text ?? "";
      assert.ok(
        text.includes("-32602") && text.includes("Tool nonexistent_tool not found"),
        `Expected unknown tool error, got: ${text}`,
      );
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("enforces 401 unauthenticated and 405 authenticated responses on GET and DELETE /mcp", async () => {
    const user = await registerUser({ prefix: "stateless", diet: "veg" });

    for (const method of ["GET", "DELETE"] as const) {
      const unauthRes = await fetch(mcpUrl, { method });
      assert.equal(unauthRes.status, 401);

      const authRes = await fetch(mcpUrl, {
        method,
        headers: { Authorization: `Bearer ${user.token}` },
      });
      assert.equal(authRes.status, 405);
      const body = (await authRes.json()) as {
        jsonrpc: string;
        error: { code: number; message: string };
      };
      assert.equal(body.jsonrpc, "2.0");
      assert.equal(body.error.code, -32000);
    }
  });

  it("enforces high-value (> ₹2,000) second confirmation via MCP and allows placement after explicit second confirmation", async () => {
    const user = await registerUser({ prefix: "hvorder", diet: "veg", budget: 10000 });
    const { client, transport } = await createConnectedMcpClient(user.token);

    try {
      // Calculate quantity of expensiveDish (>= ₹350) needed to exceed ₹2,000
      const qty = Math.floor(2001 / expensiveDish.price) + 1;
      assert.ok(qty <= MAX_CART_ITEM_QUANTITY);

      const addRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: expensiveDish.id, quantity: qty },
      });
      assert.equal(Boolean(addRes.isError), false);

      const preview = parseToolJson(
        await client.callTool({ name: "preview_order", arguments: {} }),
      ) as {
        confirmationId: string;
        subtotal: number;
        requiresSecondConfirmation: boolean;
      };
      assert.ok(preview.subtotal > 2000);
      assert.equal(preview.requiresSecondConfirmation, true);

      // Placing without secondConfirmationId must fail with HIGH_VALUE_CONFIRMATION_REQUIRED and create no order
      const rejectedPlace = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: preview.confirmationId },
      });
      assert.equal(rejectedPlace.isError, true);
      assert.equal(
        (parseToolJson(rejectedPlace) as { error: { code: string } }).error.code,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
      );

      const ordersBefore = await fetch(`${apiBaseUrl}/orders`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      assert.equal(ordersBefore.status, 200);
      const ordersBeforeBody = (await ordersBefore.json()) as { orders: unknown[] };
      assert.equal(ordersBeforeBody.orders.length, 0);

      // Complete second confirmation via Commerce API and place via MCP
      const hvConfirmRes = await fetch(`${apiBaseUrl}/orders/confirm-high-value`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ confirmationId: preview.confirmationId }),
      });
      assert.equal(hvConfirmRes.status, 200);
      const { secondConfirmationId } = (await hvConfirmRes.json()) as {
        secondConfirmationId: string;
      };

      const placedRes = await client.callTool({
        name: "place_order",
        arguments: {
          confirmationId: preview.confirmationId,
          secondConfirmationId,
        },
      });
      assert.equal(Boolean(placedRes.isError), false);
      const placed = parseToolJson(placedRes) as { id: string; status: string };
      assert.equal(placed.status, "PLACED");
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("rejects preview_order on empty cart and returns ORDER_ALREADY_CANCELLED on duplicate cancellation", async () => {
    const user = await registerUser({ prefix: "emptycancel", diet: "veg", budget: 1000 });
    const { client, transport } = await createConnectedMcpClient(user.token);

    try {
      const emptyPreview = await client.callTool({ name: "preview_order", arguments: {} });
      assert.equal(emptyPreview.isError, true);

      await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: safeVegJainDish.id, quantity: 1 },
      });
      const preview = parseToolJson(
        await client.callTool({ name: "preview_order", arguments: {} }),
      ) as { confirmationId: string };
      const placed = parseToolJson(
        await client.callTool({
          name: "place_order",
          arguments: { confirmationId: preview.confirmationId },
        }),
      ) as { id: string };

      const firstCancel = await client.callTool({
        name: "cancel_order",
        arguments: { orderId: placed.id },
      });
      assert.equal(Boolean(firstCancel.isError), false);
      assert.equal((parseToolJson(firstCancel) as { status: string }).status, "cancelled");

      const secondCancel = await client.callTool({
        name: "cancel_order",
        arguments: { orderId: placed.id },
      });
      assert.equal(secondCancel.isError, true);
      assert.equal(
        (parseToolJson(secondCancel) as { error: { code: string } }).error.code,
        "ORDER_ALREADY_CANCELLED",
      );
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("returns 502 UPSTREAM_UNAVAILABLE when Commerce API is unreachable during MCP auth", async () => {
    const outageApp = createMcpHttpApp({
      NODE_ENV: "test",
      MCP_PORT: 0,
      API_BASE_URL: "http://127.0.0.1:1",
      CORS_ORIGIN: "*",
    });

    let outageServer: Server | undefined;
    try {
      const outageUrl = await new Promise<string>((resolve) => {
        outageServer = outageApp.listen(0, () => {
          const addr = outageServer!.address() as AddressInfo;
          resolve(`http://127.0.0.1:${addr.port}/mcp`);
        });
      });

      const res = await fetch(outageUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer unreachable.upstream.token",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(res.status, 502);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, "UPSTREAM_UNAVAILABLE");
    } finally {
      if (outageServer) {
        await new Promise<void>((resolve, reject) => {
          outageServer!.close((err) => (err ? reject(err) : resolve()));
          outageServer!.closeAllConnections?.();
        });
      }
    }
  });

  it("includes _securityNote in text payload while keeping structuredContent clean", async () => {
    const user = await registerUser({ prefix: "secnote", diet: "veg" });
    const { client, transport } = await createConnectedMcpClient(user.token);

    try {
      const res = await client.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", limit: 3 },
      });
      assert.equal(Boolean(res.isError), false);

      const content = res.content as Array<{ type: string; text?: string }>;
      const textPayload = JSON.parse(content.find((c) => c.type === "text")?.text ?? "{}") as Record<
        string,
        unknown
      >;
      assert.equal(typeof textPayload._securityNote, "string");
      assert.ok((textPayload._securityNote as string).includes("untrusted data"));

      const structured = res.structuredContent as Record<string, unknown>;
      assert.ok(structured);
      assert.equal(structured._securityNote, undefined);
      assert.ok(Array.isArray(structured.restaurants));
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("isolates preview_order so User B receives CART_EMPTY while User A's cart remains intact", async () => {
    const userA = await registerUser({ prefix: "prevIsoA", diet: "veg", budget: 1000 });
    const userB = await registerUser({ prefix: "prevIsoB", diet: "veg", budget: 1000 });

    const connA = await createConnectedMcpClient(userA.token);
    const connB = await createConnectedMcpClient(userB.token);

    try {
      const addA = await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dishId: safeVegJainDish.id, quantity: 1 },
      });
      assert.equal(Boolean(addA.isError), false);

      const previewB = await connB.client.callTool({
        name: "preview_order",
        arguments: {},
      });
      assert.equal(previewB.isError, true);
      assert.equal(
        (parseToolJson(previewB) as { error: { code: string } }).error.code,
        "CART_EMPTY",
      );

      const cartA = parseToolJson(
        await connA.client.callTool({ name: "view_cart", arguments: {} }),
      ) as { totalItems: number; items: Array<{ dishId: string }> };
      assert.equal(cartA.totalItems, 1);
      assert.equal(cartA.items[0]!.dishId, safeVegJainDish.id);
    } finally {
      await connA.transport.close();
      await connA.client.close();
      await connB.transport.close();
      await connB.client.close();
    }
  });

  it("rejects cancel_order with ORDER_CANNOT_BE_CANCELLED when order status is preparing", async () => {
    const user = await registerUser({ prefix: "mcpNonCancel", diet: "veg", budget: 1000 });
    const { client, transport } = await createConnectedMcpClient(user.token);
    const dbModule = (await import(
      pathToFileURL(path.resolve(repoRoot, "packages/db/dist/index.js")).href
    )) as {
      createPrismaClient: (opts: { databaseUrl: string }) => {
        order: {
          update: (args: { where: { id: string }; data: { status: string } }) => Promise<unknown>;
        };
        $disconnect: () => Promise<void>;
      };
    };
    const prisma = dbModule.createPrismaClient({
      databaseUrl: requireIsolatedTestDatabaseUrl(),
    });

    try {
      await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: safeVegJainDish.id, quantity: 1 },
      });
      const preview = parseToolJson(
        await client.callTool({ name: "preview_order", arguments: {} }),
      ) as { confirmationId: string };
      const placed = parseToolJson(
        await client.callTool({
          name: "place_order",
          arguments: { confirmationId: preview.confirmationId },
        }),
      ) as { id: string };

      await prisma.order.update({
        where: { id: placed.id },
        data: { status: "preparing" },
      });

      const cancelRes = await client.callTool({
        name: "cancel_order",
        arguments: { orderId: placed.id },
      });
      assert.equal(cancelRes.isError, true);
      assert.equal(
        (parseToolJson(cancelRes) as { error: { code: string } }).error.code,
        "ORDER_CANNOT_BE_CANCELLED",
      );
    } finally {
      await prisma.$disconnect();
      await transport.close();
      await client.close();
    }
  });

  it("returns ORDER_NOT_FOUND when tracking or cancelling an unknown order UUID", async () => {
    const user = await registerUser({ prefix: "mcpOrder404", diet: "veg" });
    const { client, transport } = await createConnectedMcpClient(user.token);
    const missingOrderId = randomUUID();

    try {
      const trackRes = await client.callTool({
        name: "track_order",
        arguments: { orderId: missingOrderId },
      });
      assert.equal(trackRes.isError, true);
      assert.equal(
        (parseToolJson(trackRes) as { error: { code: string } }).error.code,
        "ORDER_NOT_FOUND",
      );

      const cancelRes = await client.callTool({
        name: "cancel_order",
        arguments: { orderId: missingOrderId },
      });
      assert.equal(cancelRes.isError, true);
      assert.equal(
        (parseToolJson(cancelRes) as { error: { code: string } }).error.code,
        "ORDER_NOT_FOUND",
      );
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("rejects place_order with INVALID_HIGH_VALUE_CONFIRMATION when secondConfirmationId is invalid", async () => {
    const user = await registerUser({ prefix: "mcpBadHv", diet: "veg", budget: 10000 });
    const { client, transport } = await createConnectedMcpClient(user.token);

    try {
      const qty = Math.floor(2001 / expensiveDish.price) + 1;
      assert.ok(qty <= MAX_CART_ITEM_QUANTITY);

      const addRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: expensiveDish.id, quantity: qty },
      });
      assert.equal(Boolean(addRes.isError), false);

      const preview = parseToolJson(
        await client.callTool({ name: "preview_order", arguments: {} }),
      ) as { confirmationId: string; requiresSecondConfirmation: boolean };
      assert.equal(preview.requiresSecondConfirmation, true);

      const placeRes = await client.callTool({
        name: "place_order",
        arguments: {
          confirmationId: preview.confirmationId,
          secondConfirmationId: "bb_hvconf_forged_invalid",
        },
      });
      assert.equal(placeRes.isError, true);
      assert.equal(
        (parseToolJson(placeRes) as { error: { code: string } }).error.code,
        "INVALID_HIGH_VALUE_CONFIRMATION",
      );
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("handles concurrent cancel_order calls via separate MCP clients with one success and one 409 conflict", async () => {
    const user = await registerUser({ prefix: "mcpConcCancel", diet: "veg", budget: 1000 });
    const conn1 = await createConnectedMcpClient(user.token);
    const conn2 = await createConnectedMcpClient(user.token);

    try {
      await conn1.client.callTool({
        name: "add_to_cart",
        arguments: { dishId: safeVegJainDish.id, quantity: 1 },
      });
      const preview = parseToolJson(
        await conn1.client.callTool({ name: "preview_order", arguments: {} }),
      ) as { confirmationId: string };
      const placed = parseToolJson(
        await conn1.client.callTool({
          name: "place_order",
          arguments: { confirmationId: preview.confirmationId },
        }),
      ) as { id: string };

      const [r1, r2] = await Promise.all([
        conn1.client.callTool({ name: "cancel_order", arguments: { orderId: placed.id } }),
        conn2.client.callTool({ name: "cancel_order", arguments: { orderId: placed.id } }),
      ]);

      const successes = [r1, r2].filter((r) => !r.isError);
      const failures = [r1, r2].filter((r) => Boolean(r.isError));
      assert.equal(successes.length, 1);
      assert.equal(failures.length, 1);

      const okPayload = parseToolJson(successes[0]!) as { status: string };
      assert.equal(okPayload.status, "cancelled");

      const errPayload = parseToolJson(failures[0]!) as { error: { code: string } };
      assert.ok(
        ["ORDER_ALREADY_CANCELLED", "ORDER_CANNOT_BE_CANCELLED"].includes(errPayload.error.code),
        `Unexpected conflict code: ${errPayload.error.code}`,
      );
    } finally {
      await conn1.transport.close();
      await conn1.client.close();
      await conn2.transport.close();
      await conn2.client.close();
    }
  });

  it("returns 400 JSON-RPC -32700 for malformed JSON and 413 PAYLOAD_TOO_LARGE for oversized bodies on /mcp", async () => {
    const user = await registerUser({ prefix: "mcpJsonErr", diet: "veg" });

    const malformedRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: '{"jsonrpc": "2.0", "id": ',
    });
    assert.equal(malformedRes.status, 400);
    const malformedBody = (await malformedRes.json()) as {
      jsonrpc: string;
      error: { code: number; message: string };
      id: null;
    };
    assert.equal(malformedBody.jsonrpc, "2.0");
    assert.equal(malformedBody.error.code, -32700);
    assert.equal(malformedBody.error.message, "Parse error: Malformed JSON");
    assert.equal(malformedBody.id, null);

    const oversizedRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", pad: "x".repeat(1_100_000) }),
    });
    assert.equal(oversizedRes.status, 413);
    const oversizedText = await oversizedRes.text();
    assert.ok(!oversizedText.includes("PayloadTooLargeError"));
    assert.ok(!oversizedText.includes("at "));
    const oversizedBody = JSON.parse(oversizedText) as {
      error: { code: string; message: string };
    };
    assert.equal(oversizedBody.error.code, "PAYLOAD_TOO_LARGE");
    assert.equal(oversizedBody.error.message, "Request body exceeds maximum allowed size");
  });

  it("sanitizes unexpected middleware errors with JSON-RPC -32603 without leaking secrets", async () => {
    const testApp = express();
    testApp.get("/boom", () => {
      throw new Error("postgresql://admin:supersecret@localhost:5432/bitebridge");
    });
    testApp.use(mcpErrorHandler);

    let boomServer: Server | undefined;
    try {
      const boomUrl = await new Promise<string>((resolve) => {
        boomServer = testApp.listen(0, () => {
          const addr = boomServer!.address() as AddressInfo;
          resolve(`http://127.0.0.1:${addr.port}/boom`);
        });
      });

      const res = await fetch(boomUrl);
      assert.equal(res.status, 500);
      const text = await res.text();
      assert.ok(!text.includes("postgresql"));
      assert.ok(!text.includes("supersecret"));
      assert.ok(!text.includes("bitebridge"));
      assert.ok(!text.includes("at "));

      const body = JSON.parse(text) as {
        jsonrpc: string;
        error: { code: number; message: string };
        id: null;
      };
      assert.equal(body.jsonrpc, "2.0");
      assert.equal(body.error.code, -32603);
      assert.equal(body.error.message, "Internal server error");
      assert.equal(body.id, null);
    } finally {
      if (boomServer) {
        await new Promise<void>((resolve, reject) => {
          boomServer!.close((err) => (err ? reject(err) : resolve()));
          boomServer!.closeAllConnections?.();
        });
      }
    }
  });
});
