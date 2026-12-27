import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { hashConfirmationToken } from "./utils/confirmation.js";
import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { type ApiEnv } from "./config/env.js";
import { resolveTestEnv } from "./test-helpers/test-env.js";

const env: ApiEnv = resolveTestEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

let server: Server;
let baseUrl: string;
const createdEmails: string[] = [];
const suffix = randomBytes(3).toString("hex");

const restOpenId = `ORO1_${suffix}`;
const restToggleId = `ORT1_${suffix}`;

const dishIds = {
  vegJain: `OD01_${suffix}`,
  vegSecond: `OD02_${suffix}`,
  vegPeanut: `OD03_${suffix}`,
  nonveg: `OD04_${suffix}`,
  toggleDish: `OD05_${suffix}`,
};

async function registerUser(opts: {
  prefix: string;
  diet: "veg" | "jain" | "nonveg";
  allergens?: string[];
  budget?: number;
  address?: string;
  lat?: number;
  lng?: number;
}): Promise<{ token: string; userId: string }> {
  const email = `${opts.prefix}.${randomUUID()}@bitebridge.test`.toLowerCase();
  createdEmails.push(email);

  const res = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: `Order ${opts.prefix}`,
      email,
      password: "StrongPassword123!",
      city: "Bengaluru",
      address: opts.address ?? "42 Indiranagar, Bengaluru",
      ...(opts.lat !== undefined && opts.lng !== undefined
        ? { lat: opts.lat, lng: opts.lng }
        : {}),
      diet: opts.diet,
      allergens: opts.allergens ?? [],
      ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
    }),
  });

  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id };
}

async function addCartItem(token: string, dishId: string, quantity: number): Promise<Response> {
  return fetch(`${baseUrl}/cart/items`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ dishId, quantity }),
  });
}

async function previewOrder(token: string): Promise<Response> {
  return fetch(`${baseUrl}/orders/preview`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
}

async function placeOrder(
  token: string,
  confirmationId: string,
  extra?: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${baseUrl}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ confirmationId, ...extra }),
  });
}

