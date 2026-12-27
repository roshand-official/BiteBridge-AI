import { loadEnv, type ApiEnv } from "../config/env.js";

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
 * Loads API configuration for PostgreSQL-backed integration tests.
 *
 * Security / safety invariants:
 * - Requires an explicit TEST_DATABASE_URL; never falls back to DATABASE_URL.
 * - Rejects NODE_ENV=production.
 * - Rejects any TEST_DATABASE_URL matching DATABASE_URL or lacking a `_test` suffix.
 */
export function resolveTestEnv(baseEnv: ApiEnv = loadEnv()): ApiEnv {
  if (baseEnv.NODE_ENV === "production") {
    throw new Error("Refusing to run integration tests when NODE_ENV=production.");
  }

  const testUrl = baseEnv.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for API integration tests. Refusing to fall back to DATABASE_URL.",
    );
  }

  const devId = extractDbIdentity(baseEnv.DATABASE_URL);
  const testId = extractDbIdentity(testUrl);

  if (
    devId.host === testId.host &&
    devId.port === testId.port &&
    devId.database === testId.database
  ) {
    throw new Error(
      `Refusing to run integration tests against the development database '${testId.database}'. Configure a separate TEST_DATABASE_URL ending in '_test'.`,
    );
  }

  if (!/^[a-zA-Z0-9_-]+_test$/.test(testId.database)) {
    throw new Error(
      `TEST_DATABASE_URL must target a valid single '*_test' database (received '${testId.database}').`,
    );
  }

  return {
    ...baseEnv,
    DATABASE_URL: testUrl,
  };
}
