import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createPrismaClient } from "@bitebridge/db";
import { MAX_CART_ITEM_QUANTITY } from "@bitebridge/shared";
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

const restOpenAId = `CRO1_${suffix}`;
const restOpenBId = `CRO2_${suffix}`;
const restClosedId = `CRC1_${suffix}`;

const dishIds = {
  aVegJain: `CD01_${suffix}`,
  aVegNonJainPeanut: `CD02_${suffix}`,
  aNonveg: `CD03_${suffix}`,
  aVegSecond: `CD04_${suffix}`,
  bVegJain: `CD05_${suffix}`,
  closedVeg: `CD06_${suffix}`,
};

async function registerUser(opts: {
  prefix: string;
  diet: "veg" | "jain" | "nonveg";
  allergens?: string[];
  budget?: number;
}): Promise<{ token: string; userId: string }> {
  const email = `${opts.prefix}.${randomUUID()}@bitebridge.test`.toLowerCase();
  createdEmails.push(email);

  const res = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: `Cart ${opts.prefix}`,
      email,
      password: "StrongPassword123!",
      city: "Bengaluru",
      diet: opts.diet,
      allergens: opts.allergens ?? [],
      ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
    }),
  });

  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id };
}

before(async () => {
  await prisma.restaurant.createMany({
    data: [
      {
        id: restOpenAId,
        name: `Cart Kitchen A ${suffix}`,
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Open restaurant A.",
        lat: 12.9716,
        lng: 77.5946,
        rating: 4.5,
        openHours: "10:00-23:00",
        isOpen: true,
        priceBand: 2,
      },
      {
        id: restOpenBId,
        name: `Cart Kitchen B ${suffix}`,
        city: "Bengaluru",
        cuisine: "North Indian",
        description: "Open restaurant B.",
        lat: 12.975,
        lng: 77.599,
        rating: 4.2,
        openHours: "10:00-23:00",
        isOpen: true,
        priceBand: 2,
      },
      {
        id: restClosedId,
        name: `Cart Kitchen Closed ${suffix}`,
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Closed restaurant.",
        lat: 12.9716,
        lng: 77.5946,
        rating: 4.7,
        openHours: "10:00-23:00",
        isOpen: false,
        priceBand: 2,
      },
    ],
  });

  await prisma.dish.createMany({
    data: [
      {
        id: dishIds.aVegJain,
        restaurantId: restOpenAId,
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
        id: dishIds.aVegNonJainPeanut,
        restaurantId: restOpenAId,
        name: "Peanut Chutney Dosa",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 2,
        allergens: ["peanut"],
        price: 140,
        prepMinutes: 15,
        rating: 4.3,
      },
      {
        id: dishIds.aNonveg,
        restaurantId: restOpenAId,
        name: "Chicken Biryani",
        vegType: "nonveg",
        jainFriendly: false,
        spiceLevel: 3,
        allergens: [],
        price: 280,
        prepMinutes: 25,
        rating: 4.6,
      },
      {
        id: dishIds.aVegSecond,
        restaurantId: restOpenAId,
        name: "Jain Pongal",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 1,
        allergens: [],
        price: 150,
        prepMinutes: 15,
        rating: 4.4,
      },
      {
        id: dishIds.bVegJain,
        restaurantId: restOpenBId,
        name: "Paneer Tikka",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 2,
        allergens: ["dairy"],
        price: 220,
        prepMinutes: 20,
        rating: 4.5,
      },
      {
        id: dishIds.closedVeg,
        restaurantId: restClosedId,
        name: "Closed Dosa",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 1,
        allergens: [],
        price: 100,
        prepMinutes: 15,
        rating: 4.6,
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
      await prisma.user.deleteMany({
        where: { email: { in: createdEmails } },
      });
    }
    await prisma.restaurant.deleteMany({
      where: { id: { in: [restOpenAId, restOpenBId, restClosedId] } },
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    });
    await prisma.$disconnect();
  }
});

describe("BiteBridge Commerce API — Cart Management", () => {
  it("rejects unauthenticated requests to all cart endpoints with 401", async () => {
    const [getRes, postRes, patchRes, delItemRes, delCartRes] = await Promise.all([
      fetch(`${baseUrl}/cart`),
      fetch(`${baseUrl}/cart/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 1 }),
      }),
      fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: 2 }),
      }),
      fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, { method: "DELETE" }),
      fetch(`${baseUrl}/cart`, { method: "DELETE" }),
    ]);

    assert.equal(getRes.status, 401);
    assert.equal(postRes.status, 401);
    assert.equal(patchRes.status, 401);
    assert.equal(delItemRes.status, 401);
    assert.equal(delCartRes.status, 401);
  });

  it("supports full cart lifecycle: empty cart, add, increment, view, update, remove item, clear, and version increments", async () => {
    const { token } = await registerUser({
      prefix: "lifecycle",
      diet: "veg",
      budget: 1000,
    });

    // Empty cart initially
    const emptyRes = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(emptyRes.status, 200);
    const emptyCart = (await emptyRes.json()) as {
      id: string | null;
      restaurantId: string | null;
      restaurant: unknown;
      version: number;
      items: unknown[];
      subtotal: number;
      totalItems: number;
    };
    assert.equal(emptyCart.id, null);
    assert.equal(emptyCart.restaurantId, null);
    assert.equal(emptyCart.restaurant, null);
    assert.equal(emptyCart.version, 0);
    assert.deepEqual(emptyCart.items, []);
    assert.equal(emptyCart.subtotal, 0);
    assert.equal(emptyCart.totalItems, 0);

    // Add dish (client-supplied fake unitPrice/restaurantId must be ignored)
    const addRes1 = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        dishId: dishIds.aVegJain,
        quantity: 2,
        unitPrice: 1,
        restaurantId: restOpenBId,
      }),
    });
    assert.equal(addRes1.status, 200);
    const cart1 = (await addRes1.json()) as {
      id: string;
      restaurantId: string;
      restaurant: { id: string; name: string };
      version: number;
      items: Array<{
        dishId: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
        dish: { id: string; name: string };
      }>;
      subtotal: number;
      totalItems: number;
    };
    assert.ok(cart1.id);
    assert.equal(cart1.restaurantId, restOpenAId);
    assert.equal(cart1.restaurant.id, restOpenAId);
    assert.equal(cart1.version, 1);
    assert.equal(cart1.items.length, 1);
    assert.equal(cart1.items[0]!.quantity, 2);
    assert.equal(cart1.items[0]!.unitPrice, 120);
    assert.equal(cart1.items[0]!.lineTotal, 240);
    assert.equal(cart1.subtotal, 240);
    assert.equal(cart1.totalItems, 2);

    // Add same dish again -> increases quantity and increments version
    const addRes2 = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 1 }),
    });
    assert.equal(addRes2.status, 200);
    const cart2 = (await addRes2.json()) as typeof cart1;
    assert.equal(cart2.version, 2);
    assert.equal(cart2.items[0]!.quantity, 3);
    assert.equal(cart2.items[0]!.lineTotal, 360);
    assert.equal(cart2.subtotal, 360);
    assert.equal(cart2.totalItems, 3);

    // Add second dish from same restaurant
    const addSecond = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegSecond, quantity: 1 }),
    });
    assert.equal(addSecond.status, 200);
    const cart3 = (await addSecond.json()) as typeof cart1;
    assert.equal(cart3.version, 3);
    assert.equal(cart3.items.length, 2);
    assert.equal(cart3.subtotal, 510);
    assert.equal(cart3.totalItems, 4);

    // View cart
    const viewRes = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(viewRes.status, 200);
    const viewed = (await viewRes.json()) as typeof cart1;
    assert.equal(viewed.version, 3);
    assert.equal(viewed.subtotal, 510);

    // Update quantity via PATCH
    const patchRes = await fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ quantity: 1 }),
    });
    assert.equal(patchRes.status, 200);
    const cart4 = (await patchRes.json()) as typeof cart1;
    assert.equal(cart4.version, 4);
    assert.equal(cart4.subtotal, 270);
    assert.equal(cart4.totalItems, 2);

    // Remove one item via DELETE /cart/items/:dishId
    const delItemRes = await fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delItemRes.status, 200);
    const cart5 = (await delItemRes.json()) as typeof cart1;
    assert.equal(cart5.version, 5);
    assert.equal(cart5.items.length, 1);
    assert.equal(cart5.items[0]!.dishId, dishIds.aVegSecond);
    assert.equal(cart5.subtotal, 150);
    assert.equal(cart5.totalItems, 1);

    // Clear entire cart via DELETE /cart
    const clearRes = await fetch(`${baseUrl}/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(clearRes.status, 200);
    const cleared = (await clearRes.json()) as typeof emptyCart;
    assert.equal(cleared.version, 6);
    assert.equal(cleared.restaurantId, null);
    assert.deepEqual(cleared.items, []);
    assert.equal(cleared.subtotal, 0);
    assert.equal(cleared.totalItems, 0);
  });

  it("rejects invalid quantities, unknown dishes, missing cart items, closed restaurants, and different restaurant conflicts", async () => {
    const { token } = await registerUser({
      prefix: "errors",
      diet: "nonveg",
    });

    const badQty = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 0 }),
    });
    assert.equal(badQty.status, 400);

    const tooMany = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: MAX_CART_ITEM_QUANTITY + 1 }),
    });
    assert.equal(tooMany.status, 400);

    const unknownDish = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: "D_UNKNOWN_999", quantity: 1 }),
    });
    assert.equal(unknownDish.status, 404);

    const closedDish = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.closedVeg, quantity: 1 }),
    });
    assert.equal(closedDish.status, 409);
    const closedBody = (await closedDish.json()) as { error: { code: string } };
    assert.equal(closedBody.error.code, "RESTAURANT_CLOSED");

    // Add valid item from Restaurant A
    const addA = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 1 }),
    });
    assert.equal(addA.status, 200);

    // Attempt to add item from Restaurant B -> 409 DIFFERENT_RESTAURANT_CONFLICT
    const addB = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: dishIds.bVegJain, quantity: 1 }),
    });
    assert.equal(addB.status, 409);
    const conflictBody = (await addB.json()) as { error: { code: string } };
    assert.equal(conflictBody.error.code, "DIFFERENT_RESTAURANT_CONFLICT");

    // Verify existing cart item is intact
    const cartRes = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const cartBody = (await cartRes.json()) as {
      items: Array<{ dishId: string }>;
    };
    assert.equal(cartBody.items.length, 1);
    assert.equal(cartBody.items[0]!.dishId, dishIds.aVegJain);

    // Missing cart item on PATCH / DELETE -> 404
    const missingPatch = await fetch(`${baseUrl}/cart/items/${dishIds.bVegJain}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ quantity: 2 }),
    });
    assert.equal(missingPatch.status, 404);

    const missingDelete = await fetch(`${baseUrl}/cart/items/${dishIds.bVegJain}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(missingDelete.status, 404);
  });

  it("enforces saved veg, jain, allergen, and budget restrictions on cart operations", async () => {
    // Veg user with peanut allergen & 200 budget
    const vegUser = await registerUser({
      prefix: "vegcart",
      diet: "veg",
      allergens: ["peanut"],
      budget: 200,
    });

    const nonvegRes = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${vegUser.token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aNonveg, quantity: 1 }),
    });
    assert.equal(nonvegRes.status, 422);
    assert.equal(((await nonvegRes.json()) as { error: { code: string } }).error.code, "DIETARY_RESTRICTION");

    const peanutRes = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${vegUser.token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegNonJainPeanut, quantity: 1 }),
    });
    assert.equal(peanutRes.status, 422);
    assert.equal(((await peanutRes.json()) as { error: { code: string } }).error.code, "ALLERGEN_RESTRICTION");

    // 120 * 1 = 120 <= 200 (allowed)
    const okRes = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${vegUser.token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 1 }),
    });
    assert.equal(okRes.status, 200);

    // Increasing quantity to 2 -> 240 > 200 (rejected)
    const overBudgetRes = await fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${vegUser.token}`,
      },
      body: JSON.stringify({ quantity: 2 }),
    });
    assert.equal(overBudgetRes.status, 422);
    assert.equal(((await overBudgetRes.json()) as { error: { code: string } }).error.code, "BUDGET_EXCEEDED");

    // Jain user cannot add non-Jain veg dish
    const jainUser = await registerUser({
      prefix: "jaincart",
      diet: "jain",
    });
    const nonJainRes = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jainUser.token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegNonJainPeanut, quantity: 1 }),
    });
    assert.equal(nonJainRes.status, 422);
    assert.equal(((await nonJainRes.json()) as { error: { code: string } }).error.code, "DIETARY_RESTRICTION");
  });

  it("isolates carts between users and prevents silent overwrites under concurrent updates", async () => {
    const userA = await registerUser({ prefix: "isoA", diet: "veg" });
    const userB = await registerUser({ prefix: "isoB", diet: "veg" });

    // User A adds an item
    const addA = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 1 }),
    });
    assert.equal(addA.status, 200);

    // User B still sees an empty cart and cannot update/delete User A's item
    const getB = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(getB.status, 200);
    assert.equal(((await getB.json()) as { items: unknown[] }).items.length, 0);

    const patchB = await fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ quantity: 5 }),
    });
    assert.equal(patchB.status, 404);

    // Concurrent modifications on User A's cart: neither silently overwrites
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({ quantity: 3 }),
      }),
      fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({ quantity: 4 }),
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    // Either both serialized cleanly (200, 200) or one conflicted with 409 CART_CONFLICT
    assert.ok(
      (statuses[0] === 200 && statuses[1] === 200) ||
        (statuses[0] === 200 && statuses[1] === 409),
      `Unexpected concurrent statuses: ${statuses.join(", ")}`,
    );

    const finalA = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const finalCart = (await finalA.json()) as {
      version: number;
      items: Array<{ quantity: number }>;
    };
    const expectedVersion = statuses[1] === 200 ? 3 : 2;
    assert.equal(finalCart.version, expectedVersion);
    assert.ok([3, 4].includes(finalCart.items[0]!.quantity));

    // Regression: concurrent first-time cart adds across DIFFERENT users must not trigger 409 conflicts
    const userC = await registerUser({ prefix: "isoC", diet: "veg" });
    const userD = await registerUser({ prefix: "isoD", diet: "veg" });
    const [addC, addD] = await Promise.all([
      fetch(`${baseUrl}/cart/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userC.token}`,
        },
        body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 1 }),
      }),
      fetch(`${baseUrl}/cart/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userD.token}`,
        },
        body: JSON.stringify({ dishId: dishIds.aVegSecond, quantity: 1 }),
      }),
    ]);
    assert.equal(addC.status, 200);
    assert.equal(addD.status, 200);
  });

  it("enforces cross-user isolation on cart item PATCH and DELETE without mutating User A's cart", async () => {
    const userA = await registerUser({ prefix: "cartIdorA", diet: "veg" });
    const userB = await registerUser({ prefix: "cartIdorB", diet: "veg" });

    const addA = await fetch(`${baseUrl}/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ dishId: dishIds.aVegJain, quantity: 2 }),
    });
    assert.equal(addA.status, 200);

    const patchB = await fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ quantity: 5 }),
    });
    assert.equal(patchB.status, 404);
    assert.equal(
      ((await patchB.json()) as { error: { code: string } }).error.code,
      "CART_ITEM_NOT_FOUND",
    );

    const deleteB = await fetch(`${baseUrl}/cart/items/${dishIds.aVegJain}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(deleteB.status, 404);
    assert.equal(
      ((await deleteB.json()) as { error: { code: string } }).error.code,
      "CART_ITEM_NOT_FOUND",
    );

    const getA = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(getA.status, 200);
    const cartA = (await getA.json()) as {
      version: number;
      items: Array<{ dishId: string; quantity: number }>;
    };
    assert.equal(cartA.version, 1);
    assert.equal(cartA.items.length, 1);
    assert.equal(cartA.items[0]!.dishId, dishIds.aVegJain);
    assert.equal(cartA.items[0]!.quantity, 2);

    const getB = await fetch(`${baseUrl}/cart`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(getB.status, 200);
    assert.equal(((await getB.json()) as { items: unknown[] }).items.length, 0);
  });
});
