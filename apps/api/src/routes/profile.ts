import { Router } from "express";
import type { PrismaClient } from "@bitebridge/db";
import {
  UpdateProfileRequestSchema,
  type UpdateProfileRequest,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { createAuthenticateMiddleware } from "../middleware/authenticate.js";
import { AppError } from "../middleware/error-handler.js";
import { validateRequest } from "../middleware/validate-request.js";
import { toPublicUser, toUserProfileResponse } from "../utils/serializers.js";

export function createProfileRouter(env: ApiEnv, prisma: PrismaClient): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);

  router.get("/profile", authenticate, async (req, res, next) => {
    try {
      const userId = req.auth!.userId;
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: { profile: true },
      });

      if (!user || !user.profile) {
        throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
      }

      res.status(200).json({
        user: toPublicUser(user),
        profile: toUserProfileResponse(user.profile),
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/profile",
    authenticate,
    validateRequest({ body: UpdateProfileRequestSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const body = req.body as UpdateProfileRequest;
        const normalizedEmail = body.email !== undefined ? body.email.trim().toLowerCase() : undefined;

        if (normalizedEmail !== undefined) {
          const emailOwner = await prisma.user.findUnique({
            where: { email: normalizedEmail },
            select: { id: true },
          });
          if (emailOwner && emailOwner.id !== userId) {
            throw new AppError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists");
          }
        }

        const updated = await prisma.$transaction(async (tx) => {
          const existing = await tx.user.findUnique({
            where: { id: userId },
            include: { profile: true },
          });

          if (!existing || !existing.profile) {
            throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
          }

          const user =
            body.name !== undefined || normalizedEmail !== undefined
              ? await tx.user.update({
                  where: { id: userId },
                  data: {
                    ...(body.name !== undefined ? { name: body.name } : {}),
                    ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
                  },
                })
              : existing;

          const hasProfileUpdates =
            body.city !== undefined ||
            body.address !== undefined ||
            body.lat !== undefined ||
            body.lng !== undefined ||
            body.diet !== undefined ||
            body.allergens !== undefined ||
            body.budget !== undefined;

          const profile = hasProfileUpdates
            ? await tx.userProfile.update({
                where: { userId },
                data: {
                  ...(body.city !== undefined ? { city: body.city } : {}),
                  ...(body.address !== undefined ? { address: body.address } : {}),
                  ...(body.lat !== undefined ? { lat: body.lat } : {}),
                  ...(body.lng !== undefined ? { lng: body.lng } : {}),
                  ...(body.diet !== undefined ? { diet: body.diet } : {}),
                  ...(body.allergens !== undefined ? { allergens: body.allergens } : {}),
                  ...(body.budget !== undefined ? { budget: body.budget } : {}),
                },
              })
            : existing.profile;

          return { user, profile };
        });

        res.status(200).json({
          user: toPublicUser(updated.user),
          profile: toUserProfileResponse(updated.profile),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
