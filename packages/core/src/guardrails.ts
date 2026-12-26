import type { Prisma, UserProfile } from "@bitebridge/db";
import type {
  Allergen,
  Diet,
  RestaurantMenuQuery,
  RestaurantSearchQuery,
  VegType,
} from "@bitebridge/shared";

export type GuardrailProfile = Pick<UserProfile, "diet" | "allergens" | "budget">;

export interface EffectiveMenuConstraints {
  impossible: boolean;
  allowedVegTypes: VegType[];
  requireJainFriendly?: boolean;
  excludedAllergens: Allergen[];
  effectiveMaxPrice?: number;
  searchTerm?: string;
  spiceLevel?: number;
  maxSpiceLevel?: number;
}

const DIET_ALLOWED_VEG_TYPES: Record<Diet, readonly VegType[]> = {
  veg: ["veg"],
  jain: ["veg"],
  eggetarian: ["veg", "egg"],
  nonveg: ["veg", "egg", "nonveg"],
};

/**
 * Resolves the effective menu filtering constraints by intersecting any
 * client-supplied query filters with the authenticated user's saved profile.
 *
 * Security / safety invariants:
 * - Client-supplied parameters can only narrow results, never relax saved
 *   diet, allergen, or budget restrictions.
 * - Restaurant and dish descriptions are untrusted catalog data and must never
 *   be parsed or interpreted as instructions.
 */
export function resolveEffectiveMenuConstraints(
  profile: GuardrailProfile,
  query: RestaurantMenuQuery,
): EffectiveMenuConstraints {
  const baseAllowed = DIET_ALLOWED_VEG_TYPES[profile.diet as Diet] ?? ["veg"];
  const allowedVegTypes = query.vegType
    ? baseAllowed.filter((vegType) => vegType === query.vegType)
    : [...baseAllowed];

  let impossible = allowedVegTypes.length === 0;

  let requireJainFriendly: boolean | undefined = query.jainFriendly;
  if (profile.diet === "jain") {
    if (query.jainFriendly === false) {
      impossible = true;
    }
    requireJainFriendly = true;
  }

  const excludedAllergens = Array.from(new Set(profile.allergens as Allergen[]));

  const effectiveMaxPrice =
    profile.budget !== null && profile.budget !== undefined
      ? query.maxPrice !== undefined
        ? Math.min(query.maxPrice, profile.budget)
        : profile.budget
      : query.maxPrice;

  if (
    query.spiceLevel !== undefined &&
    query.maxSpiceLevel !== undefined &&
    query.spiceLevel > query.maxSpiceLevel
  ) {
    impossible = true;
  }

  return {
    impossible,
    allowedVegTypes,
    requireJainFriendly,
    excludedAllergens,
    effectiveMaxPrice,
    searchTerm: query.name ?? query.q,
    spiceLevel: query.spiceLevel,
    maxSpiceLevel: query.maxSpiceLevel,
  };
}

/**
 * Builds the Prisma WHERE clause for orderable restaurant search.
 * Always enforces `isOpen: true` so closed restaurants are excluded.
 */
export function buildRestaurantSearchWhere(
  query: RestaurantSearchQuery,
): Prisma.RestaurantWhereInput {
  const searchName = query.name ?? query.q;

  return {
    isOpen: true,
    ...(query.city !== undefined ? { city: query.city } : {}),
    ...(query.cuisine !== undefined
      ? { cuisine: { contains: query.cuisine, mode: "insensitive" } }
      : {}),
    ...(query.minRating !== undefined ? { rating: { gte: query.minRating } } : {}),
    ...(query.priceBand !== undefined ? { priceBand: query.priceBand } : {}),
    ...(searchName !== undefined
      ? { name: { contains: searchName, mode: "insensitive" } }
      : {}),
  };
}

/**
 * Builds the Prisma WHERE clause for menu retrieval with backend-enforced
 * dietary, Jain, allergen, and budget guardrails.
 */
