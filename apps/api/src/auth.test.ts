import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { type ApiEnv } from "./config/env.js";
import { signAuthToken } from "./utils/jwt.js";
import { resolveTestEnv } from "./test-helpers/test-env.js";

const env: ApiEnv = resolveTestEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

let server: Server;
let baseUrl: string;
const createdEmails: string[] = [];

function uniqueEmail(prefix: string): string {
  const email = `${prefix}.${randomUUID()}@bitebridge.test`;
  createdEmails.push(email);
  return email;
}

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
  if (createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await prisma.$disconnect();
});

describe("BiteBridge Commerce API — Authentication & Profiles", () => {
  it("registers a new user with profile, hashes password, and returns JWT without passwordHash", async () => {
    const email = uniqueEmail("reg");
    const res = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Aarav Sharma",
        email,
        password: "StrongPassword123!",
        city: "Bengaluru",
        address: "12 MG Road, Bengaluru",
        diet: "veg",
        allergens: ["peanut"],
        budget: 400,
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as Record<string, unknown>;
    assert.ok(typeof body.token === "string" && body.token.length > 20);
    assert.equal(body.expiresIn, env.JWT_EXPIRES_IN);

    const user = body.user as Record<string, unknown>;
    assert.equal(user.email, email);
    assert.equal(user.name, "Aarav Sharma");
    assert.equal("passwordHash" in user, false);
    assert.equal("password" in user, false);

    const profile = body.profile as Record<string, unknown>;
    assert.equal(profile.city, "Bengaluru");
    assert.equal(profile.diet, "veg");
    assert.deepEqual(profile.allergens, ["peanut"]);
    assert.equal(profile.budget, 400);

    const dbUser = await prisma.user.findUnique({ where: { email } });
    assert.ok(dbUser);
    assert.notEqual(dbUser.passwordHash, "StrongPassword123!");
    assert.ok(dbUser.passwordHash.startsWith("$2"));
  });

  it("rejects duplicate email registration with 409 and invalid input with 400", async () => {
    const email = uniqueEmail("dup");
    const first = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "First User",
        email,
        password: "StrongPassword123!",
        city: "Mumbai",
      }),
    });
    assert.equal(first.status, 201);

    const duplicate = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Second User",
        email,
        password: "StrongPassword123!",
        city: "Mumbai",
      }),
    });
    assert.equal(duplicate.status, 409);

    const invalid = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "",
        email: "not-an-email",
        password: "123",
        city: "UnknownCity",
      }),
    });
    assert.equal(invalid.status, 400);
  });

  it("logs in with valid credentials and rejects invalid credentials with 401", async () => {
    const email = uniqueEmail("login");
    await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Diya Patel",
        email,
        password: "CorrectPassword99!",
        city: "Pune",
        diet: "jain",
      }),
    });

    const okLogin = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "CorrectPassword99!" }),
    });
    assert.equal(okLogin.status, 200);
    const okBody = (await okLogin.json()) as Record<string, unknown>;
    assert.ok(typeof okBody.token === "string");
    assert.equal("passwordHash" in (okBody.user as Record<string, unknown>), false);

    const wrongPassword = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "WrongPassword!" }),
    });
    assert.equal(wrongPassword.status, 401);

    const unknownUser = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody@bitebridge.test", password: "WrongPassword!" }),
    });
    assert.equal(unknownUser.status, 401);
  });

  it("rejects missing, tampered, and expired JWT tokens with 401", async () => {
    const missingRes = await fetch(`${baseUrl}/profile`);
    assert.equal(missingRes.status, 401);

    const tamperedRes = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: "Bearer invalid.jwt.token" },
    });
    assert.equal(tamperedRes.status, 401);

    const expiredToken = signAuthToken(
      { userId: randomUUID(), email: "expired@bitebridge.test" },
      env.JWT_SECRET,
      "1ms",
    );
    await new Promise((r) => setTimeout(r, 25));

    const expiredRes = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);
    const expiredBody = (await expiredRes.json()) as { error: { code: string } };
    assert.equal(expiredBody.error.code, "TOKEN_EXPIRED");

    // Wrong signing secret
    const wrongSecretToken = jwt.sign(
      { email: "wrongsecret@bitebridge.test" },
      "completely-different-secret-that-is-32-chars",
      { algorithm: "HS256", subject: randomUUID(), expiresIn: "1h" },
    );
    const wrongSecretRes = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: `Bearer ${wrongSecretToken}` },
    });
    assert.equal(wrongSecretRes.status, 401);
    assert.equal(
      ((await wrongSecretRes.json()) as { error: { code: string } }).error.code,
      "INVALID_TOKEN",
    );

    // Unsigned alg: none token
    const algNoneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
      "base64url",
    );
    const algNonePayload = Buffer.from(
      JSON.stringify({
        sub: randomUUID(),
        email: "alg.none@bitebridge.test",
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString("base64url");
    const algNoneRes = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: `Bearer ${algNoneHeader}.${algNonePayload}.` },
    });
    assert.equal(algNoneRes.status, 401);
    assert.equal(
      ((await algNoneRes.json()) as { error: { code: string } }).error.code,
      "INVALID_TOKEN",
    );

    // Missing required sub claim
    const missingSubToken = jwt.sign({ email: "nosub@bitebridge.test" }, env.JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: "1h",
    });
    const missingSubRes = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: `Bearer ${missingSubToken}` },
    });
    assert.equal(missingSubRes.status, 401);
    assert.equal(
      ((await missingSubRes.json()) as { error: { code: string } }).error.code,
      "INVALID_TOKEN",
    );

    // Missing required email claim
    const missingEmailToken = jwt.sign({}, env.JWT_SECRET, {
      algorithm: "HS256",
      subject: randomUUID(),
      expiresIn: "1h",
    });
    const missingEmailRes = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: `Bearer ${missingEmailToken}` },
    });
    assert.equal(missingEmailRes.status, 401);
    assert.equal(
      ((await missingEmailRes.json()) as { error: { code: string } }).error.code,
      "INVALID_TOKEN",
    );
  });

  it("enforces user isolation and updates only the authenticated user's profile", async () => {
    const emailA = uniqueEmail("userA");
    const emailB = uniqueEmail("userB");

    const regA = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "User A",
        email: emailA,
        password: "PasswordA123!",
        city: "Delhi",
        diet: "veg",
      }),
    });
    const bodyA = (await regA.json()) as { token: string; user: { id: string } };

    const regB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "User B",
        email: emailB,
        password: "PasswordB123!",
        city: "Chennai",
        diet: "nonveg",
        allergens: ["shellfish"],
      }),
    });
    const bodyB = (await regB.json()) as { token: string; user: { id: string } };

    // User A updates profile (even attempting to pass User B's userId in payload)
    const patchA = await fetch(`${baseUrl}/profile`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bodyA.token}`,
      },
      body: JSON.stringify({
        userId: bodyB.user.id,
        name: "User A Updated",
        city: "Hyderabad",
        address: "101 Jubilee Hills",
        diet: "jain",
        allergens: ["dairy", "gluten"],
        budget: 550,
      }),
    });
    assert.equal(patchA.status, 200);
    const updatedA = (await patchA.json()) as {
      user: { id: string; name: string };
      profile: { city: string; address: string; diet: string; allergens: string[]; budget: number };
    };
    assert.equal(updatedA.user.id, bodyA.user.id);
    assert.equal(updatedA.user.name, "User A Updated");
    assert.equal(updatedA.profile.city, "Hyderabad");
    assert.equal(updatedA.profile.diet, "jain");
    assert.deepEqual(updatedA.profile.allergens, ["dairy", "gluten"]);
    assert.equal(updatedA.profile.budget, 550);

    // Verify User B's profile is completely untouched
    const getB = await fetch(`${baseUrl}/profile`, {
      headers: { Authorization: `Bearer ${bodyB.token}` },
    });
    assert.equal(getB.status, 200);
    const fetchedB = (await getB.json()) as {
      user: { id: string; name: string };
      profile: { city: string; diet: string; allergens: string[] };
    };
    assert.equal(fetchedB.user.id, bodyB.user.id);
    assert.equal(fetchedB.user.name, "User B");
    assert.equal(fetchedB.profile.city, "Chennai");
    assert.equal(fetchedB.profile.diet, "nonveg");
    assert.deepEqual(fetchedB.profile.allergens, ["shellfish"]);
  });

  it("rejects updating profile email to another user's existing email with 409 EMAIL_ALREADY_EXISTS", async () => {
    const emailA = uniqueEmail("dupEmailA");
    const emailB = uniqueEmail("dupEmailB");

    const regA = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dup A",
        email: emailA,
        password: "PasswordA123!",
        city: "Bengaluru",
        diet: "veg",
      }),
    });
    assert.equal(regA.status, 201);
    const bodyA = (await regA.json()) as { token: string };

    const regB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dup B",
        email: emailB,
        password: "PasswordB123!",
        city: "Mumbai",
        diet: "nonveg",
      }),
    });
    assert.equal(regB.status, 201);
    const bodyB = (await regB.json()) as { token: string };

    const conflictRes = await fetch(`${baseUrl}/profile`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bodyA.token}`,
      },
      body: JSON.stringify({ email: emailB }),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(
      ((await conflictRes.json()) as { error: { code: string } }).error.code,
      "EMAIL_ALREADY_EXISTS",
    );

    const profA = (await (
      await fetch(`${baseUrl}/profile`, { headers: { Authorization: `Bearer ${bodyA.token}` } })
    ).json()) as { user: { email: string } };
    const profB = (await (
      await fetch(`${baseUrl}/profile`, { headers: { Authorization: `Bearer ${bodyB.token}` } })
    ).json()) as { user: { email: string } };
    assert.equal(profA.user.email, emailA.toLowerCase());
    assert.equal(profB.user.email, emailB.toLowerCase());
  });
});
