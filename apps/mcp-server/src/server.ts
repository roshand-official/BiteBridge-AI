import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type Express, type Request, type Response } from "express";
import type { HealthStatus } from "@bitebridge/shared";
import {
  CommerceApiClient,
  CommerceApiError,
  type AuthenticatedUserContext,
} from "./api-client.js";
import type { McpEnv } from "./config/env.js";
import { registerBiteBridgeTools } from "./tools.js";

export function createMcpServerInstance(
  apiClient: CommerceApiClient,
  authContext: AuthenticatedUserContext,
): McpServer {
  const server = new McpServer({
    name: "bitebridge-mcp-server",
    version: "0.1.0",
  });

  registerBiteBridgeTools(server, apiClient, authContext);
  return server;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

export function createMcpHttpApp(env: McpEnv): Express {
  const app = express();
  const apiClient = new CommerceApiClient(env.API_BASE_URL);

  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", env.CORS_ORIGIN);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, mcp-session-id, Accept",
    );
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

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

  const authenticateMcpRequest = async (
    req: Request,
    res: Response,
  ): Promise<AuthenticatedUserContext | null> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Missing or malformed Authorization Bearer token",
        },
      });
      return null;
    }

    try {
      return await apiClient.verifyUserProfile(token);
    } catch (error) {
      if (error instanceof CommerceApiError && error.statusCode === 401) {
        res.status(401).json({
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid or expired authentication token",
          },
        });
        return null;
      }

      res.status(502).json({
        error: {
          code: "UPSTREAM_UNAVAILABLE",
          message: "Failed to verify authentication token with Commerce API",
        },
      });
      return null;
    }
  };

  app.post("/mcp", async (req: Request, res: Response) => {
    const authContext = await authenticateMcpRequest(req, res);
    if (!authContext) {
      return;
    }

    const server = createMcpServerInstance(apiClient, authContext);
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

  const handleMethodNotAllowed = async (req: Request, res: Response) => {
    const authContext = await authenticateMcpRequest(req, res);
    if (!authContext) {
      return;
    }
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed in stateless Streamable HTTP mode",
      },
      id: null,
    });
  };

  app.get("/mcp", handleMethodNotAllowed);
  app.delete("/mcp", handleMethodNotAllowed);

  return app;
}
