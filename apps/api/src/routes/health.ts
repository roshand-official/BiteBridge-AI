import { Router } from "express";
import type { HealthStatus } from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";

export function createHealthRouter(env: ApiEnv): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    const payload: HealthStatus = {
      status: "ok",
      service: "@bitebridge/api",
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
    };
    res.status(200).json(payload);
  });

  return router;
}
