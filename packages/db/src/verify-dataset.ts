import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DishSchema, RestaurantSchema } from "@bitebridge/shared";
import { z } from "zod";
import { importDataset, resolveDefaultDatasetDir } from "./import-dataset.js";
import { createPrismaClient } from "./index.js";
import { resolveDbTestUrl } from "./test-env.js";

const testDatabaseUrl = resolveDbTestUrl();
const prisma = createPrismaClient({ databaseUrl: testDatabaseUrl });
const datasetDir = resolveDefaultDatasetDir();

after(async () => {
  await prisma.$disconnect();
});

describe("BiteBridge AI Dataset Import Verification", () => {
  it("imports all 120 restaurants with preserved IDs", async () => {
    const raw = await readFile(path.join(datasetDir, "restaurants.json"), "utf-8");
    const expected = z.array(RestaurantSchema).parse(JSON.parse(raw));

    const dbRestaurants = await prisma.restaurant.findMany({ orderBy: { id: "asc" } });
    assert.equal(dbRestaurants.length, 120);
    assert.deepEqual(
      dbRestaurants.map((r) => r.id),
      expected.map((r) => r.id).sort(),
    );
  });

  it("imports all 3,000 dishes with preserved IDs and no orphan dishes", async () => {
    const raw = await readFile(path.join(datasetDir, "dishes.json"), "utf-8");
    const expected = z.array(DishSchema).parse(JSON.parse(raw));

    const dbDishes = await prisma.dish.findMany({ orderBy: { id: "asc" } });
    assert.equal(dbDishes.length, 3000);
    assert.deepEqual(
      dbDishes.map((d) => d.id),
      expected.map((d) => d.id).sort(),
    );

    const orphanCount = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM dishes d
      LEFT JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.id IS NULL
    `;
    assert.equal(Number(orphanCount[0]?.count ?? 0n), 0);
  });

  it("preserves duplicate dish names within the same restaurant", async () => {
    const duplicateGroups = await prisma.$queryRaw<Array<{ restaurant_id: string; name: string; cnt: bigint }>>`
      SELECT restaurant_id, name, COUNT(*)::bigint AS cnt
      FROM dishes
      GROUP BY restaurant_id, name
      HAVING COUNT(*) > 1
    `;
    assert.equal(duplicateGroups.length, 739);
  });

  it("preserves dietary classifications, spice levels 0-5, and allergens", async () => {
    const raw = await readFile(path.join(datasetDir, "dishes.json"), "utf-8");
    const expected = z.array(DishSchema).parse(JSON.parse(raw));
    const expectedById = new Map(expected.map((d) => [d.id, d]));

    const dbDishes = await prisma.dish.findMany();
    let vegCount = 0;
    let eggCount = 0;
    let nonvegCount = 0;
    let jainCount = 0;
    let spiceZeroCount = 0;

    for (const d of dbDishes) {
      const src = expectedById.get(d.id);
      assert.ok(src, `Missing source dish for ${d.id}`);
      assert.equal(d.vegType, src.veg_type);
      assert.equal(d.jainFriendly, src.jain_friendly);
      assert.equal(d.spiceLevel, src.spice_level);
      assert.deepEqual([...d.allergens].sort(), [...src.allergens].sort());

      if (d.vegType === "veg") vegCount++;
      if (d.vegType === "egg") eggCount++;
      if (d.vegType === "nonveg") nonvegCount++;
      if (d.jainFriendly) jainCount++;
      if (d.spiceLevel === 0) spiceZeroCount++;
    }

    assert.equal(vegCount, 2032);
    assert.equal(eggCount, 193);
    assert.equal(nonvegCount, 775);
    assert.equal(jainCount, 768);
    assert.equal(spiceZeroCount, 430);
  });

  it("is idempotent: repeated imports do not create duplicates", async () => {
    const result = await importDataset(prisma, datasetDir);
    assert.equal(result.restaurantsUpserted, 120);
    assert.equal(result.dishesUpserted, 3000);

    const [restaurantCount, dishCount] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
    ]);
    assert.equal(restaurantCount, 120);
    assert.equal(dishCount, 3000);
  });
});
