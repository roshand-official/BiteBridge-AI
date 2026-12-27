import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CartResponse, RestaurantSummary } from "@bitebridge/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, apiClient } from "../api/client.js";
import { RestaurantBrowser } from "./RestaurantBrowser.js";

const logoutMock = vi.fn();

vi.mock("../context/AuthContext.js", () => ({
  useAuth: () => ({
    token: "jwt-browser-123",
    profile: {
      id: "22222222-2222-2222-2222-222222222222",
      userId: "11111111-1111-1111-1111-111111111111",
      city: "Bengaluru",
      address: "10 MG Road",
      diet: "veg",
      allergens: [],
      budget: 500,
    },
    logout: logoutMock,
  }),
}));

const OTHER_RESTAURANT: RestaurantSummary = {
  id: "R002",
  name: "Curry House",
  city: "Bengaluru",
  cuisine: "North Indian",
  description: "North Indian dishes",
  lat: 12.98,
  lng: 77.6,
  rating: 4.4,
  openHours: "10:00-23:00",
  isOpen: true,
  priceBand: 2,
};

const EXISTING_CART: CartResponse = {
  id: "33333333-3333-3333-3333-333333333333",
  restaurantId: "R001",
  restaurant: {
    ...OTHER_RESTAURANT,
    id: "R001",
    name: "Dosa Junction",
    cuisine: "South Indian",
  },
  version: 1,
  status: "active",
  items: [],
  subtotal: 150,
  totalItems: 1,
};

describe("RestaurantBrowser cart switching and 401 handling", () => {
  afterEach(() => {
    logoutMock.mockReset();
    vi.restoreAllMocks();
  });

  it("proceeds to add dish after successful cart clear, and skips add when cart clear fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "searchRestaurants").mockResolvedValue({
      restaurants: [OTHER_RESTAURANT],
      pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
    });
    vi.spyOn(apiClient, "getRestaurantMenu").mockResolvedValue({
      restaurant: OTHER_RESTAURANT,
      dishes: [
        {
          id: "D201",
          restaurantId: "R002",
          name: "Paneer Tikka",
          description: null,
          price: 220,
          vegType: "veg",
          jainFriendly: false,
          allergens: ["dairy"],
          spiceLevel: 2,
          prepMinutes: 20,
          rating: 4.5,
        },
      ],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    const onAddToCart = vi.fn().mockResolvedValue(false);
    const onClearCart = vi
      .fn()
      .mockResolvedValueOnce(false) // First clear fails
      .mockResolvedValueOnce(true); // Second clear succeeds

    render(
      <RestaurantBrowser
        cart={EXISTING_CART}
        mutatingDishId={null}
        onAddToCart={onAddToCart}
        onClearCart={onClearCart}
      />,
    );

    const viewMenuBtn = await screen.findByRole("button", { name: /View Menu/i });
    await user.click(viewMenuBtn);

    const addBtn = await screen.findByRole("button", { name: "Add to Cart" });
    await user.click(addBtn);

    // Conflict banner appears; user clicks "Clear Cart & Add Item"
    const clearAndAdd1 = await screen.findByRole("button", {
      name: "Clear Cart & Add Item",
    });
    await user.click(clearAndAdd1);

    await waitFor(() => {
      expect(onClearCart).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByRole("button", { name: "Clear Cart & Add Item" }),
      ).not.toBeInTheDocument();
    });
    // Failed clearCart must NOT call onAddToCart again
    expect(onAddToCart).toHaveBeenCalledTimes(1);

    // Trigger conflict again and succeed on second clear
    onAddToCart.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await user.click(screen.getByRole("button", { name: "Add to Cart" }));
    const clearAndAdd2 = await screen.findByRole("button", {
      name: "Clear Cart & Add Item",
    });
    await user.click(clearAndAdd2);

    await waitFor(() => {
      expect(onClearCart).toHaveBeenCalledTimes(2);
      expect(onAddToCart).toHaveBeenCalledTimes(3);
    });
  });

  it("calls logout when restaurant search returns 401", async () => {
    vi.spyOn(apiClient, "searchRestaurants").mockRejectedValueOnce(
      new ApiClientError(401, "UNAUTHORIZED", "Invalid token"),
    );

    render(
      <RestaurantBrowser
        cart={null}
        mutatingDishId={null}
        onAddToCart={vi.fn()}
        onClearCart={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });
  });
});
