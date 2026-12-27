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

export const DietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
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

export const RegisterRequestSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    email: z.string().trim().email("Valid email is required").max(255),
    password: z.string().min(8, "Password must be at least 8 characters").max(128),
    city: CitySchema,
    address: z.string().trim().min(1).max(500).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    diet: DietSchema.default("veg"),
    allergens: z.array(AllergenSchema).default([]),
    budget: z.number().int().positive().optional(),
  })
  .refine((data) => (data.lat === undefined) === (data.lng === undefined), {
    message: "Both lat and lng must be provided together",
  });
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const UpdateProfileRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().max(255).optional(),
    city: CitySchema.optional(),
    address: z.string().trim().min(1).max(500).nullable().optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    diet: DietSchema.optional(),
    allergens: z.array(AllergenSchema).optional(),
    budget: z.number().int().positive().nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one profile field must be provided",
  })
  .refine(
    (data) => {
      if (data.lat === undefined && data.lng === undefined) return true;
      if (data.lat === null && data.lng === null) return true;
      return typeof data.lat === "number" && typeof data.lng === "number";
    },
    {
      message: "Both lat and lng must be provided together (or both set to null)",
    },
  );
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const PublicUserSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string().email(),
  createdAt: z.string(),
});
export type PublicUser = z.infer<typeof PublicUserSchema>;

export const UserProfileResponseSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  city: z.string(),
  address: z.string().nullable(),
  diet: DietSchema,
  allergens: z.array(AllergenSchema),
  budget: z.number().int().positive().nullable(),
});
export type UserProfileResponse = z.infer<typeof UserProfileResponseSchema>;

export const AuthResponseSchema = z.object({
  token: z.string(),
  expiresIn: z.string(),
  user: PublicUserSchema,
  profile: UserProfileResponseSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

const queryNumber = (schema: z.ZodNumber) =>
  z.preprocess((val) => {
    if (val === undefined) return undefined;
    if (typeof val === "number") return val;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed === "") return val;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : val;
    }
    return val;
  }, schema);

const queryBoolean = z.preprocess((val) => {
  if (val === undefined) return undefined;
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const normalized = val.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return val;
}, z.boolean());

export const RestaurantSearchQuerySchema = z.object({
  city: CitySchema.optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  minRating: queryNumber(z.number().min(0).max(5)).optional(),
  priceBand: queryNumber(z.number().int().min(1).max(4)).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  page: queryNumber(z.number().int().min(1)).default(1),
  limit: queryNumber(z.number().int().min(1).max(50)).default(20),
});
export type RestaurantSearchQuery = z.infer<typeof RestaurantSearchQuerySchema>;

export const RestaurantMenuParamsSchema = z.object({
  restaurantId: z.string().trim().min(1).max(16),
});
export type RestaurantMenuParams = z.infer<typeof RestaurantMenuParamsSchema>;

export const RestaurantMenuQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  vegType: VegTypeSchema.optional(),
  jainFriendly: queryBoolean.optional(),
  maxPrice: queryNumber(z.number().int().positive()).optional(),
  spiceLevel: queryNumber(z.number().int().min(0).max(5)).optional(),
  maxSpiceLevel: queryNumber(z.number().int().min(0).max(5)).optional(),
  page: queryNumber(z.number().int().min(1)).default(1),
  limit: queryNumber(z.number().int().min(1).max(100)).default(50),
});
export type RestaurantMenuQuery = z.infer<typeof RestaurantMenuQuerySchema>;

export const PaginationMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
});
export type PaginationMeta = z.infer<typeof PaginationMetaSchema>;

export const RestaurantSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: CitySchema,
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  openHours: z.string().min(1),
  isOpen: z.boolean(),
  priceBand: z.number().int().min(1).max(4),
});
export type RestaurantSummary = z.infer<typeof RestaurantSummarySchema>;

export const RestaurantSearchResponseSchema = z.object({
  restaurants: z.array(RestaurantSummarySchema),
  pagination: PaginationMetaSchema,
});
export type RestaurantSearchResponse = z.infer<typeof RestaurantSearchResponseSchema>;

