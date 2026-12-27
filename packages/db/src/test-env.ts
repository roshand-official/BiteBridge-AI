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
 * Resolves and validates TEST_DATABASE_URL for @bitebridge/db verification tests.
 */
export function resolveDbTestUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to run database verification tests when NODE_ENV=production.");
  }

  const testUrl = env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for database verification tests. Refusing to fall back to DATABASE_URL.",
    );
  }

  const testId = extractDbIdentity(testUrl);
  if (!/^[a-zA-Z0-9_-]+_test$/.test(testId.database)) {
    throw new Error(
      `TEST_DATABASE_URL must target a valid single '*_test' database (received '${testId.database}').`,
    );
  }

  const devUrl = env.DATABASE_URL?.trim();
  if (devUrl) {
    const devId = extractDbIdentity(devUrl);
    if (
      devId.host === testId.host &&
      devId.port === testId.port &&
      devId.database === testId.database
    ) {
      throw new Error(
        `Refusing to run database verification tests against the development database '${testId.database}'.`,
      );
    }
  }

  return testUrl;
}
