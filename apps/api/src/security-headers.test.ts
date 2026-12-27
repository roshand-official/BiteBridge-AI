import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { resolveTestEnv } from "./test-helpers/test-env.js";

const env = resolveTestEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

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
  try {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    });
  } finally {
    await prisma.$disconnect();
  }
});

describe("API Security Headers", () => {
  it("disables X-Powered-By and sets Helmet security headers with cross-origin CORP", async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
    assert.ok(res.headers.get("referrer-policy"));
  });
});
