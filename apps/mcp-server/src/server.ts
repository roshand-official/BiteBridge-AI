import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type Express, type Request, type Response } from "express";
import type { HealthStatus } from "@bitebridge/shared";
import type { McpEnv } from "./config/env.js";

export function createMcpServerInstance(): McpServer {
  const server = new McpServer({
    name: "bitebridge-mcp-server",
    version: "0.1.0",
  });

  // Commerce MCP tools (8 tools) will be registered in a subsequent phase.
  return server;
}

export function createMcpHttpApp(env: McpEnv): Express {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req: Request, res: Response) => {
    const payload: HealthStatus = {
      status: "ok",
      service: "@bitebridge/mcp-server",
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
    };
    res.status(200).json(payload);
  });

  app.post("/mcp", async (req: Request, res: Response) => {
    const server = createMcpServerInstance();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("[mcp-server] Error handling MCP request:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal server error",
          },
          id: null,
        });
      }
    }
  });

  return app;
}
