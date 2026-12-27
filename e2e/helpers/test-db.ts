import { existsSync } from "node:fs";
import path from "node:path";

export const REPO_ROOT = path.resolve(__dirname, "../..");

function normalizeLocalHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  if (lower === "127.0.0.1" || lower === "::1" || lower === "[::1]") {
    return "localhost";
  }
  return lower;
}

function extractDbIdentity(connectionString: string): {
  host: string;
  port: string;
  database: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("Invalid database connection URL format");
  }

  const database = parsed.pathname.replace(/^\/+/, "");
  if (!database || database.includes("/")) {
    throw new Error("Database connection URL must include a single valid database name");
  }

  return {
    host: normalizeLocalHost(parsed.hostname),
    port: parsed.port || "5432",
    database,
  };
}

/**
 * Validates and returns the isolated test database URL for E2E tests.
 * Never falls back to DATABASE_URL and rejects production or dev DB targets.
 */
export function requireIsolatedTestDatabaseUrl(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run E2E tests when NODE_ENV=production.");
  }

  const rootEnvPath = path.resolve(REPO_ROOT, ".env");
  if (existsSync(rootEnvPath)) {
    process.loadEnvFile(rootEnvPath);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run E2E tests when NODE_ENV=production.");
  }

  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for E2E tests. Refusing to fall back to DATABASE_URL.",
    );
  }

  const testId = extractDbIdentity(testUrl);
  if (!/^[a-zA-Z0-9_-]+_test$/.test(testId.database)) {
    throw new Error(
      `TEST_DATABASE_URL must target a valid single '*_test' database (received '${testId.database}').`,
    );
  }

  const devUrl = process.env.DATABASE_URL?.trim();
  if (devUrl) {
    const devId = extractDbIdentity(devUrl);
    if (
      devId.host === testId.host &&
      devId.port === testId.port &&
      devId.database === testId.database
    ) {
      throw new Error(
        `Refusing to run E2E tests against development database '${testId.database}'.`,
      );
    }
  }

  return testUrl;
}

export interface E2ECanonicalFixtures {
  openRestaurant: {
    id: string;
    name: string;
    city: string;
  };
  firstSafeDish: {
    id: string;
    name: string;
    price: number;
  };
  secondSafeDish: {
    id: string;
    name: string;
    price: number;
  };
  closedRestaurant: {
    id: string;
    name: string;
  };
  nonVegDishId: string | null;
}

/**
 * Verifies the isolated test database is reachable and selects deterministic
 * canonical restaurant & dish fixtures without mutating canonical data.
 */
export async function verifyAndLoadCanonicalFixtures(
  testDatabaseUrl: string,
): Promise<E2ECanonicalFixtures> {
  const { createPrismaClient } = await import("@bitebridge/db");
  const prisma = createPrismaClient({ databaseUrl: testDatabaseUrl });
  try {
    await prisma.$queryRaw`SELECT 1`;

    const openRestaurants = await prisma.restaurant.findMany({
      where: { isOpen: true, city: "Bengaluru" },
      orderBy: { id: "asc" },
      include: {
        dishes: {
          orderBy: { price: "asc" },
        },
      },
    });

    let chosenRestaurant: (typeof openRestaurants)[number] | undefined;
    let uniqueSafeDishes: (typeof openRestaurants)[number]["dishes"] = [];

    for (const r of openRestaurants) {
      const safe = r.dishes.filter(
        (d) =>
          d.vegType === "veg" &&
          d.jainFriendly &&
          d.allergens.length === 0 &&
          d.price <= 250,
      );
      const distinctByName: typeof safe = [];
      const seenNames = new Set<string>();
      for (const d of safe) {
        if (!seenNames.has(d.name)) {
          seenNames.add(d.name);
          distinctByName.push(d);
        }
      }
      if (distinctByName.length >= 2) {
        chosenRestaurant = r;
        uniqueSafeDishes = distinctByName;
        break;
      }
    }

    if (!chosenRestaurant || uniqueSafeDishes.length < 2) {
      throw new Error(
        "Canonical test dataset in bitebridge_test is missing an open Bengaluru restaurant with >= 2 safe veg/Jain dishes <= ₹250.",
      );
    }

    const closedRestaurant = await prisma.restaurant.findFirst({
      where: { isOpen: false },
      orderBy: { id: "asc" },
      select: { id: true, name: true },
    });
    if (!closedRestaurant) {
      throw new Error("Canonical test dataset in bitebridge_test is missing a closed restaurant.");
    }

    const nonVegDish = await prisma.dish.findFirst({
      where: {
        vegType: "nonveg",
        restaurant: { isOpen: true },
      },
      orderBy: { id: "asc" },
      select: { id: true },
    });

    return {
      openRestaurant: {
        id: chosenRestaurant.id,
        name: chosenRestaurant.name,
        city: chosenRestaurant.city,
      },
      firstSafeDish: {
        id: uniqueSafeDishes[0]!.id,
        name: uniqueSafeDishes[0]!.name,
        price: uniqueSafeDishes[0]!.price,
      },
      secondSafeDish: {
        id: uniqueSafeDishes[1]!.id,
        name: uniqueSafeDishes[1]!.name,
        price: uniqueSafeDishes[1]!.price,
      },
      closedRestaurant,
      nonVegDishId: nonVegDish?.id ?? null,
    };
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Deletes ONLY E2E-created test users (matching `@bitebridge.test`) and their
 * dependent records in relation-safe order inside a Prisma transaction.
 */
export async function cleanupE2EUsers(
  testDatabaseUrl: string,
  createdEmails: string[],
): Promise<void> {
  const safeEmails = createdEmails
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.endsWith("@bitebridge.test"));

  if (safeEmails.length === 0) {
    return;
  }

  const { createPrismaClient } = await import("@bitebridge/db");
  const prisma = createPrismaClient({ databaseUrl: testDatabaseUrl });
  try {
    const users = await prisma.user.findMany({
      where: { email: { in: safeEmails } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    if (userIds.length === 0) {
      return;
    }

    await prisma.$transaction(async (tx) => {
      // OrderItem cascades from Order, but delete explicitly first for clarity.
      await tx.orderItem.deleteMany({ where: { order: { userId: { in: userIds } } } });
      // Order.user has onDelete: Restrict, so Orders MUST be deleted before Users.
      await tx.order.deleteMany({ where: { userId: { in: userIds } } });
      await tx.orderConfirmation.deleteMany({ where: { userId: { in: userIds } } });
      await tx.cartItem.deleteMany({ where: { cart: { userId: { in: userIds } } } });
      await tx.cart.deleteMany({ where: { userId: { in: userIds } } });
      await tx.userProfile.deleteMany({ where: { userId: { in: userIds } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    });
  } finally {
    await prisma.$disconnect();
  }
}
