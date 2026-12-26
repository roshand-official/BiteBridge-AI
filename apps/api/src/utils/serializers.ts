import type { Dish, PrismaClient, Restaurant, User, UserProfile } from "@bitebridge/db";
import type {
  City,
  DishMenuItem,
  PublicUser,
  RestaurantSummary,
  UserProfileResponse,
} from "@bitebridge/shared";

export function toPublicUser(user: Pick<User, "id" | "name" | "email" | "createdAt">): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toUserProfileResponse(profile: UserProfile): UserProfileResponse {
  return {
    id: profile.id,
    userId: profile.userId,
    city: profile.city,
    address: profile.address,
    diet: profile.diet,
    allergens: profile.allergens as UserProfileResponse["allergens"],
    budget: profile.budget,
  };
}

export function toRestaurantSummary(restaurant: Restaurant): RestaurantSummary {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city as City,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    isOpen: restaurant.isOpen,
    priceBand: restaurant.priceBand,
  };
}

export function toDishMenuItem(dish: Dish): DishMenuItem {
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: dish.name,
    description: null,
    price: dish.price,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    allergens: dish.allergens as DishMenuItem["allergens"],
    spiceLevel: dish.spiceLevel,
    prepMinutes: dish.prepMinutes,
    rating: dish.rating,
  };
}

export type DbClient = PrismaClient;
