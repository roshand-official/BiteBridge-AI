import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { GenieAgent } from "@bitebridge/agent";
import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { type ApiEnv } from "./config/env.js";
import { resolveTestEnv } from "./test-helpers/test-env.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "../../..");
const mcpEntryPath = path.resolve(repoRoot, "apps/mcp-server/dist/index.js");

const baseEnv = resolveTestEnv();
const MCP_PORT = 4699;
const mcpUrl = `http://127.0.0.1:${MCP_PORT}/mcp`;
const mcpHealthUrl = `http://127.0.0.1:${MCP_PORT}/health`;

const env: ApiEnv = {
  ...baseEnv,
  MCP_URL: mcpUrl,
};

const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

let server: Server;
let baseUrl: string;
let mcpProc: ChildProcess;
const createdUserIds: string[] = [];

async function waitForHealth(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Service at ${url} did not become healthy within ${timeoutMs}ms`);
}

async function registerUser(opts: {
  prefix: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  city: string;
  budget?: number;
}): Promise<{ token: string; userId: string }> {
  const email = `${opts.prefix}.${randomUUID()}@bitebridge.test`.toLowerCase();
  const res = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: `AgentRoute ${opts.prefix}`,
      email,
      password: "StrongPassword123!",
      city: opts.city,
      address: "10 MG Road, Bengaluru",
      diet: opts.diet,
      allergens: [],
      ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
    }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string; user: { id: string } };
  createdUserIds.push(body.user.id);
  return { token: body.token, userId: body.user.id };
}

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  mcpProc = spawn(process.execPath, [mcpEntryPath], {
    cwd: path.resolve(repoRoot, "apps/mcp-server"),
    env: {
      ...process.env,
      NODE_ENV: "test",
      MCP_PORT: String(MCP_PORT),
      API_BASE_URL: baseUrl,
    },
    stdio: "pipe",
  });
  await waitForHealth(mcpHealthUrl);
});

after(async () => {
  try {
    if (mcpProc && !mcpProc.killed) {
      mcpProc.kill();
    }
    if (createdUserIds.length > 0) {
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections?.();
    });
    await prisma.$disconnect();
  }
});

describe("BiteBridge Commerce API — Authenticated Genie Agent Routes", () => {
  it("rejects unauthenticated requests to /agent/chat and /agent/reset with 401 and invalid body with 400", async () => {
    const noAuthChat = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    assert.equal(noAuthChat.status, 401);

    const noAuthReset = await fetch(`${baseUrl}/agent/reset`, { method: "POST" });
    assert.equal(noAuthReset.status, 401);

    const user = await registerUser({ prefix: "badmsg", diet: "veg", city: "Bengaluru" });
    const emptyMsg = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ message: "   " }),
    });
    assert.equal(emptyMsg.status, 400);
  });

  it("supports multi-turn conversation, clarification, preview, explicit confirmation, and order placement", async () => {
    const user = await registerUser({
      prefix: "multiturn",
      diet: "veg",
      city: "Bengaluru",
      budget: 1000,
    });

    const sendChat = async (message: string) => {
      const res = await fetch(`${baseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message }),
      });
      assert.equal(res.status, 200);
      const rawText = await res.text();
      assert.equal(rawText.includes(user.token), false);
      assert.equal(rawText.includes(env.JWT_SECRET), false);
      return JSON.parse(rawText) as {
        reply: string;
        askedClarification: boolean;
        requiresConfirmation: boolean;
        requiresSecondConfirmation: boolean;
        placedOrderId?: string;
        toolCalls: string[];
        engine: string;
      };
    };

    const t1 = await sendChat("something nice");
    assert.equal(t1.askedClarification, true);
    assert.equal(t1.placedOrderId, undefined);

    const t2 = await sendChat("get me a dosa in Bengaluru");
    assert.equal(t2.requiresConfirmation, true);
    assert.equal(t2.placedOrderId, undefined);
    assert.ok(t2.toolCalls.includes("preview_order"));

    const t3 = await sendChat("make it two");
    assert.equal(t3.requiresConfirmation, true);
    assert.equal(t3.placedOrderId, undefined);
    assert.ok(t3.reply.includes("2x "));

    const t4 = await sendChat("okay");
    assert.equal(t4.placedOrderId, undefined);

    const t5 = await sendChat("confirm");
    assert.ok(t5.placedOrderId);
    assert.ok(t5.toolCalls.includes("place_order"));
  });

  it("isolates conversation state per user and clears state on POST /agent/reset", async () => {
    const userA = await registerUser({ prefix: "isoA", diet: "veg", city: "Bengaluru", budget: 1000 });
    const userB = await registerUser({ prefix: "isoB", diet: "veg", city: "Bengaluru", budget: 1000 });

    // User A orders a dosa (sets dish context)
    const aRes = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ message: "get me a dosa in Bengaluru" }),
    });
    assert.equal(aRes.status, 200);
    const aBody = (await aRes.json()) as { requiresConfirmation: boolean };
    assert.equal(aBody.requiresConfirmation, true);

    // User B has no dish context -> "make it two" asks for clarification
    const bRes = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ message: "make it two" }),
    });
    assert.equal(bRes.status, 200);
    const bBody = (await bRes.json()) as { askedClarification: boolean; placedOrderId?: string };
    assert.equal(bBody.askedClarification, true);
    assert.equal(bBody.placedOrderId, undefined);

    // Reset User A's session
    const resetRes = await fetch(`${baseUrl}/agent/reset`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(resetRes.status, 200);
    assert.deepEqual(await resetRes.json(), { reset: true });

    // After reset, User A also has no dish context
    const aAfterReset = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ message: "make it two" }),
    });
    assert.equal(aAfterReset.status, 200);
    assert.equal(((await aAfterReset.json()) as { askedClarification: boolean }).askedClarification, true);
  });

  it("handles disconnected MCP server safely without exposing secrets or crashing", async () => {
    const brokenApp = createApp({ ...env, MCP_URL: "http://127.0.0.1:1/mcp" }, prisma);
    let brokenServer: Server | null = null;

    const brokenBaseUrl = await new Promise<string>((resolve) => {
      brokenServer = brokenApp.listen(0, () => {
        const addr = brokenServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    try {
      const user = await registerUser({ prefix: "brokenmcp", diet: "veg", city: "Bengaluru" });
      const res = await fetch(`${brokenBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "order a dosa in Bengaluru" }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { reply: string; placedOrderId?: string };
      assert.equal(body.placedOrderId, undefined);
      assert.ok(body.reply.toLowerCase().includes("error"));
    } finally {
      if (brokenServer) {
        await new Promise<void>((resolve, reject) => {
          brokenServer!.close((err) => (err ? reject(err) : resolve()));
          brokenServer!.closeAllConnections?.();
        });
      }
    }
  });

  it("serializes concurrent chat requests per user, prevents reset races, and refreshes session on profile city change", async () => {
    const user = await registerUser({
      prefix: "concurrent",
      diet: "veg",
      city: "Bengaluru",
      budget: 1000,
    });

    // 1. Two simultaneous chat requests for the same user serialize cleanly
    const [chat1Res, chat2Res] = await Promise.all([
      fetch(`${baseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "get me a dosa in Bengaluru" }),
      }),
      fetch(`${baseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "make it two" }),
      }),
    ]);

    assert.equal(chat1Res.status, 200);
    assert.equal(chat2Res.status, 200);
    const chat1 = (await chat1Res.json()) as { requiresConfirmation: boolean };
    const chat2 = (await chat2Res.json()) as { requiresConfirmation: boolean; reply: string };
    assert.equal(chat1.requiresConfirmation, true);
    assert.equal(chat2.requiresConfirmation, true);
    assert.ok(chat2.reply.includes("2x "));

    // 2. Concurrent chat + reset leaves no orphaned session
    const [raceChatRes, raceResetRes] = await Promise.all([
      fetch(`${baseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "view my cart" }),
      }),
      fetch(`${baseUrl}/agent/reset`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}` },
      }),
    ]);
    assert.equal(raceChatRes.status, 200);
    assert.equal(raceResetRes.status, 200);

    // After reset, dish context is gone -> "make it two" asks for clarification
    const afterRaceRes = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ message: "make it two" }),
    });
    assert.equal(afterRaceRes.status, 200);
    assert.equal(
      ((await afterRaceRes.json()) as { askedClarification: boolean }).askedClarification,
      true,
    );

    // 3. Profile city change invalidates stale session context
    await fetch(`${baseUrl}/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const patchRes = await fetch(`${baseUrl}/profile`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ city: "Mumbai" }),
    });
    assert.equal(patchRes.status, 200);

    const mumbaiChatRes = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ message: "get me a dosa" }),
    });
    assert.equal(mumbaiChatRes.status, 200);
    const mumbaiBody = (await mumbaiChatRes.json()) as {
      reply: string;
      requiresConfirmation: boolean;
    };
    assert.equal(mumbaiBody.requiresConfirmation, true);
    assert.ok(mumbaiBody.reply.includes("(Mumbai)"));
  });

  it("automatically reaps idle sessions without another chat request and closes GenieAgent transport", async () => {
    const user = await registerUser({ prefix: "reaperidle", diet: "veg", city: "Bengaluru" });
    let closeCalls = 0;

    const reaperApp = createApp(
      { ...env, AGENT_SESSION_TTL_MS: 80 },
      prisma,
      {
        agent: {
          reaperIntervalMs: 25,
          createAgent: () =>
            ({
              handleTurn: async () => ({
                reply: "Ok",
                askedClarification: false,
                requiresConfirmation: false,
                requiresSecondConfirmation: false,
                toolCalls: [],
                engine: "deterministic_local_planner" as const,
                usage: null,
              }),
              close: async () => {
                closeCalls += 1;
              },
            }) as unknown as GenieAgent,
        },
      },
    );

    let reaperServer: Server;
    const reaperBaseUrl = await new Promise<string>((resolve) => {
      reaperServer = reaperApp.listen(0, () => {
        const addr = reaperServer.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    try {
      const chatRes = await fetch(`${reaperBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "hello" }),
      });
      assert.equal(chatRes.status, 200);
      assert.equal(closeCalls, 0);

      // Wait past TTL + reaper ticks with NO other user making a request
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(closeCalls, 1);
    } finally {
      await (reaperApp.locals.dispose as (() => Promise<void>) | undefined)?.();
      await new Promise<void>((resolve, reject) => {
        reaperServer!.close((err) => (err ? reject(err) : resolve()));
        reaperServer!.closeAllConnections?.();
      });
    }
  });

  it("does not reap an active session while handleTurn is processing and disposes all sessions on shutdown", async () => {
    const userA = await registerUser({ prefix: "reaperbusyA", diet: "veg", city: "Bengaluru" });
    const userB = await registerUser({ prefix: "reaperbusyB", diet: "veg", city: "Mumbai" });

    let closeCalls = 0;
    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    let blockFirstTurn = true;

    const lifecycleApp = createApp(
      { ...env, AGENT_SESSION_TTL_MS: 40 },
      prisma,
      {
        agent: {
          reaperIntervalMs: 15,
          createAgent: () =>
            ({
              handleTurn: async () => {
                if (blockFirstTurn) {
                  blockFirstTurn = false;
                  await turnGate;
                }
                return {
                  reply: "Done",
                  askedClarification: false,
                  requiresConfirmation: false,
                  requiresSecondConfirmation: false,
                  toolCalls: [],
                  engine: "deterministic_local_planner" as const,
                  usage: null,
                };
              },
              close: async () => {
                closeCalls += 1;
              },
            }) as unknown as GenieAgent,
        },
      },
    );

    let lifecycleServer: Server;
    const lifecycleBaseUrl = await new Promise<string>((resolve) => {
      lifecycleServer = lifecycleApp.listen(0, () => {
        const addr = lifecycleServer.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    try {
      // Start slow in-flight turn for User A
      const pendingChat = fetch(`${lifecycleBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({ message: "hello" }),
      });

      // Wait longer than AGENT_SESSION_TTL_MS while turn is still active
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(closeCalls, 0);

      releaseTurn();
      const completedRes = await pendingChat;
      assert.equal(completedRes.status, 200);
      assert.equal(closeCalls, 0);

      // Start second user session (large enough TTL or immediate dispose before expiry)
      const bRes = await fetch(`${lifecycleBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userB.token}`,
        },
        body: JSON.stringify({ message: "hello" }),
      });
      assert.equal(bRes.status, 200);

      // Explicit dispose stops interval and closes all remaining sessions
      await (lifecycleApp.locals.dispose as (() => Promise<void>) | undefined)?.();
      assert.ok(closeCalls >= 1);
      const countAfterDispose = closeCalls;

      // Subsequent chat after dispose returns 503 SERVICE_UNAVAILABLE
      const afterDispose = await fetch(`${lifecycleBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userB.token}`,
        },
        body: JSON.stringify({ message: "hello" }),
      });
      assert.equal(afterDispose.status, 503);
      assert.equal(closeCalls, countAfterDispose);
    } finally {
      releaseTurn();
      await (lifecycleApp.locals.dispose as (() => Promise<void>) | undefined)?.();
      await new Promise<void>((resolve, reject) => {
        lifecycleServer!.close((err) => (err ? reject(err) : resolve()));
        lifecycleServer!.closeAllConnections?.();
      });
    }
  });

  it("waits for an in-flight request holding userLocks before session creation during dispose()", async () => {
    const user = await registerUser({ prefix: "disposelock", diet: "veg", city: "Bengaluru" });
    let closeCalls = 0;
    let disposeResolved = false;

    let markEnteredLock!: () => void;
    const enteredLock = new Promise<void>((resolve) => {
      markEnteredLock = resolve;
    });

    let releaseProfileLookup!: () => void;
    const profileGate = new Promise<void>((resolve) => {
      releaseProfileLookup = resolve;
    });

    const delayedPrisma = {
      userProfile: {
        findUnique: async (args: Parameters<typeof prisma.userProfile.findUnique>[0]) => {
          markEnteredLock();
          await profileGate;
          return prisma.userProfile.findUnique(args);
        },
      },
    } as unknown as typeof prisma;

    const raceApp = createApp(env, delayedPrisma, {
      agent: {
        reaperIntervalMs: 50,
        createAgent: () =>
          ({
            handleTurn: async () => ({
              reply: "Done",
              askedClarification: false,
              requiresConfirmation: false,
              requiresSecondConfirmation: false,
              toolCalls: [],
              engine: "deterministic_local_planner" as const,
              usage: null,
            }),
            close: async () => {
              closeCalls += 1;
            },
          }) as unknown as GenieAgent,
      },
    });

    let raceServer: Server;
    const raceBaseUrl = await new Promise<string>((resolve) => {
      raceServer = raceApp.listen(0, () => {
        const addr = raceServer.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    try {
      const chatPromise = fetch(`${raceBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "hello" }),
      });

      // Wait until the request holds userLocks but has NOT created a session yet
      await enteredLock;

      const disposeFn = raceApp.locals.dispose as () => Promise<void>;
      const disposePromise = disposeFn().then(() => {
        disposeResolved = true;
      });

      // Give microtasks a turn; dispose() must still be waiting on the user lock
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(disposeResolved, false);
      assert.equal(closeCalls, 0);

      releaseProfileLookup();
      const chatRes = await chatPromise;
      assert.equal(chatRes.status, 200);

      await disposePromise;
      assert.equal(disposeResolved, true);
      assert.equal(closeCalls, 1);
    } finally {
      releaseProfileLookup();
      await (raceApp.locals.dispose as (() => Promise<void>) | undefined)?.();
      await new Promise<void>((resolve, reject) => {
        raceServer!.close((err) => (err ? reject(err) : resolve()));
        raceServer!.closeAllConnections?.();
      });
    }
  });

  it("replaces an expired session inside getOrCreateSession() when a new chat arrives before the reaper ticks", async () => {
    const user = await registerUser({ prefix: "reaperbeforetick", diet: "veg", city: "Bengaluru" });
    let createCalls = 0;
    let closeCalls = 0;

    const appBeforeTick = createApp(
      { ...env, AGENT_SESSION_TTL_MS: 50 },
      prisma,
      {
        agent: {
          reaperIntervalMs: 60_000,
          createAgent: () => {
            createCalls += 1;
            return {
              handleTurn: async () => ({
                reply: "Ok",
                askedClarification: false,
                requiresConfirmation: false,
                requiresSecondConfirmation: false,
                toolCalls: [],
                engine: "deterministic_local_planner" as const,
                usage: null,
              }),
              close: async () => {
                closeCalls += 1;
              },
            } as unknown as GenieAgent;
          },
        },
      },
    );

    let tickServer: Server;
    const tickBaseUrl = await new Promise<string>((resolve) => {
      tickServer = appBeforeTick.listen(0, () => {
        const addr = tickServer.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    try {
      const r1 = await fetch(`${tickBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "hello" }),
      });
      assert.equal(r1.status, 200);
      assert.equal(createCalls, 1);
      assert.equal(closeCalls, 0);

      // Wait past TTL (50ms) while reaperIntervalMs (60_000ms) has not fired
      await new Promise((r) => setTimeout(r, 90));

      const r2 = await fetch(`${tickBaseUrl}/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ message: "hello again" }),
      });
      assert.equal(r2.status, 200);
      assert.equal(closeCalls, 1);
      assert.equal(createCalls, 2);
    } finally {
      await (appBeforeTick.locals.dispose as (() => Promise<void>) | undefined)?.();
      await new Promise<void>((resolve, reject) => {
        tickServer!.close((err) => (err ? reject(err) : resolve()));
        tickServer!.closeAllConnections?.();
      });
    }
  });

  it("isolates POST /agent/reset so User B resetting does not affect User A's active session", async () => {
    const userA = await registerUser({
      prefix: "resetIsoA",
      diet: "veg",
      city: "Bengaluru",
      budget: 1000,
    });
    const userB = await registerUser({
      prefix: "resetIsoB",
      diet: "veg",
      city: "Bengaluru",
      budget: 1000,
    });

    // User A starts a dish conversation
    const chatA1 = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ message: "get me a dosa in Bengaluru" }),
    });
    assert.equal(chatA1.status, 200);
    assert.equal(((await chatA1.json()) as { requiresConfirmation: boolean }).requiresConfirmation, true);

    // User B creates and resets their own session
    const chatB1 = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ message: "get me a dosa in Bengaluru" }),
    });
    assert.equal(chatB1.status, 200);

    const resetB = await fetch(`${baseUrl}/agent/reset`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(resetB.status, 200);
    assert.equal(((await resetB.json()) as { reset: boolean }).reset, true);

    // User A's conversation context remains intact
    const chatA2 = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ message: "make it two" }),
    });
    assert.equal(chatA2.status, 200);
    const bodyA2 = (await chatA2.json()) as {
      askedClarification: boolean;
      requiresConfirmation: boolean;
      reply: string;
    };
    assert.equal(bodyA2.askedClarification, false);
    assert.equal(bodyA2.requiresConfirmation, true);
    assert.ok(bodyA2.reply.includes("2x "));

    // User B cannot read User A's session after reset
    const chatB2 = await fetch(`${baseUrl}/agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ message: "make it two" }),
    });
    assert.equal(chatB2.status, 200);
    const bodyB2 = (await chatB2.json()) as {
      askedClarification: boolean;
      placedOrderId?: string;
    };
    assert.equal(bodyB2.askedClarification, true);
    assert.equal(bodyB2.placedOrderId, undefined);
  });
});
