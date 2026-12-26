import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { loadEnv, type ApiEnv } from "./config/env.js";

const env: ApiEnv = loadEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

let server: Server;
let baseUrl: string;
const createdUserIds: string[] = [];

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
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    });
    await prisma.$disconnect();
  }
});

describe("BiteBridge Commerce API — Evaluation Authentication Endpoint", () => {
  it("creates unique evaluator users for all four diet types and authenticates against /profile and /cart", async () => {
    const cases = [
      { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
      { diet: "jain", allergens: [], city: "Mumbai", budget: 350 },
      { diet: "eggetarian", allergens: ["dairy"], city: "Delhi", budget: 450 },
      { diet: "nonveg", allergens: ["shellfish", "soy"], city: "Hyderabad", budget: 800 },
    ] as const;

    for (const c of cases) {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(c),
      });

      assert.equal(res.status, 201);
      const body = (await res.json()) as Record<string, unknown>;
      assert.deepEqual(Object.keys(body), ["token"]);
      assert.ok(typeof body.token === "string" && body.token.length > 20);
      assert.equal("passwordHash" in body, false);

      const token = body.token as string;

      // Authenticate against /profile
      const profileRes = await fetch(`${baseUrl}/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(profileRes.status, 200);
      const profileData = (await profileRes.json()) as {
        user: { id: string; email: string };
        profile: {
          diet: string;
          allergens: string[];
          city: string;
          budget: number | null;
        };
      };
      createdUserIds.push(profileData.user.id);

      assert.equal(profileData.profile.diet, c.diet);
      assert.deepEqual(profileData.profile.allergens, [...c.allergens]);
      assert.equal(profileData.profile.city, c.city);
      assert.equal(profileData.profile.budget, c.budget);

      // Verify working active cart exists
      const cartRes = await fetch(`${baseUrl}/cart`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(cartRes.status, 200);
      const cartData = (await cartRes.json()) as {
        id: string | null;
        version: number;
        items: unknown[];
      };
      assert.ok(cartData.id);
      assert.equal(cartData.version, 1);
      assert.deepEqual(cartData.items, []);
    }
  });

  it("rejects missing/invalid fields, invalid diet values, invalid allergens, and invalid budgets with 400", async () => {
    const invalidPayloads = [
      {},
      { diet: "veg" },
      { city: "Bengaluru" },
      { diet: "vegan", allergens: [], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: ["sesame"], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: [], city: "UnknownCity", budget: 500 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 0 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: -100 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 123.45 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 1000000 },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400);
    }
  });

  it("creates distinct isolated users on repeated identical requests", async () => {
    const payload = {
      diet: "eggetarian",
      allergens: [],
      city: "Pune",
      budget: 600,
    };

    const [res1, res2] = await Promise.all([
      fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    ]);

    assert.equal(res1.status, 201);
    assert.equal(res2.status, 201);
    const { token: token1 } = (await res1.json()) as { token: string };
    const { token: token2 } = (await res2.json()) as { token: string };
    assert.notEqual(token1, token2);

    const [p1Res, p2Res] = await Promise.all([
      fetch(`${baseUrl}/profile`, { headers: { Authorization: `Bearer ${token1}` } }),
      fetch(`${baseUrl}/profile`, { headers: { Authorization: `Bearer ${token2}` } }),
    ]);
    assert.equal(p1Res.status, 200);
    assert.equal(p2Res.status, 200);

    const p1 = (await p1Res.json()) as { user: { id: string } };
    const p2 = (await p2Res.json()) as { user: { id: string } };
    createdUserIds.push(p1.user.id, p2.user.id);
    assert.notEqual(p1.user.id, p2.user.id);
  });
});