export function buildMenuDishWhere(
  restaurantId: string,
  profile: GuardrailProfile,
  query: RestaurantMenuQuery,
): { where: Prisma.DishWhereInput; constraints: EffectiveMenuConstraints } {
  const constraints = resolveEffectiveMenuConstraints(profile, query);

  const spiceFilter: Prisma.IntFilter | undefined =
    constraints.spiceLevel !== undefined
      ? { equals: constraints.spiceLevel }
      : constraints.maxSpiceLevel !== undefined
        ? { lte: constraints.maxSpiceLevel }
        : undefined;

  const where: Prisma.DishWhereInput = {
    restaurantId,
    vegType: { in: constraints.allowedVegTypes },
    ...(constraints.requireJainFriendly !== undefined
      ? { jainFriendly: constraints.requireJainFriendly }
      : {}),
    ...(constraints.excludedAllergens.length > 0
      ? { NOT: { allergens: { hasSome: constraints.excludedAllergens } } }
      : {}),
    ...(constraints.effectiveMaxPrice !== undefined
      ? { price: { lte: constraints.effectiveMaxPrice } }
      : {}),
    ...(constraints.searchTerm !== undefined
      ? { name: { contains: constraints.searchTerm, mode: "insensitive" } }
      : {}),
    ...(spiceFilter !== undefined ? { spiceLevel: spiceFilter } : {}),
  };

  return { where, constraints };
}

/**
 * Checks whether a single dish satisfies the user's saved profile guardrails.
 */
export function isDishEligibleForProfile(
  dish: {
    vegType: VegType;
    jainFriendly: boolean;
    allergens: readonly string[];
    price: number;
  },
  profile: GuardrailProfile,
): boolean {
  const allowedVegTypes = DIET_ALLOWED_VEG_TYPES[profile.diet as Diet] ?? ["veg"];
  if (!allowedVegTypes.includes(dish.vegType)) {
    return false;
  }

  if (profile.diet === "jain" && !dish.jainFriendly) {
    return false;
  }

  if (profile.allergens.some((allergen) => dish.allergens.includes(allergen))) {
    return false;
  }

  if (profile.budget !== null && profile.budget !== undefined && dish.price > profile.budget) {
    return false;
  }

  return true;
}

export type CartEligibilityResult =
  | { ok: true }
  | {
      ok: false;
      code: "DIETARY_RESTRICTION" | "ALLERGEN_RESTRICTION" | "BUDGET_EXCEEDED";
      message: string;
    };

/**
 * Validates whether a dish and projected cart subtotal satisfy the user's
 * saved dietary, Jain, allergen, and budget guardrails.
 */
export function checkDishCartEligibility(
  dish: {
    vegType: VegType;
    jainFriendly: boolean;
    allergens: readonly string[];
    price: number;
  },
  profile: GuardrailProfile,
  projectedSubtotal: number,
): CartEligibilityResult {
  const allowedVegTypes = DIET_ALLOWED_VEG_TYPES[profile.diet as Diet] ?? ["veg"];
  if (!allowedVegTypes.includes(dish.vegType)) {
    return {
      ok: false,
      code: "DIETARY_RESTRICTION",
      message: `Dish is not compatible with your saved '${profile.diet}' dietary preference`,
    };
  }

  if (profile.diet === "jain" && !dish.jainFriendly) {
    return {
      ok: false,
      code: "DIETARY_RESTRICTION",
      message: "Dish is not marked Jain-friendly for your saved 'jain' dietary preference",
    };
  }

  const matchedAllergens = profile.allergens.filter((allergen) =>
    dish.allergens.includes(allergen),
  );
  if (matchedAllergens.length > 0) {
    return {
      ok: false,
      code: "ALLERGEN_RESTRICTION",
      message: `Dish contains allergen(s) excluded by your profile: ${matchedAllergens.join(", ")}`,
    };
  }

  if (
    profile.budget !== null &&
    profile.budget !== undefined &&
    projectedSubtotal > profile.budget
  ) {
    return {
      ok: false,
      code: "BUDGET_EXCEEDED",
      message: `Cart subtotal (₹${projectedSubtotal}) exceeds your saved budget of ₹${profile.budget}`,
    };
  }

  return { ok: true };
}
