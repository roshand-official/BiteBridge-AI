import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express from "express";
import { z } from "zod";
import { AppError, errorHandler, notFoundHandler } from "./middleware/error-handler.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

app.post("/echo", (req, res) => {
  res.json({ ok: true, body: req.body });
});

app.get("/unexpected-error", () => {
  throw new Error("postgresql://admin:supersecret@localhost:5432/bitebridge");
});

app.get("/syntax-error", () => {
  throw new SyntaxError("unexpected token in custom parser");
});

app.get("/app-error", () => {
  throw new AppError(409, "CONFLICT", "Cart conflict");
});

app.post("/zod-error", (req, res) => {
  const parsed = z.object({ count: z.number().int() }).parse(req.body);
  res.json(parsed);
});

app.get("/prisma-p2002", () => {
  throw Object.assign(
    new Error("Unique constraint failed on users.email: postgresql://admin:secret@localhost:5432/db"),
    { code: "P2002" },
  );
});

app.get("/prisma-p2034", () => {
  throw Object.assign(
    new Error("Transaction write conflict on SELECT * FROM carts"),
    { code: "P2034" },
  );
});

app.get("/prisma-p1001", () => {
  throw Object.assign(
    new Error("Can't reach database server at postgresql://admin:secret@localhost:5432/bitebridge"),
    { code: "P1001" },
  );
});

app.get("/prisma-p2024", () => {
  throw Object.assign(
    new Error("Timed out fetching a new connection from the connection pool during SELECT 1"),
    { code: "P2024" },
  );
});

app.get("/prisma-p1008", () => {
  throw Object.assign(
    new Error("Operations timed out after 5000ms on postgresql://admin:secret@localhost:5432/bitebridge"),
    { code: "P1008" },
  );
});

app.get("/prisma-init-error", () => {
  const err = new Error(
    "Invalid `prisma.user.findUnique()` invocation at postgresql://admin:secret@localhost:5432/bitebridge",
  );
  err.name = "PrismaClientInitializationError";
  throw err;
});

app.use(notFoundHandler);
app.use(errorHandler);

let server: Server;
let baseUrl: string;

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
    server.closeAllConnections?.();
  });
});

describe("API Error Handler Middleware", () => {
  it("sanitizes unexpected internal errors and does not expose internal details", async () => {
    const res = await fetch(`${baseUrl}/unexpected-error`);
    assert.equal(res.status, 500);

    const text = await res.text();
    assert.ok(!text.includes("postgresql"));
    assert.ok(!text.includes("supersecret"));
    assert.ok(!text.includes("bitebridge"));

    const body = JSON.parse(text) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "INTERNAL_SERVER_ERROR");
    assert.equal(body.error.message, "Internal server error");
  });

  it("returns 400 INVALID_JSON for malformed JSON bodies from express.json()", async () => {
    const res = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{ "broken": ',
    });
    assert.equal(res.status, 400);

    const body = (await res.json()) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "INVALID_JSON");
    assert.equal(body.error.message, "Malformed JSON request body");
  });

  it("does not misclassify unrelated SyntaxError as INVALID_JSON", async () => {
    const res = await fetch(`${baseUrl}/syntax-error`);
    assert.equal(res.status, 500);

    const text = await res.text();
    assert.ok(!text.includes("custom parser"));

    const body = JSON.parse(text) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "INTERNAL_SERVER_ERROR");
    assert.equal(body.error.message, "Internal server error");
  });

  it("preserves AppError and ZodError handling", async () => {
    const appRes = await fetch(`${baseUrl}/app-error`);
    assert.equal(appRes.status, 409);
    const appBody = (await appRes.json()) as { error: { code: string; message: string } };
    assert.equal(appBody.error.code, "CONFLICT");
    assert.equal(appBody.error.message, "Cart conflict");

    const zodRes = await fetch(`${baseUrl}/zod-error`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count: "not-a-number" }),
    });
    assert.equal(zodRes.status, 400);
    const zodBody = (await zodRes.json()) as {
      error: { code: string; message: string; details?: unknown };
    };
    assert.equal(zodBody.error.code, "VALIDATION_ERROR");
    assert.equal(zodBody.error.message, "Request validation failed");
    assert.ok(
      zodBody.error.details !== null &&
        typeof zodBody.error.details === "object" &&
        "fieldErrors" in zodBody.error.details,
    );

    const notFoundRes = await fetch(`${baseUrl}/missing-route`);
    assert.equal(notFoundRes.status, 404);
    const notFoundBody = (await notFoundRes.json()) as { error: { code: string } };
    assert.equal(notFoundBody.error.code, "NOT_FOUND");
  });

  it("maps Prisma P2002 and P2034 to 409 without leaking SQL or credentials", async () => {
    const p2002Res = await fetch(`${baseUrl}/prisma-p2002`);
    assert.equal(p2002Res.status, 409);
    const p2002Text = await p2002Res.text();
    assert.ok(!p2002Text.includes("postgresql"));
    assert.ok(!p2002Text.includes("secret"));
    assert.equal(
      (JSON.parse(p2002Text) as { error: { code: string } }).error.code,
      "CONFLICT",
    );

    const p2034Res = await fetch(`${baseUrl}/prisma-p2034`);
    assert.equal(p2034Res.status, 409);
    const p2034Text = await p2034Res.text();
    assert.ok(!p2034Text.includes("SELECT"));
    assert.equal(
      (JSON.parse(p2034Text) as { error: { code: string } }).error.code,
      "CART_CONFLICT",
    );
  });

  it("maps database connectivity (P1001, P1008), pool timeout (P2024), and initialization errors to 503 without exposing URLs or SQL", async () => {
    for (const path of ["/prisma-p1001", "/prisma-p1008", "/prisma-p2024", "/prisma-init-error"]) {
      const res = await fetch(`${baseUrl}${path}`);
      assert.equal(res.status, 503);
      const text = await res.text();
      assert.ok(!text.includes("postgresql"));
      assert.ok(!text.includes("secret"));
      assert.ok(!text.includes("bitebridge"));
      assert.ok(!text.includes("SELECT"));
      assert.ok(!text.includes("at "));

      const body = JSON.parse(text) as { error: { code: string; message: string } };
      assert.equal(body.error.code, "SERVICE_UNAVAILABLE");
      assert.equal(body.error.message, "Database service temporarily unavailable");
    }
  });

  it("returns 413 PAYLOAD_TOO_LARGE for oversized (> 1mb) JSON payloads without exposing stack traces", async () => {
    const oversizedPayload = JSON.stringify({ data: "x".repeat(1_100_000) });
    const res = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversizedPayload,
    });
    assert.equal(res.status, 413);
    const text = await res.text();
    assert.ok(!text.includes("PayloadTooLargeError"));
    assert.ok(!text.includes("at "));
    const body = JSON.parse(text) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "PAYLOAD_TOO_LARGE");
    assert.equal(body.error.message, "Request body exceeds maximum allowed size");
  });
});
