import { Router } from "express";
import { calculateDeliveryEta, validateCartForOrder } from "@bitebridge/core";
import type { PrismaClient } from "@bitebridge/db";
import {
  ConfirmHighValueOrderRequestSchema,
  HIGH_VALUE_ORDER_THRESHOLD,
  OrderHistoryQuerySchema,
  OrderParamsSchema,
  PlaceOrderRequestSchema,
  type ConfirmHighValueOrderRequest,
  type ConfirmHighValueOrderResponse,
  type OrderHistoryQuery,
  type OrderHistoryResponse,
  type OrderParams,
  type OrderPreviewResponse,
  type PlaceOrderRequest,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { createAuthenticateMiddleware } from "../middleware/authenticate.js";
import { AppError } from "../middleware/error-handler.js";
import { validateRequest } from "../middleware/validate-request.js";
import {
  computeCartSnapshotHash,
  generateConfirmationToken,
  generateHighValueConfirmationToken,
  hashConfirmationToken,
} from "../utils/confirmation.js";
import { toOrderResponse, toRestaurantSummary } from "../utils/serializers.js";

export function createOrdersRouter(env: ApiEnv, prisma: PrismaClient): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);

  router.post("/orders/preview", authenticate, async (req, res, next) => {
    try {
      const userId = req.auth!.userId;

      const [profile, cart] = await Promise.all([
        prisma.userProfile.findUnique({
          where: { userId },
          select: { diet: true, allergens: true, budget: true, lat: true, lng: true },
        }),
        prisma.cart.findFirst({
          where: { userId, status: "active" },
          include: {
            restaurant: true,
            items: {
              include: { dish: true },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
          },
        }),
      ]);

      if (!profile) {
        throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
      }

      const validation = validateCartForOrder({
        restaurant: cart?.restaurant ?? null,
        items: cart?.items ?? [],
        profile,
      });

      if (!validation.ok) {
        throw new AppError(validation.statusCode, validation.code, validation.message);
      }

      const activeCart = cart!;
      const restaurant = activeCart.restaurant!;
      const { rawToken, tokenHash } = generateConfirmationToken();
      const snapshotHash = computeCartSnapshotHash(
        restaurant.id,
        validation.summary.items,
        validation.summary.subtotal,
      );
      const expiresAt = new Date(Date.now() + env.ORDER_CONFIRMATION_TTL_SECONDS * 1000);

      await prisma.orderConfirmation.create({
        data: {
          userId,
          cartId: activeCart.id,
          cartVersion: activeCart.version,
          cartSnapshotHash: snapshotHash,
          totalAmount: validation.summary.subtotal,
          token: tokenHash,
          expiresAt,
        },
      });

      const eta = calculateDeliveryEta({
        estimatedPrepMinutes: validation.summary.estimatedPrepMinutes,
        restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
        customerCoords: { lat: profile.lat, lng: profile.lng },
      });

      const response: OrderPreviewResponse = {
        confirmationId: rawToken,
        expiresAt: expiresAt.toISOString(),
        cartId: activeCart.id,
        cartVersion: activeCart.version,
        restaurant: toRestaurantSummary(restaurant),
        items: validation.summary.items,
        subtotal: validation.summary.subtotal,
        totalItems: validation.summary.totalItems,
        requiresSecondConfirmation: validation.summary.subtotal > HIGH_VALUE_ORDER_THRESHOLD,
        estimatedPrepMinutes: eta.estimatedPrepMinutes,
        estimatedTravelMinutes: eta.estimatedTravelMinutes,
        estimatedTotalMinutes: eta.estimatedTotalMinutes,
        distanceKm: eta.distanceKm,
        etaBasis: eta.etaBasis,
      };

      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/orders/confirm-high-value",
    authenticate,
    validateRequest({ body: ConfirmHighValueOrderRequestSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const body = req.body as ConfirmHighValueOrderRequest;
        const tokenHash = hashConfirmationToken(body.confirmationId);

        const result = await prisma.$transaction(async (tx) => {
          const confirmation = await tx.orderConfirmation.findUnique({
            where: { token: tokenHash },
          });

          if (!confirmation) {
            throw new AppError(404, "INVALID_CONFIRMATION", "Invalid confirmation ID");
          }
          if (confirmation.userId !== userId) {
            throw new AppError(
              403,
              "CONFIRMATION_FORBIDDEN",
              "Confirmation does not belong to the authenticated user",
            );
          }
          if (confirmation.usedAt !== null) {
            throw new AppError(
              409,
              "CONFIRMATION_ALREADY_USED",
              "Confirmation has already been used",
            );
          }

          const now = new Date();
          if (confirmation.expiresAt.getTime() <= now.getTime()) {
            throw new AppError(410, "CONFIRMATION_EXPIRED", "Confirmation has expired");
          }
          if (confirmation.totalAmount <= HIGH_VALUE_ORDER_THRESHOLD) {
            throw new AppError(
              400,
              "HIGH_VALUE_CONFIRMATION_NOT_REQUIRED",
              `Second confirmation is only required for orders above ₹${HIGH_VALUE_ORDER_THRESHOLD}`,
            );
          }
          if (confirmation.secondTokenHash !== null) {
            throw new AppError(
              409,
              "HIGH_VALUE_ALREADY_CONFIRMED",
              "High-value second confirmation has already been issued for this preview",
            );
          }

          const [profile, cart] = await Promise.all([
            tx.userProfile.findUnique({
              where: { userId },
              select: { diet: true, allergens: true, budget: true },
            }),
            tx.cart.findFirst({
              where: {
                id: confirmation.cartId,
                userId,
                status: "active",
              },
              include: {
                restaurant: true,
                items: {
                  include: { dish: true },
                  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                },
              },
            }),
          ]);

          if (!profile) {
            throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
          }
          if (!cart || cart.version !== confirmation.cartVersion) {
            throw new AppError(
              409,
              "STALE_CONFIRMATION",
              "Cart has changed since preview; please request a new order preview",
            );
          }

          const validation = validateCartForOrder({
            restaurant: cart.restaurant,
            items: cart.items,
            profile,
          });
          if (!validation.ok) {
            throw new AppError(validation.statusCode, validation.code, validation.message);
          }

          const snapshotHash = computeCartSnapshotHash(
            cart.restaurant!.id,
            validation.summary.items,
            validation.summary.subtotal,
          );
          if (
            snapshotHash !== confirmation.cartSnapshotHash ||
            validation.summary.subtotal !== confirmation.totalAmount
          ) {
            throw new AppError(
              409,
              "STALE_CONFIRMATION",
              "Order prices or contents have changed since preview; please request a new order preview",
            );
          }

          const { rawToken, tokenHash: secondTokenHash } = generateHighValueConfirmationToken();

          const updated = await tx.orderConfirmation.updateMany({
            where: {
              id: confirmation.id,
              userId,
              usedAt: null,
              expiresAt: { gt: now },
              secondTokenHash: null,
            },
            data: {
              secondTokenHash,
              secondConfirmedAt: now,
            },
          });

          if (updated.count !== 1) {
            throw new AppError(
              409,
              "HIGH_VALUE_ALREADY_CONFIRMED",
              "High-value confirmation could not be issued; please request a new preview",
            );
          }

          return {
            confirmationId: body.confirmationId,
            secondConfirmationId: rawToken,
            expiresAt: confirmation.expiresAt.toISOString(),
          } satisfies ConfirmHighValueOrderResponse;
        });

        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/orders",
    authenticate,
    validateRequest({ body: PlaceOrderRequestSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const body = req.body as PlaceOrderRequest;
        const tokenHash = hashConfirmationToken(body.confirmationId);

        const createdOrder = await prisma.$transaction(
          async (tx) => {
            const confirmation = await tx.orderConfirmation.findUnique({
              where: { token: tokenHash },
            });

            if (!confirmation) {
              throw new AppError(404, "INVALID_CONFIRMATION", "Invalid confirmation ID");
            }

            if (confirmation.userId !== userId) {
              throw new AppError(
                403,
                "CONFIRMATION_FORBIDDEN",
                "Confirmation does not belong to the authenticated user",
              );
            }

            if (confirmation.usedAt !== null) {
              throw new AppError(
                409,
                "CONFIRMATION_ALREADY_USED",
                "Confirmation has already been used",
              );
            }

            const now = new Date();
            if (confirmation.expiresAt.getTime() <= now.getTime()) {
              throw new AppError(410, "CONFIRMATION_EXPIRED", "Confirmation has expired");
            }

            const [profile, cart] = await Promise.all([
              tx.userProfile.findUnique({
                where: { userId },
                select: {
                  diet: true,
                  allergens: true,
                  budget: true,
                  address: true,
                  city: true,
                  lat: true,
                  lng: true,
                },
              }),
              tx.cart.findFirst({
                where: {
                  id: confirmation.cartId,
                  userId,
                  status: "active",
                },
                include: {
                  restaurant: true,
                  items: {
                    include: { dish: true },
                    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                  },
                },
              }),
            ]);

            if (!profile) {
              throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
            }

            if (!cart || cart.version !== confirmation.cartVersion) {
              throw new AppError(
                409,
                "STALE_CONFIRMATION",
                "Cart has changed since preview; please request a new order preview",
              );
            }

            const validation = validateCartForOrder({
              restaurant: cart.restaurant,
              items: cart.items,
              profile,
            });

            if (!validation.ok) {
              throw new AppError(validation.statusCode, validation.code, validation.message);
            }

            const snapshotHash = computeCartSnapshotHash(
              cart.restaurant!.id,
              validation.summary.items,
              validation.summary.subtotal,
            );

            if (
              snapshotHash !== confirmation.cartSnapshotHash ||
              validation.summary.subtotal !== confirmation.totalAmount
            ) {
              throw new AppError(
                409,
                "STALE_CONFIRMATION",
                "Order prices or contents have changed since preview; please request a new order preview",
              );
            }

            if (validation.summary.subtotal > HIGH_VALUE_ORDER_THRESHOLD) {
              if (!body.secondConfirmationId) {
                throw new AppError(
                  409,
                  "HIGH_VALUE_CONFIRMATION_REQUIRED",
                  `Orders above ₹${HIGH_VALUE_ORDER_THRESHOLD} require a second explicit confirmation`,
                );
              }
              const providedSecondHash = hashConfirmationToken(body.secondConfirmationId);
              if (
                !confirmation.secondTokenHash ||
                providedSecondHash !== confirmation.secondTokenHash
              ) {
                throw new AppError(
                  403,
                  "INVALID_HIGH_VALUE_CONFIRMATION",
                  "Invalid high-value second confirmation ID",
                );
              }
            }

            const consumed = await tx.orderConfirmation.updateMany({
              where: {
                id: confirmation.id,
                userId,
                usedAt: null,
                expiresAt: { gt: now },
                ...(validation.summary.subtotal > HIGH_VALUE_ORDER_THRESHOLD
                  ? { secondTokenHash: confirmation.secondTokenHash }
                  : {}),
              },
              data: { usedAt: now },
            });

            if (consumed.count !== 1) {
              throw new AppError(
                409,
                "CONFIRMATION_ALREADY_USED",
                "Confirmation has already been used or expired",
              );
            }

            const clearedCart = await tx.cart.updateMany({
              where: {
                id: cart.id,
                userId,
                version: confirmation.cartVersion,
                status: "active",
              },
              data: {
                restaurantId: null,
                version: { increment: 1 },
              },
            });

            if (clearedCart.count !== 1) {
              throw new AppError(
                409,
                "STALE_CONFIRMATION",
                "Cart was modified concurrently; please request a new order preview",
              );
            }

            await tx.cartItem.deleteMany({
              where: { cartId: cart.id },
            });

            const deliveryAddress = body.deliveryAddress ?? profile.address ?? profile.city;
            const eta = calculateDeliveryEta({
              estimatedPrepMinutes: validation.summary.estimatedPrepMinutes,
              restaurantCoords: {
                lat: cart.restaurant!.lat,
                lng: cart.restaurant!.lng,
              },
              customerCoords: { lat: profile.lat, lng: profile.lng },
            });

            return tx.order.create({
              data: {
                userId,
                restaurantId: cart.restaurant!.id,
                cartId: cart.id,
                confirmationId: confirmation.id,
                deliveryAddress,
                totalAmount: validation.summary.subtotal,
                estimatedPrepMinutes: eta.estimatedPrepMinutes,
                estimatedTravelMinutes: eta.estimatedTravelMinutes,
                estimatedTotalMinutes: eta.estimatedTotalMinutes,
                distanceKm: eta.distanceKm,
                etaBasis: eta.etaBasis,
                status: "PLACED",
                items: {
                  create: validation.summary.items.map((item) => ({
                    dishId: item.dishId,
                    dishName: item.dishName,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                  })),
                },
              },
              include: { items: true },
            });
          },
        );

        res.status(201).json(toOrderResponse(createdOrder));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/orders",
    authenticate,
    validateRequest({ query: OrderHistoryQuerySchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const query = req.query as unknown as OrderHistoryQuery;
        const skip = (query.page - 1) * query.limit;

        const [total, orders] = await Promise.all([
          prisma.order.count({ where: { userId } }),
          prisma.order.findMany({
            where: { userId },
            include: { items: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: query.limit,
          }),
        ]);

        const response: OrderHistoryResponse = {
          orders: orders.map(toOrderResponse),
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
    "/orders/:orderId",
    authenticate,
    validateRequest({ params: OrderParamsSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const { orderId } = req.params as unknown as OrderParams;

        const order = await prisma.order.findUnique({
          where: { id: orderId },
          include: { items: true },
        });

        if (!order) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        }
        if (order.userId !== userId) {
          throw new AppError(
            403,
            "ORDER_FORBIDDEN",
            "Order does not belong to the authenticated user",
          );
        }

        res.status(200).json(toOrderResponse(order));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/orders/:orderId/cancel",
    authenticate,
    validateRequest({ params: OrderParamsSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const { orderId } = req.params as unknown as OrderParams;

        const cancelledOrder = await prisma.$transaction(async (tx) => {
          const existing = await tx.order.findUnique({
            where: { id: orderId },
            include: { items: true },
          });

          if (!existing) {
            throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
          }
          if (existing.userId !== userId) {
            throw new AppError(
              403,
              "ORDER_FORBIDDEN",
              "Order does not belong to the authenticated user",
            );
          }
          if (existing.status === "cancelled") {
            throw new AppError(409, "ORDER_ALREADY_CANCELLED", "Order is already cancelled");
          }
          if (!["PLACED", "pending_confirmation", "confirmed"].includes(existing.status)) {
            throw new AppError(
              409,
              "ORDER_CANNOT_BE_CANCELLED",
              `Order cannot be cancelled in status '${existing.status}'`,
            );
          }

          const updated = await tx.order.updateMany({
            where: {
              id: orderId,
              userId,
              status: { in: ["PLACED", "pending_confirmation", "confirmed"] },
            },
            data: { status: "cancelled" },
          });

          if (updated.count !== 1) {
            throw new AppError(
              409,
              "ORDER_CANNOT_BE_CANCELLED",
              "Order status changed concurrently and could not be cancelled",
            );
          }

          return {
            ...existing,
            status: "cancelled" as const,
          };
        });

        res.status(200).json(toOrderResponse(cancelledOrder));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
