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
});
