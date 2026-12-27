import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { importDataset, resolveDefaultDatasetDir } from "./import-dataset.js";
import type { PrismaClient } from "./index.js";

describe("importDataset (unit)", () => {
  it("inserts restaurants before dishes in skipDuplicates batches without interactive transactions", async () => {
    const callOrder: string[] = [];
    const restaurantBatches: Array<{ count: number; skipDuplicates?: boolean }> = [];
    const dishBatches: Array<{ count: number; skipDuplicates?: boolean }> = [];

    const mockPrisma = {
      $transaction: async () => {
        throw new Error("Interactive $transaction should not be used for bulk dataset import");
      },
      restaurant: {
        createMany: async (args: { data: unknown[]; skipDuplicates?: boolean }) => {
          callOrder.push("restaurant.createMany");
          restaurantBatches.push({
            count: args.data.length,
            skipDuplicates: args.skipDuplicates,
          });
          return { count: args.data.length };
        },
      },
      dish: {
        createMany: async (args: { data: unknown[]; skipDuplicates?: boolean }) => {
          callOrder.push("dish.createMany");
          dishBatches.push({
            count: args.data.length,
            skipDuplicates: args.skipDuplicates,
          });
          return { count: args.data.length };
        },
      },
    } as unknown as PrismaClient;

    const result = await importDataset(mockPrisma, resolveDefaultDatasetDir());

    assert.equal(result.restaurantsUpserted, 120);
    assert.equal(result.dishesUpserted, 3000);
    assert.equal(callOrder[0], "restaurant.createMany");
    assert.ok(callOrder.slice(1).every((c) => c === "dish.createMany"));
    assert.deepEqual(restaurantBatches, [{ count: 120, skipDuplicates: true }]);
    assert.equal(dishBatches.length, 6);
    assert.ok(dishBatches.every((b) => b.count === 500 && b.skipDuplicates === true));
  });

  it("validates dataset records with Zod before calling Prisma", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "bitebridge-import-test-"));
    try {
      await writeFile(path.join(tempDir, "restaurants.json"), JSON.stringify([{ id: "BAD" }]));
      await writeFile(path.join(tempDir, "dishes.json"), JSON.stringify([]));

      let dbCalled = false;
      const mockPrisma = {
        restaurant: {
          createMany: async () => {
            dbCalled = true;
            return { count: 0 };
          },
        },
        dish: {
          createMany: async () => {
            dbCalled = true;
            return { count: 0 };
          },
        },
      } as unknown as PrismaClient;

      await assert.rejects(() => importDataset(mockPrisma, tempDir));
      assert.equal(dbCalled, false);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
