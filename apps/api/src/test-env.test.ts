import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadEnv, resolveAgentApiBaseUrl, resolveMcpUrl, type ApiEnv } from "./config/env.js";
import { resolveTestEnv } from "./test-helpers/test-env.js";

const baseEnv: ApiEnv = {
  NODE_ENV: "development",
  API_PORT: 4000,
  CORS_ORIGIN: "http://localhost:5173",
  TRUST_PROXY: false,
  RATE_LIMIT_ENABLED: undefined,
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge?schema=public",
  TEST_DATABASE_URL: undefined,
  JWT_SECRET: "12345678901234567890123456789012",
  JWT_EXPIRES_IN: "1h",
  ORDER_CONFIRMATION_TTL_SECONDS: 600,
  MCP_URL: "http://127.0.0.1:4100/mcp",
  AGENT_SESSION_TTL_MS: 1800000,
  EVAL_API_SECRET: undefined,
};

describe("API Integration Test Database Safeguards", () => {
  it("refuses to run when TEST_DATABASE_URL is missing", () => {
    assert.throws(
      () => resolveTestEnv(baseEnv),
      /TEST_DATABASE_URL is required for API integration tests/,
    );
  });

  it("rejects TEST_DATABASE_URL matching the development DATABASE_URL", () => {
    assert.throws(
      () =>
        resolveTestEnv({
          ...baseEnv,
          TEST_DATABASE_URL: baseEnv.DATABASE_URL,
        }),
      /Refusing to run integration tests against the development database/,
    );
  });

  it("rejects non-_test database names and NODE_ENV=production", () => {
    assert.throws(
      () =>
        resolveTestEnv({
          ...baseEnv,
          TEST_DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge_prod",
        }),
      /must target a valid single '\*_test' database/,
    );

    assert.throws(
      () =>
        resolveTestEnv({
          ...baseEnv,
          NODE_ENV: "production",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge_test",
        }),
      /NODE_ENV=production/,
    );
  });

  it("rejects multi-segment database paths, trailing slashes, and malformed database names", () => {
    for (const badUrl of [
      "postgresql://postgres:postgres@localhost:5432/bitebridge/extra_test",
      "postgresql://postgres:postgres@localhost:5432/bitebridge_test/",
      "postgresql://postgres:postgres@localhost:5432/bitebridge$bad_test",
      "not-a-valid-url",
    ]) {
      assert.throws(() =>
        resolveTestEnv({
          ...baseEnv,
          TEST_DATABASE_URL: badUrl,
        }),
      );
    }
  });

  it("rejects localhost aliases (127.0.0.1, ::1) pointing to the same database as DATABASE_URL", () => {
    assert.throws(
      () =>
        resolveTestEnv({
          ...baseEnv,
          DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/shared_test",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/shared_test",
        }),
      /Refusing to run integration tests against the development database/,
    );

    assert.throws(
      () =>
        resolveTestEnv({
          ...baseEnv,
          DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/shared_test",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@[::1]:5432/shared_test",
        }),
      /Refusing to run integration tests against the development database/,
    );
  });

  it("accepts a dedicated *_test database URL and overrides DATABASE_URL for test execution", () => {
    const testUrl = "postgresql://postgres:postgres@localhost:5432/bitebridge_test?schema=public";
    const resolved = resolveTestEnv({
      ...baseEnv,
      TEST_DATABASE_URL: testUrl,
    });
    assert.equal(resolved.DATABASE_URL, testUrl);
  });

  it("normalizes service-bound MCP_URL and resolves agent API base URL without production localhost", () => {
    const prevEnv = { ...process.env };
    try {
      process.env.DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/bitebridge";
      process.env.JWT_SECRET = "a-very-strong-test-secret-that-is-32-chars-long";
      process.env.MCP_URL = "https://bitebridge-mcp.vercel.app";
      process.env.API_BASE_URL = "";

      const loaded = loadEnv();
      assert.equal(loaded.MCP_URL, "https://bitebridge-mcp.vercel.app/mcp");

      assert.equal(
        resolveAgentApiBaseUrl(
          { API_BASE_URL: undefined, API_PORT: 4000 },
          { VERCEL_PROJECT_PRODUCTION_URL: "bitebridge.vercel.app" },
        ),
        "https://bitebridge.vercel.app",
      );

      assert.equal(
        resolveAgentApiBaseUrl(
          { API_BASE_URL: "https://api.bitebridge.ai/", API_PORT: 4000 },
          { VERCEL_PROJECT_PRODUCTION_URL: "bitebridge.vercel.app" },
        ),
        "https://api.bitebridge.ai",
      );

      assert.equal(
        resolveAgentApiBaseUrl({ API_BASE_URL: undefined, API_PORT: 4000 }, {}),
        "http://127.0.0.1:4000",
      );
    } finally {
      process.env = prevEnv;
    }
  });

  it("resolves MCP_URL across explicit config, Vercel production/preview hostnames, and local dev fallback", () => {
    const prevEnv = { ...process.env };
    try {
      process.env.DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/bitebridge";
      process.env.JWT_SECRET = "a-very-strong-test-secret-that-is-32-chars-long";
      delete process.env.MCP_URL;

      const loadedWithoutMcpUrl = loadEnv();
      assert.equal(loadedWithoutMcpUrl.MCP_URL, undefined);

      // Local development fallback
      assert.equal(resolveMcpUrl(loadedWithoutMcpUrl, {}), "http://127.0.0.1:4100/mcp");

      // Empty string treated as unset
      process.env.MCP_URL = "   ";
      assert.equal(loadEnv().MCP_URL, undefined);

      // Explicit MCP_URL with normalization (no duplicate /mcp, strips trailing slash)
      assert.equal(
        resolveMcpUrl({ MCP_URL: "https://custom-mcp.example.com/" }, { VERCEL_PROJECT_PRODUCTION_URL: "bitebridge.vercel.app" }),
        "https://custom-mcp.example.com/mcp",
      );
      assert.equal(
        resolveMcpUrl({ MCP_URL: "https://custom-mcp.example.com/mcp/" }, {}),
        "https://custom-mcp.example.com/mcp",
      );

      // Vercel production hostname fallback
      assert.equal(
        resolveMcpUrl(
          { MCP_URL: undefined },
          {
            VERCEL_ENV: "production",
            VERCEL_PROJECT_PRODUCTION_URL: "bitebridge.vercel.app",
            VERCEL_URL: "bitebridge-git-main.vercel.app",
          },
        ),
        "https://bitebridge.vercel.app/mcp",
      );

      // Vercel preview hostname fallback prefers VERCEL_URL over VERCEL_PROJECT_PRODUCTION_URL
      assert.equal(
        resolveMcpUrl(
          { MCP_URL: undefined },
          {
            VERCEL_ENV: "preview",
            VERCEL_PROJECT_PRODUCTION_URL: "bitebridge.vercel.app",
            VERCEL_URL: "https://bitebridge-preview-123.vercel.app/",
          },
        ),
        "https://bitebridge-preview-123.vercel.app/mcp",
      );
    } finally {
      process.env = prevEnv;
    }
  });
});
