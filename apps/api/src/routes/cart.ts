import { Router } from "express";
import { checkDishCartEligibility, type GuardrailProfile } from "@bitebridge/core";
import { Prisma, type PrismaClient } from "@bitebridge/db";
import {
  AddCartItemRequestSchema,
  CartItemParamsSchema,
  MAX_CART_ITEM_QUANTITY,
  UpdateCartItemRequestSchema,
  type AddCartItemRequest,
  type CartItemParams,
  type UpdateCartItemRequest,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { createAuthenticateMiddleware } from "../middleware/authenticate.js";
import { AppError } from "../middleware/error-handler.js";
import { validateRequest } from "../middleware/validate-request.js";
import {
  toCartResponse,
  toEmptyCartResponse,
  type CartWithRelations,
} from "../utils/serializers.js";

type DbExecutor = Prisma.TransactionClient | PrismaClient;

async function loadActiveCart(db: DbExecutor, userId: string): Promise<CartWithRelations | null> {
  return db.cart.findFirst({
    where: { userId, status: "active" },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
}

async function loadUserGuardrailProfile(
  db: DbExecutor,
  userId: string,
): Promise<GuardrailProfile> {
  const profile = await db.userProfile.findUnique({
    where: { userId },
    select: { diet: true, allergens: true, budget: true },
  });
  if (!profile) {
    throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
  }
  return profile;
}

function assertCartEligibility(
  dish: {
    vegType: "veg" | "egg" | "nonveg";
    jainFriendly: boolean;
    allergens: string[];
    price: number;
  },
  profile: GuardrailProfile,
  projectedSubtotal: number,
): void {
  const result = checkDishCartEligibility(dish, profile, projectedSubtotal);
  if (!result.ok) {
    throw new AppError(422, result.code, result.message);
  }
}

async function lockUserForCartMutation(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
}

async function bumpCartVersion(
  tx: Prisma.TransactionClient,
  cartId: string,
  expectedVersion: number,
  extraData?: Prisma.CartUncheckedUpdateManyInput,
): Promise<void> {
  const updated = await tx.cart.updateMany({
    where: { id: cartId, version: expectedVersion },
    data: {
      ...extraData,
      version: { increment: 1 },
    },
  });

  if (updated.count !== 1) {
    throw new AppError(409, "CART_CONFLICT", "Cart was modified concurrently; please retry");
  }
}

export function createCartRouter(env: ApiEnv, prisma: PrismaClient): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);

  router.get("/cart", authenticate, async (req, res, next) => {
    try {
      const userId = req.auth!.userId;
      const cart = await loadActiveCart(prisma, userId);

      res.status(200).json(cart ? toCartResponse(cart) : toEmptyCartResponse());
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/cart/items",
    authenticate,
    validateRequest({ body: AddCartItemRequestSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const body = req.body as AddCartItemRequest;

        const updatedCart = await prisma.$transaction(
          async (tx) => {
            await lockUserForCartMutation(tx, userId);
            const [profile, dish, existingCart] = await Promise.all([
              loadUserGuardrailProfile(tx, userId),
              tx.dish.findUnique({
                where: { id: body.dishId },
                include: { restaurant: true },
              }),
              loadActiveCart(tx, userId),
            ]);

            if (!dish) {
              throw new AppError(404, "DISH_NOT_FOUND", "Dish not found");
            }
            if (!dish.restaurant.isOpen) {
              throw new AppError(
                409,
                "RESTAURANT_CLOSED",
                "Cannot add dishes from a closed restaurant",
              );
            }

            if (!existingCart) {
              const projectedSubtotal = dish.price * body.quantity;
              assertCartEligibility(dish, profile, projectedSubtotal);

              await tx.cart.create({
                data: {
                  userId,
                  restaurantId: dish.restaurantId,
                  version: 1,
                  status: "active",
                  items: {
                    create: {
                      dishId: dish.id,
                      quantity: body.quantity,
                      unitPrice: dish.price,
                    },
                  },
                },
              });
            } else {
              if (
                existingCart.restaurantId !== null &&
                existingCart.restaurantId !== dish.restaurantId &&
                existingCart.items.length > 0
              ) {
                throw new AppError(
                  409,
                  "DIFFERENT_RESTAURANT_CONFLICT",
                  "Your cart contains items from another restaurant. Clear your cart before adding items from a different restaurant.",
                );
              }

              const existingItem = existingCart.items.find((item) => item.dishId === dish.id);
              const nextQuantity = existingItem
                ? existingItem.quantity + body.quantity
                : body.quantity;

              if (nextQuantity > MAX_CART_ITEM_QUANTITY) {
                throw new AppError(
                  400,
                  "INVALID_QUANTITY",
                  `Quantity for a single dish cannot exceed ${MAX_CART_ITEM_QUANTITY}`,
                );
              }

              const otherItemsSubtotal = existingCart.items
                .filter((item) => item.dishId !== dish.id)
                .reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
              const projectedSubtotal = otherItemsSubtotal + dish.price * nextQuantity;

              assertCartEligibility(dish, profile, projectedSubtotal);

              if (existingItem) {
                await tx.cartItem.update({
                  where: { id: existingItem.id },
                  data: {
                    quantity: nextQuantity,
                    unitPrice: dish.price,
                  },
                });
              } else {
                await tx.cartItem.create({
                  data: {
                    cartId: existingCart.id,
                    dishId: dish.id,
                    quantity: nextQuantity,
                    unitPrice: dish.price,
                  },
                });
              }

              await bumpCartVersion(tx, existingCart.id, existingCart.version, {
                restaurantId: dish.restaurantId,
              });
            }

            const refreshed = await loadActiveCart(tx, userId);
            if (!refreshed) {
              throw new AppError(500, "INTERNAL_SERVER_ERROR", "Failed to load updated cart");
            }
            return refreshed;
          },
        );

        res.status(200).json(toCartResponse(updatedCart));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/cart/items/:dishId",
    authenticate,
    validateRequest({
      params: CartItemParamsSchema,
      body: UpdateCartItemRequestSchema,
    }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const { dishId } = req.params as unknown as CartItemParams;
        const body = req.body as UpdateCartItemRequest;

        const updatedCart = await prisma.$transaction(
          async (tx) => {
            await lockUserForCartMutation(tx, userId);
            const [profile, existingCart] = await Promise.all([
              loadUserGuardrailProfile(tx, userId),
              loadActiveCart(tx, userId),
            ]);

            if (!existingCart) {
              throw new AppError(404, "CART_ITEM_NOT_FOUND", "Item not found in cart");
            }

            const existingItem = existingCart.items.find((item) => item.dishId === dishId);
            if (!existingItem) {
              throw new AppError(404, "CART_ITEM_NOT_FOUND", "Item not found in cart");
            }

            if (existingCart.restaurant && !existingCart.restaurant.isOpen) {
              throw new AppError(
                409,
                "RESTAURANT_CLOSED",
                "Cannot update items from a closed restaurant",
              );
            }

            const otherItemsSubtotal = existingCart.items
              .filter((item) => item.dishId !== dishId)
              .reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
            const projectedSubtotal =
              otherItemsSubtotal + existingItem.dish.price * body.quantity;

            assertCartEligibility(existingItem.dish, profile, projectedSubtotal);

            await tx.cartItem.update({
              where: { id: existingItem.id },
              data: {
                quantity: body.quantity,
                unitPrice: existingItem.dish.price,
              },
            });

            await bumpCartVersion(tx, existingCart.id, existingCart.version);

            const refreshed = await loadActiveCart(tx, userId);
            if (!refreshed) {
              throw new AppError(500, "INTERNAL_SERVER_ERROR", "Failed to load updated cart");
            }
            return refreshed;
          },
        );

        res.status(200).json(toCartResponse(updatedCart));
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/cart/items/:dishId",
    authenticate,
    validateRequest({ params: CartItemParamsSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const { dishId } = req.params as unknown as CartItemParams;

        const updatedCart = await prisma.$transaction(
          async (tx) => {
            await lockUserForCartMutation(tx, userId);
            const existingCart = await loadActiveCart(tx, userId);
            if (!existingCart) {
              throw new AppError(404, "CART_ITEM_NOT_FOUND", "Item not found in cart");
            }

            const existingItem = existingCart.items.find((item) => item.dishId === dishId);
            if (!existingItem) {
              throw new AppError(404, "CART_ITEM_NOT_FOUND", "Item not found in cart");
            }

            await tx.cartItem.delete({
              where: { id: existingItem.id },
            });

            const remainingCount = existingCart.items.length - 1;
            await bumpCartVersion(tx, existingCart.id, existingCart.version, {
              ...(remainingCount === 0 ? { restaurantId: null } : {}),
            });

            return loadActiveCart(tx, userId);
          },
        );

        res.status(200).json(updatedCart ? toCartResponse(updatedCart) : toEmptyCartResponse());
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete("/cart", authenticate, async (req, res, next) => {
    try {
      const userId = req.auth!.userId;

      const updatedCart = await prisma.$transaction(
        async (tx) => {
          await lockUserForCartMutation(tx, userId);
          const existingCart = await loadActiveCart(tx, userId);
          if (!existingCart) {
            return null;
          }

          if (existingCart.items.length > 0 || existingCart.restaurantId !== null) {
            await tx.cartItem.deleteMany({
              where: { cartId: existingCart.id },
            });

            await bumpCartVersion(tx, existingCart.id, existingCart.version, {
              restaurantId: null,
            });
          }

          return loadActiveCart(tx, userId);
        },
      );

      res.status(200).json(updatedCart ? toCartResponse(updatedCart) : toEmptyCartResponse());
    } catch (error) {
      next(error);
    }
  });

  return router;
}