export const DishMenuItemSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  price: z.number().int().positive(),
  vegType: VegTypeSchema,
  jainFriendly: z.boolean(),
  allergens: z.array(AllergenSchema),
  spiceLevel: z.number().int().min(0).max(5),
  prepMinutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});
export type DishMenuItem = z.infer<typeof DishMenuItemSchema>;

export const RestaurantMenuResponseSchema = z.object({
  restaurant: RestaurantSummarySchema,
  dishes: z.array(DishMenuItemSchema),
  pagination: PaginationMetaSchema,
});
export type RestaurantMenuResponse = z.infer<typeof RestaurantMenuResponseSchema>;

export const MAX_CART_ITEM_QUANTITY = 20;

export const AddCartItemRequestSchema = z.object({
  dishId: z.string().trim().min(1, "Dish ID is required").max(16),
  quantity: z
    .number()
    .int("Quantity must be an integer")
    .min(1, "Quantity must be at least 1")
    .max(MAX_CART_ITEM_QUANTITY, `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`),
});
export type AddCartItemRequest = z.infer<typeof AddCartItemRequestSchema>;

export const CartItemParamsSchema = z.object({
  dishId: z.string().trim().min(1, "Dish ID is required").max(16),
});
export type CartItemParams = z.infer<typeof CartItemParamsSchema>;

export const UpdateCartItemRequestSchema = z.object({
  quantity: z
    .number()
    .int("Quantity must be an integer")
    .min(1, "Quantity must be at least 1")
    .max(MAX_CART_ITEM_QUANTITY, `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`),
});
export type UpdateCartItemRequest = z.infer<typeof UpdateCartItemRequestSchema>;

export const CartItemResponseSchema = z.object({
  id: z.string().uuid(),
  dishId: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPrice: z.number().int().positive(),
  lineTotal: z.number().int().nonnegative(),
  dish: DishMenuItemSchema,
});
export type CartItemResponse = z.infer<typeof CartItemResponseSchema>;

export const CartStatusSchema = z.enum(["active", "checked_out", "abandoned"]);
export type CartStatus = z.infer<typeof CartStatusSchema>;

export const CartResponseSchema = z.object({
  id: z.string().uuid().nullable(),
  restaurantId: z.string().nullable(),
  restaurant: RestaurantSummarySchema.nullable(),
  version: z.number().int().nonnegative(),
  status: CartStatusSchema,
  items: z.array(CartItemResponseSchema),
  subtotal: z.number().int().nonnegative(),
  totalItems: z.number().int().nonnegative(),
});
export type CartResponse = z.infer<typeof CartResponseSchema>;

