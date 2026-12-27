import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createGracefulShutdown, type ShutdownableServer } from "./shutdown.js";

describe("API Graceful Shutdown", () => {
  it("closes idle connections, lets active requests finish, runs cleanup once, and exits 0", async () => {
    let activeHandlerEntered!: () => void;
    const activeEntered = new Promise<void>((resolve) => {
      activeHandlerEntered = resolve;
    });
    let releaseActiveRequest!: () => void;
    const releasePromise = new Promise<void>((resolve) => {
      releaseActiveRequest = resolve;
    });

    const server = http.createServer((_req, res) => {
      activeHandlerEntered();
      void releasePromise.then(() => {
        res.statusCode = 200;
        res.end("ok");
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    let closeIdleCalls = 0;
    let closeAllCalls = 0;
    const origCloseIdle = server.closeIdleConnections.bind(server);
    const origCloseAll = server.closeAllConnections.bind(server);
    server.closeIdleConnections = () => {
      closeIdleCalls += 1;
      origCloseIdle();
    };
    server.closeAllConnections = () => {
      closeAllCalls += 1;
      origCloseAll();
    };

    let cleanupCalls = 0;
    const exitCodes: number[] = [];
    const shutdown = createGracefulShutdown(server, {
      serviceName: "api-test",
      gracePeriodMs: 2000,
      onCleanup: async () => {
        cleanupCalls += 1;
      },
      exit: (code) => exitCodes.push(code),
      log: () => {},
      logError: () => {},
    });

    // Start an active request with Connection: close so undici doesn't hold a 5s keep-alive socket after res.end()
    const activeReqPromise = fetch(`http://127.0.0.1:${port}/order`, {
      headers: { Connection: "close" },
    });
    try {
      await activeEntered;

      // Trigger repeated shutdown signals while active request is in flight
      const p1 = shutdown("SIGINT");
      const p2 = shutdown("SIGTERM");

      assert.ok(closeIdleCalls >= 1);
      assert.equal(closeAllCalls, 0);
      assert.deepEqual(exitCodes, []);

      // Complete active request -> shutdown should finish cleanly with exit 0
      releaseActiveRequest();
      const res = await activeReqPromise;
      assert.equal(res.status, 200);

      await Promise.all([p1, p2]);
      assert.equal(cleanupCalls, 1);
      assert.equal(closeAllCalls, 0);
      assert.deepEqual(exitCodes, [0]);
    } finally {
      releaseActiveRequest();
      origCloseAll();
      await activeReqPromise.catch(() => {});
    }
  });

  it("forces closeAllConnections and exits 1 when server.close hangs past grace period", async () => {
    let closeAllCalls = 0;
    const fakeServer: ShutdownableServer = {
      close: () => {
        // Intentionally never invoke callback (stuck active connection)
      },
      closeIdleConnections: () => {},
      closeAllConnections: () => {
        closeAllCalls += 1;
      },
    };

    const exitCodes: number[] = [];
    const errorLogs: string[] = [];
    const shutdown = createGracefulShutdown(fakeServer, {
      serviceName: "api-test",
      gracePeriodMs: 30,
      exit: (code) => exitCodes.push(code),
      log: () => {},
      logError: (msg) => errorLogs.push(msg),
    });

    await shutdown("SIGTERM");
    assert.equal(closeAllCalls, 1);
    assert.deepEqual(exitCodes, [1]);
    assert.ok(errorLogs.some((m) => m.includes("timed out")));
  });

  it("triggers deadline and exits 1 when API cleanup hangs", async () => {
    let closeAllCalls = 0;
    const fakeServer: ShutdownableServer = {
      close: (cb) => cb?.(),
      closeIdleConnections: () => {},
      closeAllConnections: () => {
        closeAllCalls += 1;
      },
    };

    const exitCodes: number[] = [];
    const shutdown = createGracefulShutdown(fakeServer, {
      serviceName: "api-test",
      gracePeriodMs: 30,
      onCleanup: () => new Promise<void>(() => {}), // hangs
      exit: (code) => exitCodes.push(code),
      log: () => {},
      logError: () => {},
    });

    await shutdown("SIGINT");
    assert.equal(closeAllCalls, 1);
    assert.deepEqual(exitCodes, [1]);
  });

  it("exits with code 1 when cleanup throws an error", async () => {
    const fakeServer: ShutdownableServer = {
      close: (cb) => cb?.(),
      closeIdleConnections: () => {},
      closeAllConnections: () => {},
    };

    const exitCodes: number[] = [];
    const shutdown = createGracefulShutdown(fakeServer, {
      serviceName: "api-test",
      gracePeriodMs: 1000,
      onCleanup: async () => {
        throw new Error("disconnect failed");
      },
      exit: (code) => exitCodes.push(code),
      log: () => {},
      logError: () => {},
    });

    await shutdown("SIGINT");
    assert.deepEqual(exitCodes, [1]);
  });
});
