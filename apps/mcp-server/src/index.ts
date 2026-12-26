import { loadEnv } from "./config/env.js";
import { createMcpHttpApp } from "./server.js";

const env = loadEnv();
const app = createMcpHttpApp(env);

const server = app.listen(env.MCP_PORT, () => {
  console.log(
    `[mcp-server] BiteBridge MCP Server (Streamable HTTP) listening on http://localhost:${env.MCP_PORT}/mcp`,
  );
});

function shutdown(signal: string): void {
  console.log(`[mcp-server] Received ${signal}, shutting down...`);
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
