import type { PrismaClient, User, UserProfile } from "@bitebridge/db";
import type { PublicUser, UserProfileResponse } from "@bitebridge/shared";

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

export type DbClient = PrismaClient;
