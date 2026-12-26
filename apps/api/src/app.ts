import cors from "cors";
import express, { type Express } from "express";
import type { ApiEnv } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { createHealthRouter } from "./routes/health.js";

export function createApp(env: ApiEnv): Express {
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use(createHealthRouter(env));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
