import { createHash } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { ApiErrorResponse } from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";

export interface RateLimitWindowConfig {
  windowMs: number;
  limit: number;
}

export interface RateLimitConfigOverrides {
  enabled?: boolean;
  loginIp?: RateLimitWindowConfig;
  loginAccount?: RateLimitWindowConfig;
  registerIp?: RateLimitWindowConfig;
  evalIp?: RateLimitWindowConfig;
  agentUser?: RateLimitWindowConfig;
  agentIp?: RateLimitWindowConfig;
}

export interface ApiRateLimiters {
  loginIp: RequestHandler;
  loginAccount: RequestHandler;
  registerIp: RequestHandler;
  evalIp: RequestHandler;
  agentUser: RequestHandler;
  agentIp: RequestHandler;
}

const noopLimiter: RequestHandler = (_req: Request, _res: Response, next: NextFunction): void => {
  next();
};

function getSafeIpKey(req: Request): string {
  const rawIp = req.ip || req.socket.remoteAddress || "127.0.0.1";
  return ipKeyGenerator(rawIp);
}

function hashEmailForKey(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase(), "utf8").digest("hex");
}

function loginAccountKeyGenerator(req: Request): string {
  const ipKey = getSafeIpKey(req);
  const body = req.body as { email?: unknown } | undefined;
  if (body && typeof body.email === "string" && body.email.trim().length > 0) {
    return `${ipKey}:${hashEmailForKey(body.email)}`;
  }
  return `${ipKey}:missing-email`;
}

function rateLimitExceededHandler(_req: Request, res: Response): void {
  const payload: ApiErrorResponse = {
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many requests. Please try again later.",
    },
  };
  res.status(429).json(payload);
}

function isRateLimitEnabled(env: ApiEnv, overrides?: RateLimitConfigOverrides): boolean {
  if (overrides?.enabled !== undefined) {
    return overrides.enabled;
  }
  if (env.RATE_LIMIT_ENABLED !== undefined) {
    return env.RATE_LIMIT_ENABLED;
  }
  return env.NODE_ENV !== "test";
}

export function createRateLimiters(
  env: ApiEnv,
  overrides?: RateLimitConfigOverrides,
): ApiRateLimiters {
  if (!isRateLimitEnabled(env, overrides)) {
    return {
      loginIp: noopLimiter,
      loginAccount: noopLimiter,
      registerIp: noopLimiter,
      evalIp: noopLimiter,
      agentUser: noopLimiter,
      agentIp: noopLimiter,
    };
  }

  const loginIpCfg = overrides?.loginIp ?? { windowMs: 15 * 60_000, limit: 20 };
  const loginAccountCfg = overrides?.loginAccount ?? { windowMs: 15 * 60_000, limit: 10 };
  const registerIpCfg = overrides?.registerIp ?? {
    windowMs: 60 * 60_000,
    limit: env.NODE_ENV === "production" ? 10 : 30,
  };
  const evalIpCfg = overrides?.evalIp ?? { windowMs: 15 * 60_000, limit: 60 };
  const agentUserCfg = overrides?.agentUser ?? { windowMs: 60_000, limit: 30 };
  const agentIpCfg = overrides?.agentIp ?? { windowMs: 60_000, limit: 60 };

  return {
    loginIp: rateLimit({
      windowMs: loginIpCfg.windowMs,
      limit: loginIpCfg.limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: getSafeIpKey,
      handler: rateLimitExceededHandler,
    }),
    loginAccount: rateLimit({
      windowMs: loginAccountCfg.windowMs,
      limit: loginAccountCfg.limit,
      skipSuccessfulRequests: true,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: loginAccountKeyGenerator,
      handler: rateLimitExceededHandler,
    }),
    registerIp: rateLimit({
      windowMs: registerIpCfg.windowMs,
      limit: registerIpCfg.limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: getSafeIpKey,
      handler: rateLimitExceededHandler,
    }),
    evalIp: rateLimit({
      windowMs: evalIpCfg.windowMs,
      limit: evalIpCfg.limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: getSafeIpKey,
      handler: rateLimitExceededHandler,
    }),
    agentUser: rateLimit({
      windowMs: agentUserCfg.windowMs,
      limit: agentUserCfg.limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: (req: Request) =>
        req.auth?.userId ? `user:${req.auth.userId}` : getSafeIpKey(req),
      handler: rateLimitExceededHandler,
    }),
    agentIp: rateLimit({
      windowMs: agentIpCfg.windowMs,
      limit: agentIpCfg.limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: getSafeIpKey,
      handler: rateLimitExceededHandler,
    }),
  };
}