export const OrderStatusSchema = z.enum([
  "pending_confirmation",
  "PLACED",
  "confirmed",
  "preparing",
  "delivered",
  "cancelled",
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const OrderPreviewItemSchema = z.object({
  dishId: z.string().min(1),
  dishName: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPrice: z.number().int().positive(),
  lineTotal: z.number().int().nonnegative(),
  vegType: VegTypeSchema,
  jainFriendly: z.boolean(),
  prepMinutes: z.number().int().positive(),
});
export type OrderPreviewItem = z.infer<typeof OrderPreviewItemSchema>;

export const EtaBasisSchema = z.enum([
  "haversine_estimate",
  "prep_only_no_user_coordinates",
]);
export type EtaBasis = z.infer<typeof EtaBasisSchema>;

export const HIGH_VALUE_ORDER_THRESHOLD = 2000;

export const OrderPreviewResponseSchema = z.object({
  confirmationId: z.string().min(1),
  expiresAt: z.string(),
  cartId: z.string().uuid(),
  cartVersion: z.number().int().positive(),
  restaurant: RestaurantSummarySchema,
  items: z.array(OrderPreviewItemSchema),
  subtotal: z.number().int().positive(),
  totalItems: z.number().int().positive(),
  requiresSecondConfirmation: z.boolean(),
  estimatedPrepMinutes: z.number().int().positive(),
  estimatedTravelMinutes: z.number().int().positive().nullable(),
  estimatedTotalMinutes: z.number().int().positive().nullable(),
  distanceKm: z.number().nonnegative().nullable(),
  etaBasis: EtaBasisSchema,
});
export type OrderPreviewResponse = z.infer<typeof OrderPreviewResponseSchema>;

export const ConfirmHighValueOrderRequestSchema = z.object({
  confirmationId: z.string().trim().min(1, "Confirmation ID is required").max(256),
});
export type ConfirmHighValueOrderRequest = z.infer<typeof ConfirmHighValueOrderRequestSchema>;

export const ConfirmHighValueOrderResponseSchema = z.object({
  confirmationId: z.string().min(1),
  secondConfirmationId: z.string().min(1),
  expiresAt: z.string(),
});
export type ConfirmHighValueOrderResponse = z.infer<typeof ConfirmHighValueOrderResponseSchema>;

export const PlaceOrderRequestSchema = z.object({
  confirmationId: z.string().trim().min(1, "Confirmation ID is required").max(256),
  secondConfirmationId: z.string().trim().min(1).max(256).optional(),
  deliveryAddress: z.string().trim().min(1).max(500).optional(),
});
export type PlaceOrderRequest = z.infer<typeof PlaceOrderRequestSchema>;

export const OrderParamsSchema = z.object({
  orderId: z.string().uuid("Order ID must be a valid UUID"),
});
export type OrderParams = z.infer<typeof OrderParamsSchema>;

export const OrderItemResponseSchema = z.object({
  id: z.string().uuid(),
  dishId: z.string().min(1),
  dishName: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPrice: z.number().int().positive(),
  lineTotal: z.number().int().nonnegative(),
});
export type OrderItemResponse = z.infer<typeof OrderItemResponseSchema>;

export const OrderResponseSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  restaurantId: z.string().min(1),
  confirmationId: z.string().uuid().nullable(),
  deliveryAddress: z.string(),
  totalAmount: z.number().int().positive(),
  estimatedPrepMinutes: z.number().int().positive().nullable(),
  estimatedTravelMinutes: z.number().int().positive().nullable(),
  estimatedTotalMinutes: z.number().int().positive().nullable(),
  distanceKm: z.number().nonnegative().nullable(),
  etaBasis: EtaBasisSchema.nullable(),
  status: OrderStatusSchema,
  createdAt: z.string(),
  items: z.array(OrderItemResponseSchema),
});
export type OrderResponse = z.infer<typeof OrderResponseSchema>;

export const OrderHistoryQuerySchema = z.object({
  page: queryNumber(z.number().int().min(1)).default(1),
  limit: queryNumber(z.number().int().min(1).max(50)).default(20),
});
export type OrderHistoryQuery = z.infer<typeof OrderHistoryQuerySchema>;

export const OrderHistoryResponseSchema = z.object({
  orders: z.array(OrderResponseSchema),
  pagination: PaginationMetaSchema,
});
export type OrderHistoryResponse = z.infer<typeof OrderHistoryResponseSchema>;

export const EvalTokenRequestSchema = z
  .object({
    diet: DietSchema,
    allergens: z.array(AllergenSchema).default([]),
    city: CitySchema,
    budget: z.number().int().positive().max(100000).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((data) => (data.lat === undefined) === (data.lng === undefined), {
    message: "Both lat and lng must be provided together",
  });
export type EvalTokenRequest = z.infer<typeof EvalTokenRequestSchema>;

export const EvalTokenResponseSchema = z.object({
  token: z.string().min(1),
});
export type EvalTokenResponse = z.infer<typeof EvalTokenResponseSchema>;

export const AgentChatRequestSchema = z.object({
  message: z.string().trim().min(1, "Message is required").max(1000),
});
export type AgentChatRequest = z.infer<typeof AgentChatRequestSchema>;

export const AgentChatResponseSchema = z.object({
  reply: z.string(),
  askedClarification: z.boolean(),
  requiresConfirmation: z.boolean(),
  requiresSecondConfirmation: z.boolean(),
  placedOrderId: z.string().uuid().optional(),
  toolCalls: z.array(z.string()),
  engine: z.enum(["gemini", "deterministic_local_planner"]),
});
export type AgentChatResponse = z.infer<typeof AgentChatResponseSchema>;

export const AgentResetResponseSchema = z.object({
  reset: z.literal(true),
});
export type AgentResetResponse = z.infer<typeof AgentResetResponseSchema>;
