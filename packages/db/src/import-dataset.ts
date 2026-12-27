import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DishSchema, RestaurantSchema } from "@bitebridge/shared";
import { z } from "zod";
import { createPrismaClient, type PrismaClient } from "./index.js";

const RestaurantsArraySchema = z.array(RestaurantSchema);
const DishesArraySchema = z.array(DishSchema);

export interface ImportResult {
  restaurantsUpserted: number;
  dishesUpserted: number;
}

export function resolveDefaultDatasetDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "../../../dataset/twiggy_genie_v1");
}

const DEFAULT_BATCH_SIZE = 500;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function importDataset(
  prisma: PrismaClient,
  datasetDir: string = resolveDefaultDatasetDir(),
): Promise<ImportResult> {
  const restaurantsRaw = await readFile(path.join(datasetDir, "restaurants.json"), "utf-8");
  const dishesRaw = await readFile(path.join(datasetDir, "dishes.json"), "utf-8");

  const restaurants = RestaurantsArraySchema.parse(JSON.parse(restaurantsRaw));
  const dishes = DishesArraySchema.parse(JSON.parse(dishesRaw));

  const restaurantRows = restaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const dishRows = dishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  // Insert parent restaurants before dishes to satisfy foreign-key constraints,
  // using batched createMany({ skipDuplicates: true }) to avoid P2028 transaction timeouts.
  for (const batch of chunkArray(restaurantRows, DEFAULT_BATCH_SIZE)) {
    await prisma.restaurant.createMany({
      data: batch,
      skipDuplicates: true,
    });
  }

  for (const batch of chunkArray(dishRows, DEFAULT_BATCH_SIZE)) {
    await prisma.dish.createMany({
      data: batch,
      skipDuplicates: true,
    });
  }

  return {
    restaurantsUpserted: restaurants.length,
    dishesUpserted: dishes.length,
  };
}

async function main(): Promise<void> {
  const prisma = createPrismaClient();
  try {
    const result = await importDataset(prisma);
    console.log(
      `[db:import] Upserted ${result.restaurantsUpserted} restaurants and ${result.dishesUpserted} dishes.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err) => {
    console.error("[db:import] Failed:", err);
    process.exit(1);
  });
}
