import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./test-db.js";

export const E2E_API_PORT = 4300;
export const E2E_MCP_PORT = 4310;
export const E2E_WEB_PORT = 5174;

export const E2E_API_URL = `http://127.0.0.1:${E2E_API_PORT}`;
export const E2E_MCP_URL = `http://127.0.0.1:${E2E_MCP_PORT}/mcp`;
export const E2E_MCP_HEALTH_URL = `http://127.0.0.1:${E2E_MCP_PORT}/health`;
export const E2E_WEB_URL = `http://127.0.0.1:${E2E_WEB_PORT}`;

async function waitForHttpReady(url: string, label: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return;
      }
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${label} at ${url} did not become ready within ${timeoutMs}ms`);
}

function killProcessTree(proc: ChildProcess | undefined): void {
  if (!proc || proc.pid === undefined || proc.killed) {
    return;
  }

  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      return;
    } catch {
      // Fall back to Node kill if process already exited
    }
  }

  try {
    proc.kill("SIGTERM");
  } catch {
    // Ignore already-exited process
  }
}

export interface E2EServerHandle {
  apiUrl: string;
  mcpUrl: string;
  webUrl: string;
  stop: () => Promise<void>;
}

/**
 * Starts isolated API (4300), MCP (4310), and Vite frontend (5174) processes
 * bound to 127.0.0.1 and wired exclusively to TEST_DATABASE_URL.
 */
export async function startE2EServers(testDatabaseUrl: string): Promise<E2EServerHandle> {
  const apiEntry = path.resolve(REPO_ROOT, "apps/api/dist/index.js");
  const mcpEntry = path.resolve(REPO_ROOT, "apps/mcp-server/dist/index.js");
  const viteBin = path.resolve(REPO_ROOT, "apps/web/node_modules/vite/bin/vite.js");

  if (!existsSync(apiEntry)) {
    throw new Error("Missing apps/api/dist/index.js. Run `pnpm build` before `pnpm test:e2e`.");
  }
  if (!existsSync(mcpEntry)) {
    throw new Error(
      "Missing apps/mcp-server/dist/index.js. Run `pnpm build` before `pnpm test:e2e`.",
    );
  }
  if (!existsSync(viteBin)) {
    throw new Error("Missing Vite binary in apps/web/node_modules/vite/bin/vite.js.");
  }

  const processes: ChildProcess[] = [];
  let stopped = false;

  const stopAll = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    for (let i = processes.length - 1; i >= 0; i--) {
      killProcessTree(processes[i]);
    }
  };

  const onSignal = (): void => {
    void stopAll();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  process.once("exit", onSignal);

  try {
    const apiProc = spawn(process.execPath, [apiEntry], {
      cwd: path.resolve(REPO_ROOT, "apps/api"),
      env: {
        ...process.env,
        NODE_ENV: "test",
        API_PORT: String(E2E_API_PORT),
        DATABASE_URL: testDatabaseUrl,
        CORS_ORIGIN: E2E_WEB_URL,
        RATE_LIMIT_ENABLED: "false",
      },
      stdio: "pipe",
    });
    processes.push(apiProc);
    await waitForHttpReady(`${E2E_API_URL}/health`, "E2E Commerce API");

    const mcpProc = spawn(process.execPath, [mcpEntry], {
      cwd: path.resolve(REPO_ROOT, "apps/mcp-server"),
      env: {
        ...process.env,
        NODE_ENV: "test",
        MCP_PORT: String(E2E_MCP_PORT),
        API_BASE_URL: E2E_API_URL,
        CORS_ORIGIN: E2E_WEB_URL,
      },
      stdio: "pipe",
    });
    processes.push(mcpProc);
    await waitForHttpReady(E2E_MCP_HEALTH_URL, "E2E MCP Server");

    const webProc = spawn(
      process.execPath,
      [viteBin, "--host", "127.0.0.1", "--port", String(E2E_WEB_PORT), "--strictPort"],
      {
        cwd: path.resolve(REPO_ROOT, "apps/web"),
        env: {
          ...process.env,
          VITE_API_BASE_URL: E2E_API_URL,
        },
        stdio: "pipe",
      },
    );
    processes.push(webProc);
    await waitForHttpReady(E2E_WEB_URL, "E2E Vite Frontend");

    return {
      apiUrl: E2E_API_URL,
      mcpUrl: E2E_MCP_URL,
      webUrl: E2E_WEB_URL,
      stop: async () => {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
        process.off("exit", onSignal);
        await stopAll();
      },
    };
  } catch (error) {
    await stopAll();
    throw error;
  }
}
