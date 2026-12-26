import type {
  Cart,
  CartItem,
  Dish,
  Order,
  OrderItem,
  PrismaClient,
  Restaurant,
  User,
  UserProfile,
} from "@bitebridge/db";
import type {
  CartItemResponse,
  CartResponse,
  City,
  DishMenuItem,
  EtaBasis,
  OrderItemResponse,
  OrderResponse,
  OrderStatus,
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

export type CartWithRelations = Cart & {
  restaurant: Restaurant | null;
  items: Array<CartItem & { dish: Dish }>;
};

export function toEmptyCartResponse(): CartResponse {
  return {
    id: null,
    restaurantId: null,
    restaurant: null,
    version: 0,
    status: "active",
    items: [],
    subtotal: 0,
    totalItems: 0,
  };
}

export function toCartResponse(cart: CartWithRelations): CartResponse {
  const items: CartItemResponse[] = cart.items.map((item) => ({
    id: item.id,
    dishId: item.dishId,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.unitPrice * item.quantity,
    dish: toDishMenuItem(item.dish),
  }));

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    id: cart.id,
    restaurantId: cart.restaurantId,
    restaurant: cart.restaurant ? toRestaurantSummary(cart.restaurant) : null,
    version: cart.version,
    status: cart.status,
    items,
    subtotal,
    totalItems,
  };
}

export type OrderWithItems = Order & {
  items: OrderItem[];
};

export function toOrderResponse(order: OrderWithItems): OrderResponse {
  const items: OrderItemResponse[] = order.items.map((item) => ({
    id: item.id,
    dishId: item.dishId,
    dishName: item.dishName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.unitPrice * item.quantity,
  }));

  return {
    id: order.id,
    userId: order.userId,
    restaurantId: order.restaurantId,
    confirmationId: order.confirmationId,
    deliveryAddress: order.deliveryAddress,
    totalAmount: order.totalAmount,
    estimatedPrepMinutes: order.estimatedPrepMinutes ?? null,
    estimatedTravelMinutes: order.estimatedTravelMinutes ?? null,
    estimatedTotalMinutes: order.estimatedTotalMinutes ?? null,
    distanceKm: order.distanceKm ?? null,
    etaBasis: (order.etaBasis as EtaBasis | null) ?? null,
    status: order.status as OrderStatus,
    createdAt: order.createdAt.toISOString(),
    items,
  };
}

export type DbClient = PrismaClient;
