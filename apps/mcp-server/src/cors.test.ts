import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CommerceApiError } from "./api-client.js";
import {
  DEFAULT_DEV_CORS_ORIGINS,
  loadEnv,
  parseAllowedCorsOrigins,
  type McpEnv,
} from "./config/env.js";
import { createMcpHttpApp } from "./server.js";
import { toToolError } from "./tools.js";

async function withMcpServer(
  env: McpEnv,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createMcpHttpApp(env);
  let server: Server;
  let baseUrl = "";

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    });
  }
}

describe("MCP Server CORS Security", () => {
  it("rejects wildcard and missing/empty CORS_ORIGIN in production", () => {
    assert.throws(
      () => parseAllowedCorsOrigins("*", "production"),
      /Wildcard CORS_ORIGIN '\*' is not allowed in production/,
    );
    assert.throws(
      () => parseAllowedCorsOrigins("", "production"),
      /CORS_ORIGIN must be explicitly configured in production/,
    );
    assert.throws(
      () => parseAllowedCorsOrigins(undefined, "production"),
      /CORS_ORIGIN must be explicitly configured in production/,
    );

    const prevNodeEnv = process.env.NODE_ENV;
    const prevCorsOrigin = process.env.CORS_ORIGIN;
    try {
      process.env.NODE_ENV = "production";
      process.env.CORS_ORIGIN = "*";
      assert.throws(() => loadEnv(), /Invalid MCP server environment configuration/);

      process.env.CORS_ORIGIN = "";
      assert.throws(() => loadEnv(), /Invalid MCP server environment configuration/);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
      else process.env.CORS_ORIGIN = prevCorsOrigin;
    }
  });

  it("rejects invalid or malformed origins (paths, credentials, trailing slashes, non-http, mixed wildcard)", () => {
    const invalidInputs = [
      "https://app.bitebridge.ai/mcp",
      "https://app.bitebridge.ai/",
      "https://app.bitebridge.ai/.",
      "https://app.bitebridge.ai/..",
      "https://app.bitebridge.ai///",
      "https://app.bitebridge.ai\\.",
      "https://app.bitebridge.ai?foo=bar",
      "https://app.bitebridge.ai#frag",
      "https://user:pass@app.bitebridge.ai",
      "ftp://app.bitebridge.ai",
      "not-a-url",
      "https://app.bitebridge.ai,*",
      "https://app.bitebridge.ai, ",
    ];

    for (const input of invalidInputs) {
      assert.throws(() => parseAllowedCorsOrigins(input, "production"), {
        name: "Error",
      });
    }
  });

  it("supports valid multiple-origin allowlists and safe development defaults", () => {
    const devDefault = parseAllowedCorsOrigins(undefined, "development");
    assert.equal(devDefault.allowWildcard, false);
    assert.deepEqual(
      [...devDefault.origins].sort(),
      DEFAULT_DEV_CORS_ORIGINS.split(",").sort(),
    );

    const prodPolicy = parseAllowedCorsOrigins(
      "HTTPS://App.BiteBridge.AI, http://localhost:5173",
      "production",
    );
    assert.equal(prodPolicy.allowWildcard, false);
    assert.equal(prodPolicy.origins.has("https://app.bitebridge.ai"), true);
    assert.equal(prodPolicy.origins.has("http://localhost:5173"), true);
    assert.equal(prodPolicy.origins.has("https://evil.example"), false);
  });

  it("handles allowed-origin preflight, rejects unauthorized origins with 403, and allows no-Origin clients", async () => {
    const prodEnv: McpEnv = {
      NODE_ENV: "production",
      MCP_PORT: 0,
      API_BASE_URL: "http://127.0.0.1:4000",
      CORS_ORIGIN: "https://app.bitebridge.ai,https://inspector.bitebridge.ai",
    };

    assert.throws(
      () =>
        createMcpHttpApp({
          ...prodEnv,
          CORS_ORIGIN: "*",
        }),
      /Wildcard CORS_ORIGIN '\*' is not allowed in production/,
    );

    await withMcpServer(prodEnv, async (baseUrl) => {
      // 1. Allowed-origin OPTIONS preflight
      const allowedPreflight = await fetch(`${baseUrl}/mcp`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://app.bitebridge.ai",
          "Access-Control-Request-Method": "POST",
        },
      });
      assert.equal(allowedPreflight.status, 204);
      assert.equal(
        allowedPreflight.headers.get("access-control-allow-origin"),
        "https://app.bitebridge.ai",
      );
      assert.equal(allowedPreflight.headers.get("vary"), "Origin");
      assert.match(
        allowedPreflight.headers.get("access-control-allow-headers") ?? "",
        /mcp-session-id/i,
      );
      assert.match(
        allowedPreflight.headers.get("access-control-allow-headers") ?? "",
        /MCP-Protocol-Version/i,
      );
      assert.match(
        allowedPreflight.headers.get("access-control-expose-headers") ?? "",
        /mcp-session-id/i,
      );
      assert.match(
        allowedPreflight.headers.get("access-control-expose-headers") ?? "",
        /MCP-Protocol-Version/i,
      );

      // 1b. Allowed-origin POST /mcp reaches auth (401 without Bearer) with exact ACAO header
      const allowedPost = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          Origin: "https://app.bitebridge.ai",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
      });
      assert.equal(allowedPost.status, 401);
      assert.equal(
        allowedPost.headers.get("access-control-allow-origin"),
        "https://app.bitebridge.ai",
      );

      // 1c. Malformed incoming Origin values are rejected with 403 CORS_ORIGIN_FORBIDDEN
      for (const badOrigin of [
        "not-a-valid-origin",
        "https://app.bitebridge.ai/path",
        "https://app.bitebridge.ai/.",
        "https://app.bitebridge.ai/..",
        "https://app.bitebridge.ai///",
        "https://user:pass@app.bitebridge.ai",
        "https://app.bitebridge.ai?foo=bar",
        "*",
      ]) {
        const malformedRes = await fetch(`${baseUrl}/mcp`, {
          method: "POST",
          headers: {
            Origin: badOrigin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
        });
        assert.equal(malformedRes.status, 403);
        assert.equal(malformedRes.headers.get("access-control-allow-origin"), null);
        const malformedBody = (await malformedRes.json()) as {
          error: { code: string };
        };
        assert.equal(malformedBody.error.code, "CORS_ORIGIN_FORBIDDEN");
      }

      // 2. Unauthorized-origin OPTIONS preflight
      const deniedPreflight = await fetch(`${baseUrl}/mcp`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://evil.example",
          "Access-Control-Request-Method": "POST",
        },
      });
      assert.equal(deniedPreflight.status, 403);
      assert.equal(deniedPreflight.headers.get("access-control-allow-origin"), null);
      assert.equal(deniedPreflight.headers.get("vary"), "Origin");
      const deniedPreflightBody = (await deniedPreflight.json()) as {
        error: { code: string };
      };
      assert.equal(deniedPreflightBody.error.code, "CORS_ORIGIN_FORBIDDEN");

      // 3. Unauthorized-origin POST /mcp
      const deniedPost = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
      });
      assert.equal(deniedPost.status, 403);
      assert.equal(deniedPost.headers.get("access-control-allow-origin"), null);
      const deniedPostBody = (await deniedPost.json()) as {
        error: { code: string };
      };
      assert.equal(deniedPostBody.error.code, "CORS_ORIGIN_FORBIDDEN");

      // 4. Non-browser client with no Origin header is allowed through (reaches auth -> 401)
      const noOriginHealth = await fetch(`${baseUrl}/health`);
      assert.equal(noOriginHealth.status, 200);
      assert.equal(noOriginHealth.headers.get("access-control-allow-origin"), null);
      assert.equal(noOriginHealth.headers.get("x-powered-by"), null);
      assert.equal(noOriginHealth.headers.get("x-content-type-options"), "nosniff");
      assert.equal(noOriginHealth.headers.get("x-frame-options"), "SAMEORIGIN");
      assert.equal(
        noOriginHealth.headers.get("cross-origin-resource-policy"),
        "cross-origin",
      );

      const noOriginPost = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
      });
      assert.equal(noOriginPost.status, 401);
      assert.equal(noOriginPost.headers.get("access-control-allow-origin"), null);
      assert.equal(noOriginPost.headers.get("x-powered-by"), null);
      assert.equal(noOriginPost.headers.get("x-content-type-options"), "nosniff");
    });
  });

  it("sanitizes unexpected tool exceptions while preserving CommerceApiError details", () => {
    const unexpected = toToolError(new Error("fetch failed http://127.0.0.1:4000/internal-secret"));
    assert.equal(unexpected.isError, true);
    const unexpectedText = unexpected.content[0]?.text ?? "";
    assert.ok(!unexpectedText.includes("127.0.0.1"));
    assert.ok(!unexpectedText.includes("internal-secret"));
    const unexpectedJson = JSON.parse(unexpectedText) as {
      error: { code: string; message: string };
    };
    assert.equal(unexpectedJson.error.code, "INTERNAL_ERROR");
    assert.equal(unexpectedJson.error.message, "Unexpected tool execution error");

    const apiError = toToolError(
      new CommerceApiError(422, "DIETARY_RESTRICTION", "Dish is not veg"),
    );
    assert.equal(apiError.isError, true);
    const apiJson = JSON.parse(apiError.content[0]?.text ?? "{}") as {
      error: { code: string; message: string; statusCode: number };
    };
    assert.equal(apiJson.error.code, "DIETARY_RESTRICTION");
    assert.equal(apiJson.error.message, "Dish is not veg");
    assert.equal(apiJson.error.statusCode, 422);
  });
});
