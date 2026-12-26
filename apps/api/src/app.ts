import { createPrismaClient, type PrismaClient } from "@bitebridge/db";
import cors from "cors";
import express, { type Express } from "express";
import type { ApiEnv } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { createAgentRouter } from "./routes/agent.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCartRouter } from "./routes/cart.js";
import { createEvalRouter } from "./routes/eval.js";
import { createHealthRouter } from "./routes/health.js";
import { createOrdersRouter } from "./routes/orders.js";
import { createProfileRouter } from "./routes/profile.js";
import { createRestaurantsRouter } from "./routes/restaurants.js";

export function createApp(env: ApiEnv, prismaClient?: PrismaClient): Express {
  const prisma = prismaClient ?? createPrismaClient({ databaseUrl: env.DATABASE_URL });
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use(createHealthRouter(env));
  app.use(createAuthRouter(env, prisma));
  app.use(createAgentRouter(env, prisma));
  app.use(createEvalRouter(env, prisma));
  app.use(createProfileRouter(env, prisma));
  app.use(createRestaurantsRouter(env, prisma));
  app.use(createCartRouter(env, prisma));
  app.use(createOrdersRouter(env, prisma));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
