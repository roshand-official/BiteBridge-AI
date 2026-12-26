import { Router } from "express";
import { buildMenuDishWhere, buildRestaurantSearchWhere } from "@bitebridge/core";
import type { PrismaClient } from "@bitebridge/db";
import {
  RestaurantMenuParamsSchema,
  RestaurantMenuQuerySchema,
  RestaurantSearchQuerySchema,
  type RestaurantMenuParams,
  type RestaurantMenuQuery,
  type RestaurantMenuResponse,
  type RestaurantSearchQuery,
  type RestaurantSearchResponse,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { createAuthenticateMiddleware } from "../middleware/authenticate.js";
import { AppError } from "../middleware/error-handler.js";
import { validateRequest } from "../middleware/validate-request.js";
import { toDishMenuItem, toRestaurantSummary } from "../utils/serializers.js";

export function createRestaurantsRouter(env: ApiEnv, prisma: PrismaClient): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);

  router.get(
    "/restaurants",
    authenticate,
    validateRequest({ query: RestaurantSearchQuerySchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const query = req.query as unknown as RestaurantSearchQuery;

        const profile = await prisma.userProfile.findUnique({
          where: { userId },
          select: { diet: true, allergens: true, budget: true },
        });
        if (!profile) {
          throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
        }

        const where = buildRestaurantSearchWhere(query);
        const skip = (query.page - 1) * query.limit;

        const [total, restaurants] = await Promise.all([
          prisma.restaurant.count({ where }),
          prisma.restaurant.findMany({
            where,
            orderBy: [{ rating: "desc" }, { id: "asc" }],
            skip,
            take: query.limit,
          }),
        ]);

        const response: RestaurantSearchResponse = {
          restaurants: restaurants.map(toRestaurantSummary),
          pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
          },
        };

        res.status(200).json(response);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/restaurants/:restaurantId/menu",
    authenticate,
    validateRequest({
      params: RestaurantMenuParamsSchema,
      query: RestaurantMenuQuerySchema,
    }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const { restaurantId } = req.params as unknown as RestaurantMenuParams;
        const query = req.query as unknown as RestaurantMenuQuery;

        const [profile, restaurant] = await Promise.all([
          prisma.userProfile.findUnique({
            where: { userId },
            select: { diet: true, allergens: true, budget: true },
          }),
          prisma.restaurant.findUnique({
            where: { id: restaurantId },
          }),
        ]);

        if (!profile) {
          throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
        }
        if (!restaurant) {
          throw new AppError(404, "RESTAURANT_NOT_FOUND", "Restaurant not found");
        }
        if (!restaurant.isOpen) {
          throw new AppError(409, "RESTAURANT_CLOSED", "Restaurant is currently closed");
        }

        const { where, constraints } = buildMenuDishWhere(restaurantId, profile, query);
        const skip = (query.page - 1) * query.limit;

        if (constraints.impossible) {
          const emptyResponse: RestaurantMenuResponse = {
            restaurant: toRestaurantSummary(restaurant),
            dishes: [],
            pagination: {
              page: query.page,
              limit: query.limit,
              total: 0,
              totalPages: 0,
            },
          };
          res.status(200).json(emptyResponse);
          return;
        }

        const [total, dishes] = await Promise.all([
          prisma.dish.count({ where }),
          prisma.dish.findMany({
            where,
            orderBy: [{ name: "asc" }, { id: "asc" }],
            skip,
            take: query.limit,
          }),
        ]);

        const response: RestaurantMenuResponse = {
          restaurant: toRestaurantSummary(restaurant),
          dishes: dishes.map(toDishMenuItem),
          pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
          },
        };

        res.status(200).json(response);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
