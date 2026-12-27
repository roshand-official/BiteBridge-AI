import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { loadEnv, type ApiEnv } from "./config/env.js";
import type { RateLimitConfigOverrides } from "./middleware/rate-limit.js";
import { resolveTestEnv } from "./test-helpers/test-env.js";
import { signAuthToken } from "./utils/jwt.js";
import { hashPassword } from "./utils/password.js";

const env: ApiEnv = resolveTestEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const createdUserIds: string[] = [];

async function withTempServer(
  customEnv: ApiEnv,
  rateLimits: RateLimitConfigOverrides,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp(customEnv, prisma, { rateLimits });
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

after(async () => {
  try {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  } finally {
    await prisma.$disconnect();
  }
});

describe("BiteBridge Commerce API — Rate Limiting", () => {
  it("enforces separate IP and failed-login account limits and skips successful logins", async () => {
    const email = `ratelimit.login.${randomUUID()}@bitebridge.test`;
    const password = "ValidPassword123!";
    const passwordHash = await hashPassword(password);

    const user = await prisma.user.create({
      data: {
        name: "Rate Limit User",
        email,
        passwordHash,
        profile: {
          create: {
            city: "Bengaluru",
            diet: "veg",
            allergens: [],
          },
        },
      },
    });
    createdUserIds.push(user.id);

    await withTempServer(
      env,
      {
        enabled: true,
        loginIp: { windowMs: 60_000, limit: 5 },
        loginAccount: { windowMs: 60_000, limit: 2 },
      },
      async (baseUrl) => {
        // Successful logins must not consume the failed-login account limit (limit: 2)
        for (let i = 0; i < 2; i++) {
          const okRes = await fetch(`${baseUrl}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password }),
          });
          assert.equal(okRes.status, 200);
        }

        // Two failed logins with different case/whitespace normalize to the same hashed account key
        const fail1 = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: `  ${email.toUpperCase()} `, password: "WrongPassword1!" }),
        });
        assert.equal(fail1.status, 401);

        const fail2 = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: "WrongPassword2!" }),
        });
        assert.equal(fail2.status, 401);

        // Third failed login hits account limiter (429 RATE_LIMIT_EXCEEDED)
        const accountBlocked = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: "WrongPassword3!" }),
        });
        assert.equal(accountBlocked.status, 429);
        const accountBody = (await accountBlocked.json()) as {
          error: { code: string; message: string };
        };
        assert.equal(accountBody.error.code, "RATE_LIMIT_EXCEEDED");

        // A different email from the same IP still works until loginIp limit (5) is reached
        // Note: previous 2x200 + 2x401 + 1x429 already counted against loginIp=5, so test IP limit in fresh server
      },
    );

    await withTempServer(
      env,
      {
        enabled: true,
        loginIp: { windowMs: 60_000, limit: 2 },
        loginAccount: { windowMs: 60_000, limit: 10 },
      },
      async (baseUrl) => {
        const r1 = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: `a.${randomUUID()}@bitebridge.test`, password: "Wrong123!" }),
        });
        assert.equal(r1.status, 401);

        const r2 = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: `b.${randomUUID()}@bitebridge.test`, password: "Wrong123!" }),
        });
        assert.equal(r2.status, 401);

        const r3 = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: `c.${randomUUID()}@bitebridge.test`, password: "Wrong123!" }),
        });
        assert.equal(r3.status, 429);
        const body = (await r3.json()) as { error: { code: string } };
        assert.equal(body.error.code, "RATE_LIMIT_EXCEEDED");
      },
    );
  });

  it("enforces per-IP rate limit on POST /auth/register without creating extra users", async () => {
    await withTempServer(
      env,
      {
        enabled: true,
        registerIp: { windowMs: 60_000, limit: 2 },
      },
      async (baseUrl) => {
        for (let i = 0; i < 2; i++) {
          const res = await fetch(`${baseUrl}/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Reg Limit",
              email: `ratelimit.reg.${randomUUID()}@bitebridge.test`,
              password: "StrongPassword123!",
              city: "Mumbai",
              diet: "veg",
              allergens: [],
            }),
          });
          assert.equal(res.status, 201);
          const data = (await res.json()) as { user: { id: string } };
          createdUserIds.push(data.user.id);
        }

        const blockedEmail = `ratelimit.reg.blocked.${randomUUID()}@bitebridge.test`;
        const blocked = await fetch(`${baseUrl}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Reg Limit Blocked",
            email: blockedEmail,
            password: "StrongPassword123!",
            city: "Mumbai",
            diet: "veg",
            allergens: [],
          }),
        });
        assert.equal(blocked.status, 429);
        const body = (await blocked.json()) as { error: { code: string } };
        assert.equal(body.error.code, "RATE_LIMIT_EXCEEDED");

        const blockedUser = await prisma.user.findUnique({ where: { email: blockedEmail } });
        assert.equal(blockedUser, null);
      },
    );
  });

  it("applies evaluator rate limit before evaluator-secret authorization on POST /api/eval/token", async () => {
    await withTempServer(
      { ...env, NODE_ENV: "production", EVAL_API_SECRET: "eval-rate-limit-secret-1234" },
      {
        enabled: true,
        evalIp: { windowMs: 60_000, limit: 2 },
      },
      async (baseUrl) => {
        const payload = {
          diet: "veg",
          allergens: [],
          city: "Bengaluru",
          budget: 500,
        };

        // Two unauthorized attempts hit 401/403, then third is blocked with 429 before auth check
        const r1 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        assert.equal(r1.status, 401);

        const r2 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-eval-secret": "wrong-secret-value-1234",
          },
          body: JSON.stringify(payload),
        });
        assert.equal(r2.status, 403);

        const r3 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-eval-secret": "eval-rate-limit-secret-1234",
          },
          body: JSON.stringify(payload),
        });
        assert.equal(r3.status, 429);
        const body = (await r3.json()) as { error: { code: string } };
        assert.equal(body.error.code, "RATE_LIMIT_EXCEEDED");
      },
    );
  });

  it("enforces per-user and per-IP limits on POST /agent/chat after authentication", async () => {
    const userA = await prisma.user.create({
      data: {
        name: "Agent User A",
        email: `ratelimit.agent.a.${randomUUID()}@bitebridge.test`,
        passwordHash: "unused",
        profile: { create: { city: "Bengaluru", diet: "veg", allergens: [] } },
      },
    });
    const userB = await prisma.user.create({
      data: {
        name: "Agent User B",
        email: `ratelimit.agent.b.${randomUUID()}@bitebridge.test`,
        passwordHash: "unused",
        profile: { create: { city: "Mumbai", diet: "veg", allergens: [] } },
      },
    });
    createdUserIds.push(userA.id, userB.id);

    const tokenA = signAuthToken({ userId: userA.id, email: userA.email }, env.JWT_SECRET, "1h");
    const tokenB = signAuthToken({ userId: userB.id, email: userB.email }, env.JWT_SECRET, "1h");

    await withTempServer(
      env,
      {
        enabled: true,
        agentUser: { windowMs: 60_000, limit: 2 },
        agentIp: { windowMs: 60_000, limit: 3 },
      },
      async (baseUrl) => {
        // Unauthenticated requests are rejected with 401 before rate limiters
        const unauth = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: "hello" }),
        });
        assert.equal(unauth.status, 401);

        // User A makes 2 requests (hits agentUser limit=2)
        for (let i = 0; i < 2; i++) {
          const res = await fetch(`${baseUrl}/agent/chat`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${tokenA}`,
            },
            body: JSON.stringify({ message: "something nice" }),
          });
          assert.equal(res.status, 200);
        }

        const userABlocked = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({ message: "something nice" }),
        });
        assert.equal(userABlocked.status, 429);

        // User A's 429 from agentUser runs before agentIp, so agentIp still has 1 slot left for User B
        const b1 = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenB}`,
          },
          body: JSON.stringify({ message: "something nice" }),
        });
        assert.equal(b1.status, 200);

        // Next request from User B hits shared agentIp backstop (2 from A + 1 from B = 3)
        const b2 = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenB}`,
          },
          body: JSON.stringify({ message: "something nice" }),
        });
        assert.equal(b2.status, 429);
      },
    );

    // Verify User B is isolated from User A's per-user limit when IP limit allows
    await withTempServer(
      env,
      {
        enabled: true,
        agentUser: { windowMs: 60_000, limit: 1 },
        agentIp: { windowMs: 60_000, limit: 5 },
      },
      async (baseUrl) => {
        const a1 = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({ message: "something nice" }),
        });
        assert.equal(a1.status, 200);

        const a2 = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
          },
          body: JSON.stringify({ message: "something nice" }),
        });
        assert.equal(a2.status, 429);

        const b1 = await fetch(`${baseUrl}/agent/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenB}`,
          },
          body: JSON.stringify({ message: "something nice" }),
        });
        assert.equal(b1.status, 200);
      },
    );
  });

  it("ignores spoofed X-Forwarded-For when TRUST_PROXY is false and validates unsafe TRUST_PROXY values", async () => {
    await withTempServer(
      { ...env, NODE_ENV: "production", EVAL_API_SECRET: undefined, TRUST_PROXY: false },
      {
        enabled: true,
        evalIp: { windowMs: 60_000, limit: 2 },
      },
      async (baseUrl) => {
        const r1 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "198.51.100.10",
          },
          body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru" }),
        });
        assert.equal(r1.status, 403);

        const r2 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "198.51.100.11",
          },
          body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru" }),
        });
        assert.equal(r2.status, 403);

        // Different spoofed IP still hits 429 because TRUST_PROXY is false
        const r3 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "198.51.100.12",
          },
          body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru" }),
        });
        assert.equal(r3.status, 429);
      },
    );

    const prevTrustProxy = process.env.TRUST_PROXY;
    try {
      process.env.TRUST_PROXY = "";
      assert.equal(loadEnv().TRUST_PROXY, false);

      process.env.TRUST_PROXY = "   ";
      assert.equal(loadEnv().TRUST_PROXY, false);

      process.env.TRUST_PROXY = "true";
      assert.throws(() => loadEnv(), /Invalid API environment configuration/);
    } finally {
      if (prevTrustProxy === undefined) {
        delete process.env.TRUST_PROXY;
      } else {
        process.env.TRUST_PROXY = prevTrustProxy;
      }
    }
  });

  it("enforces default registration limit of 10/hour in production and 30/hour in development/test", async () => {
    await withTempServer(
      { ...env, NODE_ENV: "production" },
      { enabled: true },
      async (baseUrl) => {
        for (let i = 0; i < 10; i++) {
          const res = await fetch(`${baseUrl}/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          });
          assert.equal(res.status, 400);
        }

        const eleventh = await fetch(`${baseUrl}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(eleventh.status, 429);
      },
    );

    await withTempServer(
      { ...env, NODE_ENV: "development" },
      { enabled: true },
      async (baseUrl) => {
        for (let i = 0; i < 30; i++) {
          const res = await fetch(`${baseUrl}/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          });
          assert.equal(res.status, 400);
        }

        const thirtyFirst = await fetch(`${baseUrl}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(thirtyFirst.status, 429);
      },
    );
  });
});
