import { MAX_CART_ITEM_QUANTITY, type VegType } from "@bitebridge/shared";
import { checkDishCartEligibility, type GuardrailProfile } from "./guardrails.js";

export interface CartSnapshotItem {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderEvaluationItem {
  dishId: string;
  quantity: number;
  dish: {
    id: string;
    restaurantId: string;
    name: string;
    vegType: VegType;
    jainFriendly: boolean;
    allergens: string[];
    price: number;
    prepMinutes: number;
  };
}

export interface ValidatedOrderSummary {
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    vegType: VegType;
    jainFriendly: boolean;
    prepMinutes: number;
  }>;
  subtotal: number;
  totalItems: number;
  estimatedPrepMinutes: number;
}

export type CartOrderValidationResult =
  | { ok: true; summary: ValidatedOrderSummary }
  | {
      ok: false;
      statusCode: number;
      code:
        | "CART_EMPTY"
        | "RESTAURANT_MISMATCH"
        | "RESTAURANT_CLOSED"
        | "INVALID_QUANTITY"
        | "DIETARY_RESTRICTION"
        | "ALLERGEN_RESTRICTION"
        | "BUDGET_EXCEEDED";
      message: string;
    };

/**
 * Validates cart contents against live DB restaurant/dish state and the user's
 * saved profile guardrails, recalculating totals from live DB prices.
 */
export function validateCartForOrder(params: {
  restaurant: { id: string; isOpen: boolean } | null;
  items: readonly OrderEvaluationItem[];
  profile: GuardrailProfile;
}): CartOrderValidationResult {
  const { restaurant, items, profile } = params;

  if (!restaurant || items.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      code: "CART_EMPTY",
      message: "Your cart is empty",
    };
  }

  if (!restaurant.isOpen) {
    return {
      ok: false,
      statusCode: 409,
      code: "RESTAURANT_CLOSED",
      message: "Restaurant is currently closed",
    };
  }

  let subtotal = 0;
  let totalItems = 0;
  let estimatedPrepMinutes = 0;

  const evaluatedItems: ValidatedOrderSummary["items"] = [];

  for (const item of items) {
    if (item.dish.restaurantId !== restaurant.id) {
      return {
        ok: false,
        statusCode: 409,
        code: "RESTAURANT_MISMATCH",
        message: "Cart items must belong to a single restaurant",
      };
    }

    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_CART_ITEM_QUANTITY) {
      return {
        ok: false,
        statusCode: 400,
        code: "INVALID_QUANTITY",
        message: `Quantity for ${item.dish.name} must be between 1 and ${MAX_CART_ITEM_QUANTITY}`,
      };
    }

    const lineTotal = item.dish.price * item.quantity;
    subtotal += lineTotal;
    totalItems += item.quantity;
    if (item.dish.prepMinutes > estimatedPrepMinutes) {
      estimatedPrepMinutes = item.dish.prepMinutes;
    }

    const eligibility = checkDishCartEligibility(item.dish, profile, subtotal);
    if (!eligibility.ok) {
      return {
        ok: false,
        statusCode: 422,
        code: eligibility.code,
        message: eligibility.message,
      };
    }

    evaluatedItems.push({
      dishId: item.dish.id,
      dishName: item.dish.name,
      quantity: item.quantity,
      unitPrice: item.dish.price,
      lineTotal,
      vegType: item.dish.vegType,
      jainFriendly: item.dish.jainFriendly,
      prepMinutes: item.dish.prepMinutes,
    });
  }

  return {
    ok: true,
    summary: {
      items: evaluatedItems,
      subtotal,
      totalItems,
      estimatedPrepMinutes,
    },
  };
}
