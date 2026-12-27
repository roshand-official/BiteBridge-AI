import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express from "express";
import { z } from "zod";
import { AppError, errorHandler, notFoundHandler } from "./middleware/error-handler.js";

const app = express();
app.use(express.json());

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
});
