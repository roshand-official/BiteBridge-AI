import { z } from "zod";

export const CitySchema = z.enum([
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
]);
export type City = z.infer<typeof CitySchema>;

export const VegTypeSchema = z.enum(["veg", "egg", "nonveg"]);
export type VegType = z.infer<typeof VegTypeSchema>;

export const DietSchema = z.enum(["veg", "jain", "nonveg"]);
export type Diet = z.infer<typeof DietSchema>;

export const AllergenSchema = z.enum([
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
]);
export type Allergen = z.infer<typeof AllergenSchema>;

export const RestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: CitySchema,
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});
export type Restaurant = z.infer<typeof RestaurantSchema>;

export const DishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(AllergenSchema),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});
export type Dish = z.infer<typeof DishSchema>;

export const UserProfileSchema = z.object({
  diet: DietSchema,
  allergens: z.array(AllergenSchema),
  city: CitySchema,
  budget: z.number().int().positive().optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const IntentSchema = z.object({
  id: z.number().int().positive(),
  profile: UserProfileSchema,
  text: z.string().min(1),
  expect: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
});
export type Intent = z.infer<typeof IntentSchema>;

export const HealthStatusSchema = z.object({
  status: z.literal("ok"),
  service: z.string(),
  timestamp: z.string(),
  environment: z.string(),
});
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
