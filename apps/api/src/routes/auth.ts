import { Router } from "express";
import type { PrismaClient } from "@bitebridge/db";
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  type AuthResponse,
  type RegisterRequest,
  type LoginRequest,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { AppError } from "../middleware/error-handler.js";
import type { ApiRateLimiters } from "../middleware/rate-limit.js";
import { validateRequest } from "../middleware/validate-request.js";
import { signAuthToken } from "../utils/jwt.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { toPublicUser, toUserProfileResponse } from "../utils/serializers.js";

export function createAuthRouter(
  env: ApiEnv,
  prisma: PrismaClient,
  limiters?: Pick<ApiRateLimiters, "loginIp" | "loginAccount" | "registerIp">,
): Router {
  const router = Router();

  router.post(
    "/auth/register",
    ...(limiters ? [limiters.registerIp] : []),
    validateRequest({ body: RegisterRequestSchema }),
    async (req, res, next) => {
      try {
        const body = req.body as RegisterRequest;
        const normalizedEmail = body.email.trim().toLowerCase();

        const existing = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          select: { id: true },
        });
        if (existing) {
          throw new AppError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists");
        }

        const passwordHash = await hashPassword(body.password);

        const created = await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              name: body.name,
              email: normalizedEmail,
              passwordHash,
            },
          });

          const profile = await tx.userProfile.create({
            data: {
              userId: user.id,
              city: body.city,
              address: body.address ?? null,
              lat: body.lat ?? null,
              lng: body.lng ?? null,
              diet: body.diet,
              allergens: body.allergens,
              budget: body.budget ?? null,
            },
          });

          return { user, profile };
        });

        const token = signAuthToken(
          { userId: created.user.id, email: created.user.email },
          env.JWT_SECRET,
          env.JWT_EXPIRES_IN,
        );

        const response: AuthResponse = {
          token,
          expiresIn: env.JWT_EXPIRES_IN,
          user: toPublicUser(created.user),
          profile: toUserProfileResponse(created.profile),
        };

        res.status(201).json(response);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/auth/login",
    ...(limiters ? [limiters.loginIp, limiters.loginAccount] : []),
    validateRequest({ body: LoginRequestSchema }),
    async (req, res, next) => {
      try {
        const body = req.body as LoginRequest;
        const normalizedEmail = body.email.trim().toLowerCase();

        const user = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          include: { profile: true },
        });

        if (!user || !user.profile) {
          throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
        }

        const isValidPassword = await verifyPassword(body.password, user.passwordHash);
        if (!isValidPassword) {
          throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
        }

        const token = signAuthToken(
          { userId: user.id, email: user.email },
          env.JWT_SECRET,
          env.JWT_EXPIRES_IN,
        );

        const response: AuthResponse = {
          token,
          expiresIn: env.JWT_EXPIRES_IN,
          user: toPublicUser(user),
          profile: toUserProfileResponse(user.profile),
        };

        res.status(200).json(response);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
