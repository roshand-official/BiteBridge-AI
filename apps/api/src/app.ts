import { createPrismaClient, type PrismaClient } from "@bitebridge/db";
import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import helmet from "helmet";
import { loadEnv, type ApiEnv } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import {
  createRateLimiters,
  type RateLimitConfigOverrides,
} from "./middleware/rate-limit.js";
import {
  createAgentRouter,
  type AgentRouterOptions,
} from "./routes/agent.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCartRouter } from "./routes/cart.js";
import { createEvalRouter } from "./routes/eval.js";
import { createHealthRouter } from "./routes/health.js";
import { createOrdersRouter } from "./routes/orders.js";
import { createProfileRouter } from "./routes/profile.js";
import { createRestaurantsRouter } from "./routes/restaurants.js";

export interface CreateAppOptions {
  rateLimits?: RateLimitConfigOverrides;
  agent?: AgentRouterOptions;
}

export function createApp(
  env: ApiEnv,
  prismaClient?: PrismaClient,
  options?: CreateAppOptions,
): Express {
  const prisma = prismaClient ?? createPrismaClient({ databaseUrl: env.DATABASE_URL });
  const app = express();
  const limiters = createRateLimiters(env, options?.rateLimits);

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  const agentRouter = createAgentRouter(env, prisma, limiters, options?.agent);
  app.locals.dispose = () => agentRouter.dispose();

  app.use(createHealthRouter(env));
  app.use(createAuthRouter(env, prisma, limiters));
  app.use(agentRouter);
  app.use(createEvalRouter(env, prisma, limiters));
  app.use(createProfileRouter(env, prisma));
  app.use(createRestaurantsRouter(env, prisma));
  app.use(createCartRouter(env, prisma));
  app.use(createOrdersRouter(env, prisma));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

let defaultApp: Express | undefined;

export default function handler(req: Request, res: Response): void {
  if (!defaultApp) {
    defaultApp = createApp(loadEnv());
  }
  defaultApp(req, res);
}