before(async () => {
  await prisma.restaurant.createMany({
    data: [
      {
        id: restOpenId,
        name: `Order Kitchen ${suffix}`,
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Open restaurant for order tests.",
        lat: 12.9716,
        lng: 77.5946,
        rating: 4.5,
        openHours: "10:00-23:00",
        isOpen: true,
        priceBand: 2,
      },
      {
        id: restToggleId,
        name: `Toggle Kitchen ${suffix}`,
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Restaurant that can be closed mid-flow.",
        lat: 12.972,
        lng: 77.595,
        rating: 4.4,
        openHours: "10:00-23:00",
        isOpen: true,
        priceBand: 2,
      },
    ],
  });

  await prisma.dish.createMany({
    data: [
      {
        id: dishIds.vegJain,
        restaurantId: restOpenId,
        name: "Jain Idli",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 1,
        allergens: [],
        price: 120,
        prepMinutes: 15,
        rating: 4.5,
      },
      {
        id: dishIds.vegSecond,
        restaurantId: restOpenId,
        name: "Jain Dosa",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 2,
        allergens: [],
        price: 180,
        prepMinutes: 20,
        rating: 4.6,
      },
      {
        id: dishIds.vegPeanut,
        restaurantId: restOpenId,
        name: "Peanut Chutney Bowl",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 2,
        allergens: ["peanut"],
        price: 100,
        prepMinutes: 10,
        rating: 4.2,
      },
      {
        id: dishIds.nonveg,
        restaurantId: restOpenId,
        name: "Chicken Roast",
        vegType: "nonveg",
        jainFriendly: false,
        spiceLevel: 3,
        allergens: [],
        price: 250,
        prepMinutes: 25,
        rating: 4.7,
      },
      {
        id: dishIds.toggleDish,
        restaurantId: restToggleId,
        name: "Toggle Utappam",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 1,
        allergens: [],
        price: 140,
        prepMinutes: 15,
        rating: 4.4,
      },
    ],
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  try {
    if (createdEmails.length > 0) {
      const users = await prisma.user.findMany({
        where: { email: { in: createdEmails } },
        select: { id: true },
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        await prisma.order.deleteMany({ where: { userId: { in: userIds } } });
      }
      await prisma.user.deleteMany({
        where: { email: { in: createdEmails } },
      });
    }
    await prisma.restaurant.deleteMany({
      where: { id: { in: [restOpenId, restToggleId] } },
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    });
    await prisma.$disconnect();
  }
});

describe("BiteBridge Commerce API — Order Preview, Confirmation & Placement", () => {
  it("rejects unauthenticated requests to preview and placement endpoints with 401", async () => {
    const [prevRes, placeRes] = await Promise.all([
      fetch(`${baseUrl}/orders/preview`, { method: "POST" }),
      fetch(`${baseUrl}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmationId: "bb_conf_fake" }),
      }),
    ]);

    assert.equal(prevRes.status, 401);
    assert.equal(placeRes.status, 401);
  });

  it("rejects empty cart, closed restaurant, dietary/allergen violations, and aggregate budget overflow on preview", async () => {
    const user = await registerUser({
      prefix: "previewguards",
      diet: "nonveg",
      budget: 500,
    });

    // Empty cart
    const emptyPrev = await previewOrder(user.token);
    assert.equal(emptyPrev.status, 400);
    assert.equal(((await emptyPrev.json()) as { error: { code: string } }).error.code, "CART_EMPTY");

    // Add dish to cart, then close restaurant -> 409 RESTAURANT_CLOSED
    const addToggle = await addCartItem(user.token, dishIds.toggleDish, 1);
    assert.equal(addToggle.status, 200);
    await prisma.restaurant.update({ where: { id: restToggleId }, data: { isOpen: false } });
    try {
      const closedPrev = await previewOrder(user.token);
      assert.equal(closedPrev.status, 409);
      assert.equal(
        ((await closedPrev.json()) as { error: { code: string } }).error.code,
        "RESTAURANT_CLOSED",
      );
    } finally {
      await prisma.restaurant.update({ where: { id: restToggleId }, data: { isOpen: true } });
    }

    // Clear cart and add non-veg dish, then switch user profile to veg -> 422 DIETARY_RESTRICTION
    await fetch(`${baseUrl}/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal((await addCartItem(user.token, dishIds.nonveg, 1)).status, 200);
    await prisma.userProfile.update({ where: { userId: user.userId }, data: { diet: "veg" } });
    const dietPrev = await previewOrder(user.token);
    assert.equal(dietPrev.status, 422);
    assert.equal(
      ((await dietPrev.json()) as { error: { code: string } }).error.code,
      "DIETARY_RESTRICTION",
    );

    // Clear cart, add peanut dish, add peanut allergen to profile -> 422 ALLERGEN_RESTRICTION
    await fetch(`${baseUrl}/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal((await addCartItem(user.token, dishIds.vegPeanut, 1)).status, 200);
    await prisma.userProfile.update({
      where: { userId: user.userId },
      data: { allergens: ["peanut"] },
    });
    const allergenPrev = await previewOrder(user.token);
    assert.equal(allergenPrev.status, 422);
    assert.equal(
      ((await allergenPrev.json()) as { error: { code: string } }).error.code,
      "ALLERGEN_RESTRICTION",
    );

    // Clear cart, add 2x 180 = 360, lower budget to 300 -> 422 BUDGET_EXCEEDED
    await fetch(`${baseUrl}/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal((await addCartItem(user.token, dishIds.vegSecond, 2)).status, 200);
    await prisma.userProfile.update({ where: { userId: user.userId }, data: { budget: 300 } });
    const budgetPrev = await previewOrder(user.token);
    assert.equal(budgetPrev.status, 422);
    assert.equal(
      ((await budgetPrev.json()) as { error: { code: string } }).error.code,
      "BUDGET_EXCEEDED",
    );
  });

  it("generates hashed confirmation ID, enforces expiry, user isolation, and rejects invalid/reused/stale confirmations", async () => {
    const userA = await registerUser({ prefix: "confA", diet: "veg", budget: 1000 });
    const userB = await registerUser({ prefix: "confB", diet: "veg", budget: 1000 });

    assert.equal((await addCartItem(userA.token, dishIds.vegJain, 1)).status, 200);
    const prevRes1 = await previewOrder(userA.token);
    assert.equal(prevRes1.status, 200);
    const prev1 = (await prevRes1.json()) as {
      confirmationId: string;
      expiresAt: string;
      cartId: string;
      cartVersion: number;
      subtotal: number;
      totalItems: number;
      estimatedPrepMinutes: number;
      items: Array<{ dishId: string; unitPrice: number; lineTotal: number }>;
    };

    assert.ok(prev1.confirmationId.startsWith("bb_conf_"));
    assert.equal(prev1.subtotal, 120);
    assert.equal(prev1.totalItems, 1);
    assert.equal(prev1.estimatedPrepMinutes, 15);
    assert.ok(new Date(prev1.expiresAt).getTime() > Date.now());

    // Stored token in DB must be hashed, never raw
    const storedConf = await prisma.orderConfirmation.findUnique({
      where: { token: hashConfirmationToken(prev1.confirmationId) },
    });
    assert.ok(storedConf);
    assert.notEqual(storedConf.token, prev1.confirmationId);

    // Invalid confirmation ID -> 404
    const invalidRes = await placeOrder(userA.token, "bb_conf_does_not_exist");
    assert.equal(invalidRes.status, 404);
    assert.equal(
      ((await invalidRes.json()) as { error: { code: string } }).error.code,
      "INVALID_CONFIRMATION",
    );

    // User B cannot use User A's confirmation -> 403
    const otherUserRes = await placeOrder(userB.token, prev1.confirmationId);
    assert.equal(otherUserRes.status, 403);
    assert.equal(
      ((await otherUserRes.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_FORBIDDEN",
    );

    // Expired confirmation -> 410
    await prisma.orderConfirmation.update({
      where: { id: storedConf.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredRes = await placeOrder(userA.token, prev1.confirmationId);
    assert.equal(expiredRes.status, 410);
    assert.equal(
      ((await expiredRes.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_EXPIRED",
    );

    // New preview -> mutate cart -> old confirmation becomes stale (409)
    const prevRes2 = await previewOrder(userA.token);
    assert.equal(prevRes2.status, 200);
    const prev2 = (await prevRes2.json()) as { confirmationId: string };

    assert.equal((await addCartItem(userA.token, dishIds.vegSecond, 1)).status, 200);
    const staleCartRes = await placeOrder(userA.token, prev2.confirmationId);
    assert.equal(staleCartRes.status, 409);
    assert.equal(
      ((await staleCartRes.json()) as { error: { code: string } }).error.code,
      "STALE_CONFIRMATION",
    );

    // New preview -> dish price changes in DB -> confirmation invalidated (409)
    const prevRes3 = await previewOrder(userA.token);
    assert.equal(prevRes3.status, 200);
    const prev3 = (await prevRes3.json()) as { confirmationId: string };

    await prisma.dish.update({ where: { id: dishIds.vegSecond }, data: { price: 195 } });
    try {
      const stalePriceRes = await placeOrder(userA.token, prev3.confirmationId);
      assert.equal(stalePriceRes.status, 409);
      assert.equal(
        ((await stalePriceRes.json()) as { error: { code: string } }).error.code,
        "STALE_CONFIRMATION",
      );
    } finally {
      await prisma.dish.update({ where: { id: dishIds.vegSecond }, data: { price: 180 } });
    }
  });

  it("places order atomically, preserves immutable item snapshots, clears cart & increments version, and rejects reuse", async () => {
    const user = await registerUser({
      prefix: "place",
      diet: "veg",
      budget: 1000,
      address: "100 Church Street, Bengaluru",
    });

    assert.equal((await addCartItem(user.token, dishIds.vegJain, 2)).status, 200);
    assert.equal((await addCartItem(user.token, dishIds.vegSecond, 1)).status, 200);

    const prevRes = await previewOrder(user.token);
    assert.equal(prevRes.status, 200);
    const prev = (await prevRes.json()) as {
      confirmationId: string;
      cartVersion: number;
      subtotal: number;
    };
    assert.equal(prev.subtotal, 420);

    // Attempt placement with fake client totalAmount -> server must ignore and charge 420
    const placeRes = await placeOrder(user.token, prev.confirmationId, { totalAmount: 1 });
    assert.equal(placeRes.status, 201);
    const order = (await placeRes.json()) as {
      id: string;
      status: string;
      totalAmount: number;
      deliveryAddress: string;
      items: Array<{
        dishId: string;
        dishName: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
      }>;
    };

    assert.ok(order.id);
    assert.equal(order.status, "PLACED");
    assert.equal(order.totalAmount, 420);
    assert.equal(order.deliveryAddress, "100 Church Street, Bengaluru");
    assert.equal(order.items.length, 2);

    // Reusing the same confirmation ID must fail with 409 CONFIRMATION_ALREADY_USED
    const reuseRes = await placeOrder(user.token, prev.confirmationId);
    assert.equal(reuseRes.status, 409);
    assert.equal(
      ((await reuseRes.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_ALREADY_USED",
    );

    // Cart must be cleared and its version incremented
    const cartRes = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(cartRes.status, 200);
    const clearedCart = (await cartRes.json()) as {
      version: number;
      restaurantId: string | null;
      items: unknown[];
      subtotal: number;
      totalItems: number;
    };
    assert.equal(clearedCart.version, prev.cartVersion + 1);
    assert.equal(clearedCart.restaurantId, null);
    assert.deepEqual(clearedCart.items, []);
    assert.equal(clearedCart.subtotal, 0);
    assert.equal(clearedCart.totalItems, 0);

    // Mutate dish price & name in DB -> placed order snapshot remains immutable
    await prisma.dish.update({
      where: { id: dishIds.vegJain },
      data: { name: "Renamed Idli", price: 999 },
    });
    try {
      const dbOrder = await prisma.order.findUnique({
        where: { id: order.id },
        include: { items: true },
      });
      assert.ok(dbOrder);
      const idliSnapshot = dbOrder.items.find((i) => i.dishId === dishIds.vegJain);
      assert.ok(idliSnapshot);
      assert.equal(idliSnapshot.dishName, "Jain Idli");
      assert.equal(idliSnapshot.unitPrice, 120);
    } finally {
      await prisma.dish.update({
        where: { id: dishIds.vegJain },
        data: { name: "Jain Idli", price: 120 },
      });
    }

    // User can place a second order using the cleared cart
    assert.equal((await addCartItem(user.token, dishIds.vegJain, 1)).status, 200);
    const prev2 = (await (await previewOrder(user.token)).json()) as { confirmationId: string };
    const place2 = await placeOrder(user.token, prev2.confirmationId);
    assert.equal(place2.status, 201);
  });

  it("prevents duplicate orders under concurrent placement and does not consume confirmation on failed placement", async () => {
    const user = await registerUser({ prefix: "concurrent", diet: "veg", budget: 1000 });
    assert.equal((await addCartItem(user.token, dishIds.toggleDish, 1)).status, 200);

    const prevRes = await previewOrder(user.token);
    assert.equal(prevRes.status, 200);
    const prev = (await prevRes.json()) as { confirmationId: string };

    // Close restaurant before placement -> placement fails with 409, confirmation must NOT be consumed
    await prisma.restaurant.update({ where: { id: restToggleId }, data: { isOpen: false } });
    const failedRes = await placeOrder(user.token, prev.confirmationId);
    assert.equal(failedRes.status, 409);

    const confAfterFail = await prisma.orderConfirmation.findUnique({
      where: { token: hashConfirmationToken(prev.confirmationId) },
    });
    assert.ok(confAfterFail);
    assert.equal(confAfterFail.usedAt, null);

    // Reopen restaurant -> same unused confirmation works, and two simultaneous placements produce only 1 order
    await prisma.restaurant.update({ where: { id: restToggleId }, data: { isOpen: true } });

    const [p1, p2] = await Promise.all([
      placeOrder(user.token, prev.confirmationId),
      placeOrder(user.token, prev.confirmationId),
    ]);

    const statuses = [p1.status, p2.status].sort();
    assert.equal(statuses[0], 201);
    assert.equal(statuses[1], 409);

    const ordersCount = await prisma.order.count({ where: { userId: user.userId } });
    assert.equal(ordersCount, 1);
  });

  it("supports tracking and cancelling own orders and enforces user isolation", async () => {
    const owner = await registerUser({ prefix: "trackowner", diet: "veg", budget: 1000 });
    const other = await registerUser({ prefix: "trackother", diet: "veg", budget: 1000 });

    assert.equal((await addCartItem(owner.token, dishIds.vegJain, 1)).status, 200);
    const prev = (await (await previewOrder(owner.token)).json()) as { confirmationId: string };
    const placeRes = await placeOrder(owner.token, prev.confirmationId);
    assert.equal(placeRes.status, 201);
    const order = (await placeRes.json()) as { id: string; status: string };

    // Owner can track order
    const trackOk = await fetch(`${baseUrl}/orders/${order.id}`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(trackOk.status, 200);
    const tracked = (await trackOk.json()) as { id: string; status: string };
    assert.equal(tracked.id, order.id);
    assert.equal(tracked.status, "PLACED");

    // Other user cannot track or cancel -> 403
    const trackForbidden = await fetch(`${baseUrl}/orders/${order.id}`, {
      headers: { Authorization: `Bearer ${other.token}` },
    });
    assert.equal(trackForbidden.status, 403);

    const cancelForbidden = await fetch(`${baseUrl}/orders/${order.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${other.token}` },
    });
    assert.equal(cancelForbidden.status, 403);

    // Owner can cancel PLACED order -> 200 cancelled
    const cancelOk = await fetch(`${baseUrl}/orders/${order.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(cancelOk.status, 200);
    const cancelled = (await cancelOk.json()) as { status: string };
    assert.equal(cancelled.status, "cancelled");

    // Cancelling again -> 409 ORDER_ALREADY_CANCELLED
    const cancelAgain = await fetch(`${baseUrl}/orders/${order.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(cancelAgain.status, 409);
  });

  it("calculates distance-based ETA on preview, persists exact ETA on placement, and returns stored ETA on tracking", async () => {
    // User WITH coordinates (~5 km from restOpenId 12.9716, 77.5946)
    const userWithCoords = await registerUser({
      prefix: "etacoords",
      diet: "veg",
      budget: 1000,
      lat: 12.9784,
      lng: 77.6408,
    });

    assert.equal((await addCartItem(userWithCoords.token, dishIds.vegJain, 1)).status, 200);
    const prevRes = await previewOrder(userWithCoords.token);
    assert.equal(prevRes.status, 200);
    const preview = (await prevRes.json()) as {
      confirmationId: string;
      estimatedPrepMinutes: number;
      estimatedTravelMinutes: number | null;
      estimatedTotalMinutes: number | null;
      distanceKm: number | null;
      etaBasis: string;
    };

    assert.equal(preview.etaBasis, "haversine_estimate");
    assert.equal(preview.estimatedPrepMinutes, 15);
    assert.ok(typeof preview.estimatedTravelMinutes === "number" && preview.estimatedTravelMinutes >= 5);
    assert.equal(
      preview.estimatedTotalMinutes,
      preview.estimatedPrepMinutes + preview.estimatedTravelMinutes!,
    );
    assert.ok(typeof preview.distanceKm === "number" && preview.distanceKm > 0);

    const placeRes = await placeOrder(userWithCoords.token, preview.confirmationId);
    assert.equal(placeRes.status, 201);
    const placed = (await placeRes.json()) as {
      id: string;
      estimatedPrepMinutes: number | null;
      estimatedTravelMinutes: number | null;
      estimatedTotalMinutes: number | null;
      distanceKm: number | null;
      etaBasis: string | null;
    };
    assert.equal(placed.estimatedPrepMinutes, preview.estimatedPrepMinutes);
    assert.equal(placed.estimatedTravelMinutes, preview.estimatedTravelMinutes);
    assert.equal(placed.estimatedTotalMinutes, preview.estimatedTotalMinutes);
    assert.equal(placed.distanceKm, preview.distanceKm);
    assert.equal(placed.etaBasis, preview.etaBasis);

    // Mutate user coordinates after placement -> tracking must return stored ETA, not recalculated
    await fetch(`${baseUrl}/profile`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userWithCoords.token}`,
      },
      body: JSON.stringify({ lat: 28.6139, lng: 77.209 }),
    });

    const trackRes = await fetch(`${baseUrl}/orders/${placed.id}`, {
      headers: { Authorization: `Bearer ${userWithCoords.token}` },
    });
    assert.equal(trackRes.status, 200);
    const tracked = (await trackRes.json()) as typeof placed;
    assert.equal(tracked.estimatedTotalMinutes, placed.estimatedTotalMinutes);
    assert.equal(tracked.distanceKm, placed.distanceKm);
    assert.equal(tracked.etaBasis, "haversine_estimate");

    // User WITHOUT coordinates -> prep-only fallback
    const userNoCoords = await registerUser({
      prefix: "etanocoords",
      diet: "veg",
      budget: 1000,
    });
    assert.equal((await addCartItem(userNoCoords.token, dishIds.vegJain, 1)).status, 200);
    const prevNoCoords = (await (await previewOrder(userNoCoords.token)).json()) as typeof preview;
    assert.equal(prevNoCoords.estimatedPrepMinutes, 15);
    assert.equal(prevNoCoords.estimatedTravelMinutes, null);
    assert.equal(prevNoCoords.estimatedTotalMinutes, null);
    assert.equal(prevNoCoords.distanceKm, null);
    assert.equal(prevNoCoords.etaBasis, "prep_only_no_user_coordinates");
  });

  it("enforces backend-issued second confirmation for orders above ₹2,000 while keeping <= ₹2,000 single-step", async () => {
    const hvUser = await registerUser({
      prefix: "hvorder",
      diet: "nonveg",
      budget: 10000,
    });
    const otherUser = await registerUser({
      prefix: "hvother",
      diet: "nonveg",
      budget: 10000,
    });

    // 1. High-value order: 9 x 250 = ₹2,250 (> ₹2,000)
    assert.equal((await addCartItem(hvUser.token, dishIds.nonveg, 9)).status, 200);
    const prevRes = await previewOrder(hvUser.token);
    assert.equal(prevRes.status, 200);
    const preview = (await prevRes.json()) as {
      confirmationId: string;
      subtotal: number;
      requiresSecondConfirmation: boolean;
    };
    assert.equal(preview.subtotal, 2250);
    assert.equal(preview.requiresSecondConfirmation, true);

    // Direct POST /orders without secondConfirmationId or with client boolean must fail
    const noSecondRes = await placeOrder(hvUser.token, preview.confirmationId, {
      confirmed: true,
    });
    assert.equal(noSecondRes.status, 409);
    assert.equal(
      ((await noSecondRes.json()) as { error: { code: string } }).error.code,
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
    );

    // Another user cannot request high-value confirmation for hvUser's preview
    const otherHvRes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherUser.token}`,
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    assert.equal(otherHvRes.status, 403);

    // Valid high-value confirmation issued for hvUser
    const hvConfRes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hvUser.token}`,
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    assert.equal(hvConfRes.status, 200);
    const hvConf = (await hvConfRes.json()) as { secondConfirmationId: string };
    assert.ok(hvConf.secondConfirmationId.startsWith("bb_hvconf_"));

    // Requesting a second high-value token for the same preview is rejected
    const dupHvConfRes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hvUser.token}`,
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    assert.equal(dupHvConfRes.status, 409);

    // Bogus secondConfirmationId is rejected with 403
    const bogusSecond = await placeOrder(hvUser.token, preview.confirmationId, {
      secondConfirmationId: "bb_hvconf_fake",
    });
    assert.equal(bogusSecond.status, 403);

    // Other user cannot place using hvUser's both tokens
    const crossPlace = await placeOrder(otherUser.token, preview.confirmationId, {
      secondConfirmationId: hvConf.secondConfirmationId,
    });
    assert.equal(crossPlace.status, 403);

    // Mutate cart -> invalidates both tokens (409 STALE_CONFIRMATION)
    assert.equal((await addCartItem(hvUser.token, dishIds.nonveg, 1)).status, 200);
    const stalePlace = await placeOrder(hvUser.token, preview.confirmationId, {
      secondConfirmationId: hvConf.secondConfirmationId,
    });
    assert.equal(stalePlace.status, 409);
    assert.equal(
      ((await stalePlace.json()) as { error: { code: string } }).error.code,
      "STALE_CONFIRMATION",
    );

    // Fresh preview -> expired confirmation is rejected (410)
    const prevExp = (await (await previewOrder(hvUser.token)).json()) as {
      confirmationId: string;
    };
    const hvExpConf = (await (
      await fetch(`${baseUrl}/orders/confirm-high-value`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${hvUser.token}`,
        },
        body: JSON.stringify({ confirmationId: prevExp.confirmationId }),
      })
    ).json()) as { secondConfirmationId: string };

    await prisma.orderConfirmation.update({
      where: { token: hashConfirmationToken(prevExp.confirmationId) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expPlace = await placeOrder(hvUser.token, prevExp.confirmationId, {
      secondConfirmationId: hvExpConf.secondConfirmationId,
    });
    assert.equal(expPlace.status, 410);
    assert.equal(
      ((await expPlace.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_EXPIRED",
    );

    // Fresh preview + valid secondConfirmationId -> succeeds (201), and reuse fails (409)
    const prevOk = (await (await previewOrder(hvUser.token)).json()) as {
      confirmationId: string;
    };
    const hvOkConf = (await (
      await fetch(`${baseUrl}/orders/confirm-high-value`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${hvUser.token}`,
        },
        body: JSON.stringify({ confirmationId: prevOk.confirmationId }),
      })
    ).json()) as { secondConfirmationId: string };

    const okPlace = await placeOrder(hvUser.token, prevOk.confirmationId, {
      secondConfirmationId: hvOkConf.secondConfirmationId,
    });
    assert.equal(okPlace.status, 201);
    assert.equal(((await okPlace.json()) as { status: string }).status, "PLACED");

    const reusePlace = await placeOrder(hvUser.token, prevOk.confirmationId, {
      secondConfirmationId: hvOkConf.secondConfirmationId,
    });
    assert.equal(reusePlace.status, 409);
    assert.equal(
      ((await reusePlace.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_ALREADY_USED",
    );

    // 2. Normal order <= ₹2,000 (8 x 250 = ₹2,000) works with single confirmation
    assert.equal((await addCartItem(hvUser.token, dishIds.nonveg, 8)).status, 200);
    const normalPrev = (await (await previewOrder(hvUser.token)).json()) as {
      confirmationId: string;
      subtotal: number;
      requiresSecondConfirmation: boolean;
    };
    assert.equal(normalPrev.subtotal, 2000);
    assert.equal(normalPrev.requiresSecondConfirmation, false);
    const normalPlace = await placeOrder(hvUser.token, normalPrev.confirmationId);
    assert.equal(normalPlace.status, 201);
  });

  it("lists authenticated user's order history with pagination, descending order, validation, and user isolation", async () => {
    const noAuth = await fetch(`${baseUrl}/orders`);
    assert.equal(noAuth.status, 401);

    const userA = await registerUser({ prefix: "histA", diet: "veg", budget: 1000 });
    const userB = await registerUser({ prefix: "histB", diet: "veg", budget: 1000 });

    // Place 2 orders for userA and 1 for userB
    assert.equal((await addCartItem(userA.token, dishIds.vegJain, 1)).status, 200);
    const p1 = (await (await previewOrder(userA.token)).json()) as { confirmationId: string };
    const o1 = (await (await placeOrder(userA.token, p1.confirmationId)).json()) as { id: string };

    assert.equal((await addCartItem(userA.token, dishIds.vegSecond, 1)).status, 200);
    const p2 = (await (await previewOrder(userA.token)).json()) as { confirmationId: string };
    const o2 = (await (await placeOrder(userA.token, p2.confirmationId)).json()) as { id: string };

    assert.equal((await addCartItem(userB.token, dishIds.vegJain, 1)).status, 200);
    const pb = (await (await previewOrder(userB.token)).json()) as { confirmationId: string };
    const ob = (await (await placeOrder(userB.token, pb.confirmationId)).json()) as { id: string };

    // Invalid pagination rejected with 400
    const badPage = await fetch(`${baseUrl}/orders?page=0`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(badPage.status, 400);

    const badLimit = await fetch(`${baseUrl}/orders?limit=100`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(badLimit.status, 400);

    // Page 1, limit 1 returns newest order (o2) and total 2
    const page1Res = await fetch(`${baseUrl}/orders?page=1&limit=1`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(page1Res.status, 200);
    const page1 = (await page1Res.json()) as {
      orders: Array<{ id: string; userId: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    assert.equal(page1.orders.length, 1);
    assert.equal(page1.orders[0]!.id, o2.id);
    assert.equal(page1.pagination.total, 2);
    assert.equal(page1.pagination.totalPages, 2);

    // Page 2 returns older order (o1) and never includes userB's order (ob)
    const page2Res = await fetch(`${baseUrl}/orders?page=2&limit=1`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(page2Res.status, 200);
    const page2 = (await page2Res.json()) as typeof page1;
    assert.equal(page2.orders.length, 1);
    assert.equal(page2.orders[0]!.id, o1.id);
    assert.notEqual(page2.orders[0]!.id, ob.id);
  });

  it("rejects cross-user high-value confirmation at POST /orders/confirm-high-value without consuming User A's preview", async () => {
    const userA = await registerUser({ prefix: "hvIdorA", diet: "nonveg", budget: 10000 });
    const userB = await registerUser({ prefix: "hvIdorB", diet: "nonveg", budget: 10000 });

    assert.equal((await addCartItem(userA.token, dishIds.nonveg, 9)).status, 200);
    const previewRes = await previewOrder(userA.token);
    assert.equal(previewRes.status, 200);
    const preview = (await previewRes.json()) as {
      confirmationId: string;
      subtotal: number;
      requiresSecondConfirmation: boolean;
    };
    assert.ok(preview.subtotal > 2000);
    assert.equal(preview.requiresSecondConfirmation, true);

    // User B attempts to confirm User A's high-value confirmationId
    const crossConfirm = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    assert.equal(crossConfirm.status, 403);
    assert.equal(
      ((await crossConfirm.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_FORBIDDEN",
    );

    // Verify User B created no orders
    const ordersBRes = await fetch(`${baseUrl}/orders`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(ordersBRes.status, 200);
    assert.equal(((await ordersBRes.json()) as { orders: unknown[] }).orders.length, 0);

    // Verify User A's preview remains valid and usable
    const confirmARes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    assert.equal(confirmARes.status, 200);
    const { secondConfirmationId } = (await confirmARes.json()) as {
      secondConfirmationId: string;
    };

    const placeARes = await placeOrder(userA.token, preview.confirmationId, {
      secondConfirmationId,
    });
    assert.equal(placeARes.status, 201);
    assert.equal(((await placeARes.json()) as { status: string }).status, "PLACED");
  });

  it("rejects cancellation for non-cancellable statuses (preparing, delivered) without mutating status", async () => {
    const user = await registerUser({ prefix: "noncancel", diet: "veg", budget: 1000 });
    assert.equal((await addCartItem(user.token, dishIds.vegJain, 1)).status, 200);
    const prev = (await (await previewOrder(user.token)).json()) as { confirmationId: string };
    const placeRes = await placeOrder(user.token, prev.confirmationId);
    assert.equal(placeRes.status, 201);
    const order = (await placeRes.json()) as { id: string };

    for (const status of ["preparing", "delivered"] as const) {
      await prisma.order.update({
        where: { id: order.id },
        data: { status },
      });

      const cancelRes = await fetch(`${baseUrl}/orders/${order.id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}` },
      });
      assert.equal(cancelRes.status, 409);
      assert.equal(
        ((await cancelRes.json()) as { error: { code: string } }).error.code,
        "ORDER_CANNOT_BE_CANCELLED",
      );

      const persisted = await prisma.order.findUnique({
        where: { id: order.id },
        select: { status: true },
      });
      assert.equal(persisted?.status, status);
    }
  });

  it("handles concurrent cancellation requests atomically with one success and one 409 conflict", async () => {
    const user = await registerUser({ prefix: "conccancel", diet: "veg", budget: 1000 });
    assert.equal((await addCartItem(user.token, dishIds.vegJain, 1)).status, 200);
    const prev = (await (await previewOrder(user.token)).json()) as { confirmationId: string };
    const placeRes = await placeOrder(user.token, prev.confirmationId);
    assert.equal(placeRes.status, 201);
    const order = (await placeRes.json()) as { id: string };

    const [c1, c2] = await Promise.all([
      fetch(`${baseUrl}/orders/${order.id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}` },
      }),
      fetch(`${baseUrl}/orders/${order.id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}` },
      }),
    ]);

    const sorted = [c1, c2].sort((a, b) => a.status - b.status);
    assert.equal(sorted[0]!.status, 200);
    assert.equal(sorted[1]!.status, 409);

    const okBody = (await sorted[0]!.json()) as { status: string };
    assert.equal(okBody.status, "cancelled");

    const conflictBody = (await sorted[1]!.json()) as { error: { code: string } };
    assert.ok(
      ["ORDER_ALREADY_CANCELLED", "ORDER_CANNOT_BE_CANCELLED"].includes(conflictBody.error.code),
      `Unexpected conflict code: ${conflictBody.error.code}`,
    );

    const persisted = await prisma.order.findUnique({
      where: { id: order.id },
      select: { status: true },
    });
    assert.equal(persisted?.status, "cancelled");
  });

  it("returns 404 ORDER_NOT_FOUND for unknown order UUIDs on GET and POST cancel", async () => {
    const user = await registerUser({ prefix: "order404", diet: "veg", budget: 1000 });
    const missingOrderId = randomUUID();

    const getRes = await fetch(`${baseUrl}/orders/${missingOrderId}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(getRes.status, 404);
    assert.equal(
      ((await getRes.json()) as { error: { code: string } }).error.code,
      "ORDER_NOT_FOUND",
    );

    const cancelRes = await fetch(`${baseUrl}/orders/${missingOrderId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(cancelRes.status, 404);
    assert.equal(
      ((await cancelRes.json()) as { error: { code: string } }).error.code,
      "ORDER_NOT_FOUND",
    );
  });

  it("enforces high-value confirmation edge cases (<= 2000, duplicate confirm, invalid second token, expired, stale cart)", async () => {
    const user = await registerUser({ prefix: "hvedge", diet: "nonveg", budget: 10000 });

    // 1. <= ₹2,000 preview rejected at /orders/confirm-high-value with 400 HIGH_VALUE_CONFIRMATION_NOT_REQUIRED
    assert.equal((await addCartItem(user.token, dishIds.vegJain, 1)).status, 200);
    const lowPrev = (await (await previewOrder(user.token)).json()) as { confirmationId: string };
    const lowHvRes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ confirmationId: lowPrev.confirmationId }),
    });
    assert.equal(lowHvRes.status, 400);
    assert.equal(
      ((await lowHvRes.json()) as { error: { code: string } }).error.code,
      "HIGH_VALUE_CONFIRMATION_NOT_REQUIRED",
    );

    // 2. > ₹2,000 preview: repeat confirm-high-value returns 409 HIGH_VALUE_ALREADY_CONFIRMED
    assert.equal((await addCartItem(user.token, dishIds.nonveg, 9)).status, 200);
    const hvPrev1 = (await (await previewOrder(user.token)).json()) as { confirmationId: string };

    const firstConfirm = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ confirmationId: hvPrev1.confirmationId }),
    });
    assert.equal(firstConfirm.status, 200);

    const repeatConfirm = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ confirmationId: hvPrev1.confirmationId }),
    });
    assert.equal(repeatConfirm.status, 409);
    assert.equal(
      ((await repeatConfirm.json()) as { error: { code: string } }).error.code,
      "HIGH_VALUE_ALREADY_CONFIRMED",
    );

    // 3. Invalid secondConfirmationId at POST /orders returns 403 INVALID_HIGH_VALUE_CONFIRMATION
    const invalidSecondRes = await placeOrder(user.token, hvPrev1.confirmationId, {
      secondConfirmationId: "bb_hvconf_forged_invalid_token",
    });
    assert.equal(invalidSecondRes.status, 403);
    assert.equal(
      ((await invalidSecondRes.json()) as { error: { code: string } }).error.code,
      "INVALID_HIGH_VALUE_CONFIRMATION",
    );

    // 4. Mutate cart after preview -> /orders/confirm-high-value returns 409 STALE_CONFIRMATION
    assert.equal((await addCartItem(user.token, dishIds.nonveg, 1)).status, 200);
    const hvPrev2 = (await (await previewOrder(user.token)).json()) as { confirmationId: string };
    assert.equal((await addCartItem(user.token, dishIds.nonveg, 1)).status, 200);
    const staleHvRes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ confirmationId: hvPrev2.confirmationId }),
    });
    assert.equal(staleHvRes.status, 409);
    assert.equal(
      ((await staleHvRes.json()) as { error: { code: string } }).error.code,
      "STALE_CONFIRMATION",
    );

    // 5. Expired preview -> /orders/confirm-high-value returns 410 CONFIRMATION_EXPIRED
    const hvPrev3 = (await (await previewOrder(user.token)).json()) as { confirmationId: string };
    await prisma.orderConfirmation.update({
      where: { token: hashConfirmationToken(hvPrev3.confirmationId) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredHvRes = await fetch(`${baseUrl}/orders/confirm-high-value`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ confirmationId: hvPrev3.confirmationId }),
    });
    assert.equal(expiredHvRes.status, 410);
    assert.equal(
      ((await expiredHvRes.json()) as { error: { code: string } }).error.code,
      "CONFIRMATION_EXPIRED",
    );
  });

  it("handles concurrent POST /orders/confirm-high-value requests atomically with one 200 and one 409", async () => {
    const user = await registerUser({ prefix: "conchv", diet: "nonveg", budget: 10000 });
    assert.equal((await addCartItem(user.token, dishIds.nonveg, 9)).status, 200);

    const prevRes = await previewOrder(user.token);
    assert.equal(prevRes.status, 200);
    const prev = (await prevRes.json()) as { confirmationId: string; subtotal: number };
    assert.ok(prev.subtotal > 2000);

    const sendHvConfirm = () =>
      fetch(`${baseUrl}/orders/confirm-high-value`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ confirmationId: prev.confirmationId }),
      });

    const [r1, r2] = await Promise.all([sendHvConfirm(), sendHvConfirm()]);
    const sorted = [r1, r2].sort((a, b) => a.status - b.status);
    assert.equal(sorted[0]!.status, 200);
    assert.equal(sorted[1]!.status, 409);

    const okBody = (await sorted[0]!.json()) as { secondConfirmationId: string };
    assert.ok(okBody.secondConfirmationId.startsWith("bb_hvconf_"));

    const conflictBody = (await sorted[1]!.json()) as { error: { code: string } };
    assert.equal(conflictBody.error.code, "HIGH_VALUE_ALREADY_CONFIRMED");

    const persisted = await prisma.orderConfirmation.findUnique({
      where: { token: hashConfirmationToken(prev.confirmationId) },
      select: { secondTokenHash: true, secondConfirmedAt: true },
    });
    assert.ok(persisted);
    assert.equal(persisted.secondTokenHash, hashConfirmationToken(okBody.secondConfirmationId));
    assert.ok(persisted.secondConfirmedAt !== null);
  });
});
