import { loadEnv } from "./config/env.js";
import { createMcpHttpApp } from "./server.js";
import { createGracefulShutdown } from "./shutdown.js";

const env = loadEnv();
const app = createMcpHttpApp(env);

const server = app.listen(env.MCP_PORT, () => {
  console.log(
    `[mcp-server] BiteBridge MCP Server (Streamable HTTP) listening on http://localhost:${env.MCP_PORT}/mcp`,
  );
});

const shutdown = createGracefulShutdown(server, {
  serviceName: "mcp-server",
});

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
