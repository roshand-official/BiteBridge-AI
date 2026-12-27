import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@bitebridge/db";
import {
  EvalTokenRequestSchema,
  type EvalTokenRequest,
  type EvalTokenResponse,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { AppError } from "../middleware/error-handler.js";
import type { ApiRateLimiters } from "../middleware/rate-limit.js";
import { validateRequest } from "../middleware/validate-request.js";
import { signAuthToken } from "../utils/jwt.js";
import { hashPassword } from "../utils/password.js";

function isValidEvalSecret(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function createEvalAuthMiddleware(env: ApiEnv) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (env.NODE_ENV === "production" && !env.EVAL_API_SECRET) {
      next(
        new AppError(
          403,
          "EVAL_DISABLED",
          "Evaluation token endpoint is disabled in production",
        ),
      );
      return;
    }

    if (env.EVAL_API_SECRET) {
      const provided = req.header("x-eval-secret");
      if (!provided) {
        next(new AppError(401, "EVAL_UNAUTHORIZED", "x-eval-secret header is required"));
        return;
      }
      if (!isValidEvalSecret(provided, env.EVAL_API_SECRET)) {
        next(new AppError(403, "EVAL_UNAUTHORIZED", "Invalid x-eval-secret header"));
        return;
      }
    }

    next();
  };
}

export function createEvalRouter(
  env: ApiEnv,
  prisma: PrismaClient,
  limiters?: Pick<ApiRateLimiters, "evalIp">,
): Router {
  const router = Router();
  const authorizeEval = createEvalAuthMiddleware(env);

  router.post(
    "/api/eval/token",
    ...(limiters ? [limiters.evalIp] : []),
    authorizeEval,
    validateRequest({ body: EvalTokenRequestSchema }),
    async (req, res, next) => {
      try {
        const body = req.body as EvalTokenRequest;
        const email = `eval.${randomUUID()}@eval.bitebridge.local`;
        const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
        const uniqueAllergens = Array.from(new Set(body.allergens));

        const user = await prisma.$transaction(async (tx) => {
          const createdUser = await tx.user.create({
            data: {
              name: "Evaluator User",
              email,
              passwordHash,
            },
            select: {
              id: true,
              email: true,
            },
          });

          await tx.userProfile.create({
            data: {
              userId: createdUser.id,
              diet: body.diet,
              allergens: uniqueAllergens,
              city: body.city,
              budget: body.budget ?? null,
              lat: body.lat ?? null,
              lng: body.lng ?? null,
            },
          });

          await tx.cart.create({
            data: {
              userId: createdUser.id,
              restaurantId: null,
              version: 1,
              status: "active",
            },
          });

          return createdUser;
        });

        const token = signAuthToken(
          { userId: user.id, email: user.email },
          env.JWT_SECRET,
          env.JWT_EXPIRES_IN,
        );

        const response: EvalTokenResponse = { token };
        res.status(201).json(response);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
