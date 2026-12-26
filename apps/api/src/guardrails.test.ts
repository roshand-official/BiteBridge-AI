import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildMenuDishWhere,
  buildRestaurantSearchWhere,
  checkDishCartEligibility,
  isDishEligibleForProfile,
  resolveEffectiveMenuConstraints,
  validateCartForOrder,
} from "@bitebridge/core";
import {
  computeCartSnapshotHash,
  generateConfirmationToken,
  hashConfirmationToken,
} from "./utils/confirmation.js";
import {
  AddCartItemRequestSchema,
  MAX_CART_ITEM_QUANTITY,
  PlaceOrderRequestSchema,
  RestaurantMenuQuerySchema,
  RestaurantSearchQuerySchema,
  UpdateCartItemRequestSchema,
} from "@bitebridge/shared";

describe("Task 2 Guardrails & Query Validation (Unit)", () => {
  it("always enforces isOpen=true in restaurant search where clause", () => {
    const query = RestaurantSearchQuerySchema.parse({
      city: "Bengaluru",
      cuisine: "South Indian",
      minRating: "4.0",
      priceBand: "2",
      name: "Dosa",
      page: "1",
      limit: "10",
    });

    const where = buildRestaurantSearchWhere(query);
    assert.equal(where.isOpen, true);
    assert.equal(where.city, "Bengaluru");
    assert.deepEqual(where.cuisine, { contains: "South Indian", mode: "insensitive" });
    assert.deepEqual(where.rating, { gte: 4 });
    assert.equal(where.priceBand, 2);
    assert.deepEqual(where.name, { contains: "Dosa", mode: "insensitive" });
  });

  it("enforces veg and jain profile restrictions even when client requests nonveg or jainFriendly=false", () => {
    const vegQuery = RestaurantMenuQuerySchema.parse({ vegType: "nonveg" });
    const vegConstraints = resolveEffectiveMenuConstraints(
      { diet: "veg", allergens: ["peanut"], budget: 300 },
      vegQuery,
    );
    assert.equal(vegConstraints.impossible, true);
    assert.deepEqual(vegConstraints.allowedVegTypes, []);
    assert.deepEqual(vegConstraints.excludedAllergens, ["peanut"]);
    assert.equal(vegConstraints.effectiveMaxPrice, 300);

    const jainQuery = RestaurantMenuQuerySchema.parse({ jainFriendly: "false" });
    const jainConstraints = resolveEffectiveMenuConstraints(
      { diet: "jain", allergens: [], budget: null },
      jainQuery,
    );
    assert.equal(jainConstraints.impossible, true);
    assert.equal(jainConstraints.requireJainFriendly, true);
  });

  it("enforces saved budget ceiling even when client asks for higher maxPrice", () => {
    const query = RestaurantMenuQuerySchema.parse({ maxPrice: "900" });
    const { where, constraints } = buildMenuDishWhere(
      "R001",
      { diet: "nonveg", allergens: ["dairy", "soy"], budget: 250 },
      query,
    );

    assert.equal(constraints.impossible, false);
    assert.equal(constraints.effectiveMaxPrice, 250);
    assert.deepEqual(where.price, { lte: 250 });
    assert.deepEqual(where.NOT, { allergens: { hasSome: ["dairy", "soy"] } });
  });

  it("evaluates single dish eligibility accurately across diet, jain, allergen, and budget", () => {
    const jainProfile = { diet: "jain" as const, allergens: ["peanut"], budget: 200 };

    assert.equal(
      isDishEligibleForProfile(
        { vegType: "veg", jainFriendly: true, allergens: [], price: 180 },
        jainProfile,
      ),
      true,
    );
    assert.equal(
      isDishEligibleForProfile(
        { vegType: "veg", jainFriendly: false, allergens: [], price: 180 },
        jainProfile,
      ),
      false,
    );
    assert.equal(
      isDishEligibleForProfile(
        { vegType: "veg", jainFriendly: true, allergens: ["peanut"], price: 180 },
        jainProfile,
      ),
      false,
    );
    assert.equal(
      isDishEligibleForProfile(
        { vegType: "veg", jainFriendly: true, allergens: [], price: 220 },
        jainProfile,
      ),
      false,
    );
  });

  it("rejects invalid search and menu query parameters", () => {
    assert.equal(RestaurantSearchQuerySchema.safeParse({ city: "Atlantis" }).success, false);
    assert.equal(RestaurantSearchQuerySchema.safeParse({ minRating: "abc" }).success, false);
    assert.equal(RestaurantSearchQuerySchema.safeParse({ minRating: "6" }).success, false);
    assert.equal(RestaurantSearchQuerySchema.safeParse({ priceBand: "0" }).success, false);
    assert.equal(RestaurantSearchQuerySchema.safeParse({ limit: "500" }).success, false);
    assert.equal(RestaurantSearchQuerySchema.safeParse({ page: "0" }).success, false);

    assert.equal(RestaurantMenuQuerySchema.safeParse({ vegType: "vegan" }).success, false);
    assert.equal(RestaurantMenuQuerySchema.safeParse({ jainFriendly: "maybe" }).success, false);
    assert.equal(RestaurantMenuQuerySchema.safeParse({ maxPrice: "-10" }).success, false);
    assert.equal(RestaurantMenuQuerySchema.safeParse({ spiceLevel: "9" }).success, false);
  });

  it("validates cart item schemas and cart eligibility guardrails", () => {
    assert.equal(AddCartItemRequestSchema.safeParse({ dishId: "D0001", quantity: 2 }).success, true);
    assert.equal(AddCartItemRequestSchema.safeParse({ dishId: "", quantity: 1 }).success, false);
    assert.equal(AddCartItemRequestSchema.safeParse({ dishId: "D0001", quantity: 0 }).success, false);
    assert.equal(
      AddCartItemRequestSchema.safeParse({ dishId: "D0001", quantity: MAX_CART_ITEM_QUANTITY + 1 }).success,
      false,
    );
    assert.equal(UpdateCartItemRequestSchema.safeParse({ quantity: 1.5 }).success, false);

    const vegProfile = { diet: "veg" as const, allergens: ["peanut"], budget: 300 };
    assert.deepEqual(
      checkDishCartEligibility(
        { vegType: "nonveg", jainFriendly: false, allergens: [], price: 150 },
        vegProfile,
        150,
      ).ok,
      false,
    );
    assert.deepEqual(
      checkDishCartEligibility(
        { vegType: "veg", jainFriendly: true, allergens: ["peanut"], price: 150 },
        vegProfile,
        150,
      ),
      {
        ok: false,
        code: "ALLERGEN_RESTRICTION",
        message: "Dish contains allergen(s) excluded by your profile: peanut",
      },
    );
    assert.deepEqual(
      checkDishCartEligibility(
        { vegType: "veg", jainFriendly: true, allergens: [], price: 160 },
        vegProfile,
        320,
      ),
      {
        ok: false,
        code: "BUDGET_EXCEEDED",
        message: "Cart subtotal (₹320) exceeds your saved budget of ₹300",
      },
    );
  });

  it("generates hashed confirmation tokens and deterministic order snapshot hashes", () => {
    const { rawToken, tokenHash } = generateConfirmationToken();
    assert.ok(rawToken.startsWith("bb_conf_"));
    assert.notEqual(rawToken, tokenHash);
    assert.equal(hashConfirmationToken(rawToken), tokenHash);
    assert.equal(tokenHash.length, 64);

    const hashA = computeCartSnapshotHash(
      "R001",
      [
        { dishId: "D0002", dishName: "B", quantity: 1, unitPrice: 100 },
        { dishId: "D0001", dishName: "A", quantity: 2, unitPrice: 150 },
      ],
      400,
    );
    const hashB = computeCartSnapshotHash(
      "R001",
      [
        { dishId: "D0001", dishName: "A", quantity: 2, unitPrice: 150 },
        { dishId: "D0002", dishName: "B", quantity: 1, unitPrice: 100 },
      ],
      400,
    );
    assert.equal(hashA, hashB);

    const hashChangedPrice = computeCartSnapshotHash(
      "R001",
      [
        { dishId: "D0001", dishName: "A", quantity: 2, unitPrice: 160 },
        { dishId: "D0002", dishName: "B", quantity: 1, unitPrice: 100 },
      ],
      420,
    );
    assert.notEqual(hashA, hashChangedPrice);

    assert.equal(PlaceOrderRequestSchema.safeParse({ confirmationId: rawToken }).success, true);
    assert.equal(PlaceOrderRequestSchema.safeParse({ confirmationId: "" }).success, false);

    const emptyValidation = validateCartForOrder({
      restaurant: null,
      items: [],
      profile: { diet: "veg", allergens: [], budget: null },
    });
    assert.equal(emptyValidation.ok, false);
  });
});
