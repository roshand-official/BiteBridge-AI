import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";
import {
  E2E_API_URL,
  E2E_MCP_URL,
  startE2EServers,
  type E2EServerHandle,
} from "./helpers/servers.js";
import {
  cleanupE2EUsers,
  requireIsolatedTestDatabaseUrl,
  verifyAndLoadCanonicalFixtures,
  type E2ECanonicalFixtures,
} from "./helpers/test-db.js";

function parseToolJson(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as Record<string, unknown>;
  }
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === "text")?.text ?? "{}";
  return JSON.parse(firstText) as Record<string, unknown>;
}

async function createConnectedMcpClient(token: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
}> {
  const transport = new StreamableHTTPClientTransport(new URL(E2E_MCP_URL), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  const client = new Client({
    name: "bitebridge-e2e-mcp-client",
    version: "0.1.0",
  });

  await client.connect(transport);
  return { client, transport };
}

test.describe("BiteBridge AI Full-Stack E2E Customer Journey", () => {
  let testDatabaseUrl: string;
  let fixtures: E2ECanonicalFixtures;
  let servers: E2EServerHandle | undefined;
  const createdEmails: string[] = [];

  test.beforeAll(async () => {
    testDatabaseUrl = requireIsolatedTestDatabaseUrl();
    fixtures = await verifyAndLoadCanonicalFixtures(testDatabaseUrl);
    servers = await startE2EServers(testDatabaseUrl);
  });

  test.afterAll(async () => {
    try {
      await cleanupE2EUsers(testDatabaseUrl, createdEmails);
    } finally {
      await servers?.stop();
    }
  });

  test("complete UI ordering journey, session persistence, and cross-user isolation", async ({
    browser,
    page,
  }) => {
    const userAEmail = `e2e.usera.${randomUUID()}@bitebridge.test`;
    createdEmails.push(userAEmail);
    const password = "StrongPassword123!";

    // A. Authentication: Register unique customer A
    await page.goto("/");
    await page.getByRole("tab", { name: "Create Account" }).click();
    await page.getByLabel("Full Name").fill("E2E Customer A");
    await page.getByLabel("Email").fill(userAEmail);
    await page.getByLabel("Password (min 8 characters)").fill(password);
    await page.getByLabel("City").selectOption("Bengaluru");
    await page.getByLabel("Dietary Preference").selectOption("veg");
    await page.getByLabel("Max Budget (₹, optional)").fill("1000");
    await page.getByLabel("Delivery Address (optional)").fill("10 MG Road, Bengaluru");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page.getByRole("heading", { name: "Discover Open Restaurants" })).toBeVisible();

    // Verify session persistence across page reload
    await page.reload();
    await expect(page.getByRole("heading", { name: "Discover Open Restaurants" })).toBeVisible();

    // B. Restaurant discovery & guardrails
    await page.getByLabel("Restaurant Name").fill(fixtures.openRestaurant.name);
    const targetCard = page
      .locator(".restaurant-card")
      .filter({ hasText: fixtures.openRestaurant.name })
      .first();
    await expect(targetCard).toBeVisible();
    await targetCard.getByRole("button", { name: "View Menu" }).click();

    await expect(
      page.getByRole("heading", { name: fixtures.openRestaurant.name }),
    ).toBeVisible();

    // Verify closed restaurant guardrail via live API using User A's stored JWT
    const userAToken = await page.evaluate(() =>
      window.localStorage.getItem("bitebridge_auth_token"),
    );
    expect(userAToken).toBeTruthy();

    const closedMenuRes = await fetch(
      `${E2E_API_URL}/restaurants/${fixtures.closedRestaurant.id}/menu`,
      { headers: { Authorization: `Bearer ${userAToken}` } },
    );
    expect(closedMenuRes.status).toBe(409);

    if (fixtures.nonVegDishId) {
      const nonVegAddRes = await fetch(`${E2E_API_URL}/cart/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({ dishId: fixtures.nonVegDishId, quantity: 1 }),
      });
      expect(nonVegAddRes.status).toBe(422);
    }

    // C. Cart: add 2 dishes, update quantity, remove 1 item, verify subtotal
    const dish1Card = page
      .locator(".dish-card")
      .filter({
        has: page.getByRole("heading", { name: fixtures.firstSafeDish.name, exact: true }),
      })
      .filter({
        has: page.locator(".dish-price", {
          hasText: new RegExp(`^₹${fixtures.firstSafeDish.price}$`),
        }),
      })
      .first();
    await dish1Card.getByRole("button", { name: "Add to Cart" }).click();

    const dish2Card = page
      .locator(".dish-card")
      .filter({
        has: page.getByRole("heading", { name: fixtures.secondSafeDish.name, exact: true }),
      })
      .filter({
        has: page.locator(".dish-price", {
          hasText: new RegExp(`^₹${fixtures.secondSafeDish.price}$`),
        }),
      })
      .first();
    await dish2Card.getByRole("button", { name: "Add to Cart" }).click();

    const cartSidebar = page.getByRole("complementary", { name: "Your Cart" });
    await expect(
      cartSidebar.getByText(fixtures.firstSafeDish.name, { exact: true }),
    ).toBeVisible();
    await expect(
      cartSidebar.getByText(fixtures.secondSafeDish.name, { exact: true }),
    ).toBeVisible();

    // Increase quantity of dish 1 from 1 -> 2
    await cartSidebar
      .getByRole("button", {
        name: `Increase quantity of ${fixtures.firstSafeDish.name}`,
        exact: true,
      })
      .click();
    await expect(
      cartSidebar.locator(".cart-subtotal-row").getByText(
        `₹${fixtures.firstSafeDish.price * 2 + fixtures.secondSafeDish.price}`,
        { exact: true },
      ),
    ).toBeVisible();

    // Remove dish 2
    const dish2Row = cartSidebar.locator(".cart-item-row").filter({
      has: page.getByText(fixtures.secondSafeDish.name, { exact: true }),
    });
    await dish2Row.getByRole("button", { name: "Remove" }).click();
    await expect(
      cartSidebar.getByText(fixtures.secondSafeDish.name, { exact: true }),
    ).toHaveCount(0);

    const expectedSubtotal = fixtures.firstSafeDish.price * 2;
    await expect(
      cartSidebar.locator(".cart-subtotal-row").getByText(`₹${expectedSubtotal}`, { exact: true }),
    ).toBeVisible();

    // D. Checkout: preview, verify items/total/ETA, explicit confirm, place order
    await cartSidebar.getByRole("button", { name: "Review Order" }).click();
    const checkoutPanel = page.getByRole("region", { name: "Order Preview and Confirmation" });
    await expect(checkoutPanel).toBeVisible();
    await expect(
      checkoutPanel.getByText(fixtures.firstSafeDish.name, { exact: true }),
    ).toBeVisible();
    await expect(
      checkoutPanel.locator(".cart-subtotal-row").getByText(`₹${expectedSubtotal}`, { exact: true }),
    ).toBeVisible();
    await expect(checkoutPanel.getByText(/mins/i).first()).toBeVisible();

    await checkoutPanel.getByRole("checkbox").click();
    await checkoutPanel.getByRole("button", { name: "Confirm & Place Order" }).click();

    const successCard = page.getByRole("region", { name: "Order Placed Successfully" });
    await expect(successCard).toBeVisible();
    const orderIdText = (await successCard.locator("code").textContent())?.trim() ?? "";
    expect(orderIdText).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    // E. Order management: open order history, track order, cancel eligible order
    await successCard.getByRole("button", { name: "Track / Manage Order" }).click();
    const orderDetails = page.getByRole("region", { name: "Order Details and Tracking" });
    await expect(orderDetails.locator("code")).toHaveText(orderIdText);

    await orderDetails.getByRole("button", { name: "Cancel Order" }).click();
    await orderDetails.getByRole("button", { name: "Yes, Cancel Order" }).click();

    await expect(orderDetails.getByRole("status")).toContainText("has been cancelled");
    await expect(orderDetails.locator(".order-status-badge")).toHaveText("cancelled");

    // Verify login works cleanly after sign out
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.getByLabel("Email").fill(userAEmail);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page.getByRole("heading", { name: "Discover Open Restaurants" })).toBeVisible();

    // F. User isolation: Register second customer in separate browser context
    const userBEmail = `e2e.userb.${randomUUID()}@bitebridge.test`;
    createdEmails.push(userBEmail);

    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    try {
      await pageB.goto("/");
      await pageB.getByRole("tab", { name: "Create Account" }).click();
      await pageB.getByLabel("Full Name").fill("E2E Customer B");
      await pageB.getByLabel("Email").fill(userBEmail);
      await pageB.getByLabel("Password (min 8 characters)").fill(password);
      await pageB.getByLabel("City").selectOption("Bengaluru");
      await pageB.getByLabel("Dietary Preference").selectOption("veg");
      await pageB.getByRole("button", { name: "Create Account" }).click();

      await expect(
        pageB.getByRole("heading", { name: "Discover Open Restaurants" }),
      ).toBeVisible();

      // User B's cart must be empty
      const cartB = pageB.getByRole("complementary", { name: "Your Cart" });
      await expect(cartB.getByText("Your cart is empty.")).toBeVisible();

      // User B's order history must be empty and tracking User A's order must fail
      await pageB.getByRole("button", { name: "My Orders" }).click();
      await expect(pageB.getByText("You have not placed any orders yet.")).toBeVisible();

      await pageB.getByLabel("Track by Order ID").fill(orderIdText);
      await pageB.getByRole("button", { name: "Track" }).click();
      await expect(pageB.getByRole("alert")).toBeVisible();
    } finally {
      await contextB.close();
    }
  });

  test("exercises all eight MCP tools over Streamable HTTP with user isolation", async () => {
    const mcpUserAEmail = `e2e.mcpa.${randomUUID()}@bitebridge.test`;
    const mcpUserBEmail = `e2e.mcpb.${randomUUID()}@bitebridge.test`;
    createdEmails.push(mcpUserAEmail, mcpUserBEmail);

    const registerViaApi = async (email: string): Promise<string> => {
      const res = await fetch(`${E2E_API_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "MCP E2E User",
          email,
          password: "StrongPassword123!",
          city: "Bengaluru",
          address: "10 MG Road, Bengaluru",
          diet: "veg",
          allergens: [],
          budget: 1000,
        }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { token: string };
      return body.token;
    };

    const tokenA = await registerViaApi(mcpUserAEmail);
    const tokenB = await registerViaApi(mcpUserBEmail);

    const connA = await createConnectedMcpClient(tokenA);
    const connB = await createConnectedMcpClient(tokenB);

    try {
      // 1. search_restaurants
      const searchRes = await connA.client.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", limit: 10 },
      });
      expect(Boolean(searchRes.isError)).toBe(false);
      const searchData = parseToolJson(searchRes) as {
        restaurants: Array<{ id: string; isOpen: boolean }>;
      };
      expect(searchData.restaurants.length).toBeGreaterThan(0);

      // 2. get_menu
      const menuRes = await connA.client.callTool({
        name: "get_menu",
        arguments: { restaurantId: fixtures.openRestaurant.id },
      });
      expect(Boolean(menuRes.isError)).toBe(false);

      // 3. add_to_cart
      const addRes = await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dishId: fixtures.firstSafeDish.id, quantity: 1 },
      });
      expect(Boolean(addRes.isError)).toBe(false);

      // 4. view_cart (User A has item; User B has empty cart)
      const viewCartA = parseToolJson(
        await connA.client.callTool({ name: "view_cart", arguments: {} }),
      ) as { totalItems: number };
      expect(viewCartA.totalItems).toBe(1);

      const viewCartB = parseToolJson(
        await connB.client.callTool({ name: "view_cart", arguments: {} }),
      ) as { items: unknown[] };
      expect(viewCartB.items).toEqual([]);

      // 5. preview_order
      const preview = parseToolJson(
        await connA.client.callTool({ name: "preview_order", arguments: {} }),
      ) as { confirmationId: string };
      expect(preview.confirmationId).toBeTruthy();

      // 6. place_order
      const placed = parseToolJson(
        await connA.client.callTool({
          name: "place_order",
          arguments: { confirmationId: preview.confirmationId },
        }),
      ) as { id: string; status: string };
      expect(placed.id).toBeTruthy();
      expect(placed.status).toBe("PLACED");

      // 7. track_order (User A succeeds; User B is isolated/denied)
      const trackedA = parseToolJson(
        await connA.client.callTool({
          name: "track_order",
          arguments: { orderId: placed.id },
        }),
      ) as { id: string; status: string };
      expect(trackedA.id).toBe(placed.id);

      const trackedB = await connB.client.callTool({
        name: "track_order",
        arguments: { orderId: placed.id },
      });
      expect(trackedB.isError).toBe(true);

      // 8. cancel_order (User B cannot cancel; User A cancels)
      const cancelB = await connB.client.callTool({
        name: "cancel_order",
        arguments: { orderId: placed.id },
      });
      expect(cancelB.isError).toBe(true);

      const cancelA = parseToolJson(
        await connA.client.callTool({
          name: "cancel_order",
          arguments: { orderId: placed.id },
        }),
      ) as { status: string };
      expect(cancelA.status).toBe("cancelled");
    } finally {
      await connA.transport.close();
      await connA.client.close();
      await connB.transport.close();
      await connB.client.close();
    }
  });
});
