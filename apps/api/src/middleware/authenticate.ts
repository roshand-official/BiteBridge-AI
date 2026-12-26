import type { NextFunction, Request, Response } from "express";
import type { ApiEnv } from "../config/env.js";
import { verifyAuthToken, type AuthTokenPayload } from "../utils/jwt.js";
import { AppError } from "./error-handler.js";

declare global {
  namespace Express {
    interface Request {
      auth?: AuthTokenPayload;
    }
  }
}

export function createAuthenticateMiddleware(env: ApiEnv) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      next(new AppError(401, "UNAUTHORIZED", "Missing or malformed Authorization header"));
      return;
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication token is required"));
      return;
    }

    try {
      req.auth = verifyAuthToken(token, env.JWT_SECRET);
      next();
    } catch (error) {
      next(error);
    }
  };
}
