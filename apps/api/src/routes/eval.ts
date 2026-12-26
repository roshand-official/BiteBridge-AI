import { randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import type { PrismaClient } from "@bitebridge/db";
import {
  EvalTokenRequestSchema,
  type EvalTokenRequest,
  type EvalTokenResponse,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { validateRequest } from "../middleware/validate-request.js";
import { signAuthToken } from "../utils/jwt.js";
import { hashPassword } from "../utils/password.js";

export function createEvalRouter(env: ApiEnv, prisma: PrismaClient): Router {
  const router = Router();

  router.post(
    "/api/eval/token",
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
