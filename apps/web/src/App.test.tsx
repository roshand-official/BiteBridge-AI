import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, apiClient } from "./api/client.js";
import { App } from "./App.js";

const SAMPLE_USER = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Asha Rao",
  email: "asha@example.com",
  createdAt: "2026-12-27T00:00:00.000Z",
};

const SAMPLE_PROFILE = {
  id: "22222222-2222-2222-2222-222222222222",
  userId: SAMPLE_USER.id,
  city: "Bengaluru",
  address: "10 MG Road",
  diet: "veg" as const,
  allergens: [],
  budget: 500,
};

const SAMPLE_RESTAURANT = {
  id: "R001",
  name: "Dosa Junction",
  city: "Bengaluru" as const,
  cuisine: "South Indian",
  description: "Fresh dosas",
  lat: 12.97,
  lng: 77.59,
  rating: 4.5,
  openHours: "09:00-23:00",
  isOpen: true,
  priceBand: 2,
};

const SAMPLE_DISH = {
  id: "D001",
  restaurantId: "R001",
  name: "Masala Dosa",
  description: null,
  price: 150,
  vegType: "veg" as const,
  jainFriendly: true,
  allergens: [],
  spiceLevel: 1,
  prepMinutes: 15,
  rating: 4.4,
};

describe("App expired-JWT and error handling", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("bitebridge_auth_token", "valid-jwt");
    vi.spyOn(apiClient, "getProfile").mockResolvedValue({
      user: SAMPLE_USER,
      profile: SAMPLE_PROFILE,
    });
    vi.spyOn(apiClient, "searchRestaurants").mockResolvedValue({
      restaurants: [SAMPLE_RESTAURANT],
      pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("signs out cleanly and returns to AuthPage when cart loading returns 401 TOKEN_EXPIRED", async () => {
    vi.spyOn(apiClient, "getCart").mockRejectedValueOnce(
      new ApiClientError(401, "TOKEN_EXPIRED", "Authentication token has expired"),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Safe, Dietary-Aware Food Ordering/i })).toBeInTheDocument();
    });
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBeNull();
  });

  it("signs out cleanly when order preview returns 401, while ordinary API errors keep session active", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "getCart").mockResolvedValueOnce({
      id: "33333333-3333-3333-3333-333333333333",
      restaurantId: "R001",
      restaurant: SAMPLE_RESTAURANT,
      version: 1,
      status: "active",
      items: [
        {
          id: "44444444-4444-4444-4444-444444444444",
          dishId: "D001",
          quantity: 1,
          unitPrice: 150,
          lineTotal: 150,
          dish: SAMPLE_DISH,
        },
      ],
      subtotal: 150,
      totalItems: 1,
    });

    const previewSpy = vi
      .spyOn(apiClient, "previewOrder")
      .mockRejectedValueOnce(new ApiClientError(409, "RESTAURANT_CLOSED", "Restaurant is closed"))
      .mockRejectedValueOnce(new ApiClientError(401, "TOKEN_EXPIRED", "Token expired"));

    render(<App />);

    const reviewBtn = await screen.findByRole("button", { name: "Review Order" });
    await user.click(reviewBtn);

    // Ordinary 409 error displays in cart sidebar without logging out
    expect(await screen.findByText("Restaurant is closed")).toBeInTheDocument();
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBe("valid-jwt");
    expect(screen.getByRole("button", { name: "Sign Out" })).toBeInTheDocument();

    // Subsequent 401 signs out and returns to AuthPage
    await user.click(reviewBtn);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Safe, Dietary-Aware Food Ordering/i })).toBeInTheDocument();
    });
    expect(previewSpy).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBeNull();
  });

  it("clears cart, preview, placed order, and selected order state when switching from User A to User B", async () => {
    const user = userEvent.setup();
    const userB = {
      id: "99999999-9999-4999-8999-999999999999",
      name: "Bikram Sen",
      email: "bikram@example.com",
      createdAt: "2026-12-27T00:00:00.000Z",
    };
    const profileB = {
      ...SAMPLE_PROFILE,
      id: "88888888-8888-4888-8888-888888888888",
      userId: userB.id,
      city: "Mumbai",
    };

    const orderA = {
      id: "55555555-5555-4555-8555-555555555555",
      userId: SAMPLE_USER.id,
      restaurantId: "R001",
      confirmationId: "66666666-6666-4666-8666-666666666666",
      deliveryAddress: "10 MG Road",
      totalAmount: 150,
      estimatedPrepMinutes: 15,
      estimatedTravelMinutes: 10,
      estimatedTotalMinutes: 25,
      distanceKm: 3.5,
      etaBasis: "haversine_estimate" as const,
      status: "PLACED" as const,
      createdAt: "2026-12-27T00:00:00.000Z",
      items: [
        {
          id: "77777777-7777-4777-8777-777777777777",
          dishId: "D001",
          dishName: "Masala Dosa",
          quantity: 1,
          unitPrice: 150,
          lineTotal: 150,
        },
      ],
    };

    const emptyCart = {
      id: null,
      restaurantId: null,
      restaurant: null,
      version: 0,
      status: "active" as const,
      items: [],
      subtotal: 0,
      totalItems: 0,
    };

    vi.spyOn(apiClient, "getCart")
      .mockResolvedValueOnce({
        id: "33333333-3333-3333-3333-333333333333",
        restaurantId: "R001",
        restaurant: SAMPLE_RESTAURANT,
        version: 1,
        status: "active",
        items: [
          {
            id: "44444444-4444-4444-4444-444444444444",
            dishId: "D001",
            quantity: 1,
            unitPrice: 150,
            lineTotal: 150,
            dish: SAMPLE_DISH,
          },
        ],
        subtotal: 150,
        totalItems: 1,
      })
      .mockResolvedValue(emptyCart);

    vi.spyOn(apiClient, "previewOrder").mockResolvedValueOnce({
      confirmationId: "bb_conf_usera_1",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      cartId: "33333333-3333-3333-3333-333333333333",
      cartVersion: 1,
      restaurant: SAMPLE_RESTAURANT,
      items: [
        {
          dishId: "D001",
          dishName: "Masala Dosa",
          quantity: 1,
          unitPrice: 150,
          lineTotal: 150,
          vegType: "veg",
          jainFriendly: true,
          prepMinutes: 15,
        },
      ],
      subtotal: 150,
      totalItems: 1,
      requiresSecondConfirmation: false,
      estimatedPrepMinutes: 15,
      estimatedTravelMinutes: 10,
      estimatedTotalMinutes: 25,
      distanceKm: 3.5,
      etaBasis: "haversine_estimate",
    });

    vi.spyOn(apiClient, "placeOrder").mockResolvedValueOnce(orderA);
    vi.spyOn(apiClient, "trackOrder").mockResolvedValueOnce(orderA);
    vi.spyOn(apiClient, "login").mockResolvedValueOnce({
      token: "jwt-user-b",
      expiresIn: "1h",
      user: userB,
      profile: profileB,
    });
    vi.spyOn(apiClient, "listOrders")
      .mockResolvedValueOnce({
        orders: [orderA],
        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
      })
      .mockResolvedValue({
        orders: [],
        pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
      });

    render(<App />);

    // User A sees Masala Dosa in cart and opens checkout preview
    const reviewBtn = await screen.findByRole("button", { name: "Review Order" });
    await user.click(reviewBtn);
    const checkoutPanel = await screen.findByRole("region", {
      name: "Order Preview and Confirmation",
    });
    expect(checkoutPanel).toBeInTheDocument();

    // User A confirms and places the order -> placedOrder state populates OrderSuccessCard
    await user.click(checkoutPanel.querySelector('input[type="checkbox"]')!);
    await user.click(screen.getByRole("button", { name: "Confirm & Place Order" }));
    const successCard = await screen.findByRole("region", { name: "Order Placed Successfully" });
    expect(successCard).toHaveTextContent("Order #55555555");

    // User A clicks Track / Manage Order -> selectedOrderId state opens OrdersPage detail view
    await user.click(screen.getByRole("button", { name: "Track / Manage Order" }));
    const detailsRegion = await screen.findByRole("region", {
      name: "Order Details and Tracking",
    });
    expect(detailsRegion).toHaveTextContent(orderA.id);

    // Sign out User A
    await user.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(
      await screen.findByRole("heading", { name: /Safe, Dietary-Aware Food Ordering/i }),
    ).toBeInTheDocument();

    // Sign in as User B
    await user.type(screen.getByLabelText("Email"), "bikram@example.com");
    await user.type(screen.getByLabelText("Password", { exact: true }), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await screen.findByRole("heading", { name: "Discover Open Restaurants" });

    // User A's cart, checkout preview, and placed-order confirmation must not appear for User B
    expect(screen.queryByRole("region", { name: "Order Preview and Confirmation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Order Placed Successfully" })).not.toBeInTheDocument();
    expect(screen.queryByText("Masala Dosa")).not.toBeInTheDocument();
    expect(screen.getByText("Your cart is empty.")).toBeInTheDocument();

    // User B's My Orders tab has no selected order details or order from User A
    await user.click(screen.getByRole("button", { name: "My Orders" }));
    expect(await screen.findByText("You have not placed any orders yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Select an order from your history or enter an Order ID to track its status."),
    ).toBeInTheDocument();
    expect(screen.queryByText(orderA.id)).not.toBeInTheDocument();
  });
});
