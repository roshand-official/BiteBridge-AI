import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CartResponse, OrderPreviewResponse, OrderResponse } from "@bitebridge/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, apiClient } from "../api/client.js";
import { OrderCheckoutPanel } from "./OrderCheckoutPanel.js";

const logoutMock = vi.fn();

vi.mock("../context/AuthContext.js", () => ({
  useAuth: () => ({
    token: "jwt-checkout-123",
    profile: {
      id: "22222222-2222-2222-2222-222222222222",
      userId: "11111111-1111-1111-1111-111111111111",
      city: "Bengaluru",
      address: "10 MG Road, Bengaluru",
      diet: "veg",
      allergens: [],
      budget: 5000,
    },
    logout: logoutMock,
  }),
}));

function makePreview(overrides?: Partial<OrderPreviewResponse>): OrderPreviewResponse {
  return {
    confirmationId: "bb_conf_test_123",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    cartId: "33333333-3333-3333-3333-333333333333",
    cartVersion: 2,
    restaurant: {
      id: "R001",
      name: "Dosa Junction",
      city: "Bengaluru",
      cuisine: "South Indian",
      description: "Fresh dosas",
      lat: 12.97,
      lng: 77.59,
      rating: 4.5,
      openHours: "09:00-23:00",
      isOpen: true,
      priceBand: 2,
    },
    items: [
      {
        dishId: "D001",
        dishName: "Masala Dosa",
        quantity: 2,
        unitPrice: 150,
        lineTotal: 300,
        vegType: "veg",
        jainFriendly: true,
        prepMinutes: 15,
      },
    ],
    subtotal: 300,
    totalItems: 2,
    requiresSecondConfirmation: false,
    estimatedPrepMinutes: 15,
    estimatedTravelMinutes: 12,
    estimatedTotalMinutes: 27,
    distanceKm: 4.2,
    etaBasis: "haversine_estimate",
    ...overrides,
  };
}

function makeCart(version = 2): CartResponse {
  return {
    id: "33333333-3333-3333-3333-333333333333",
    restaurantId: "R001",
    restaurant: null,
    version,
    status: "active",
    items: [],
    subtotal: 300,
    totalItems: 2,
  };
}

function makePlacedOrder(totalAmount = 300): OrderResponse {
  return {
    id: "44444444-4444-4444-4444-444444444444",
    userId: "11111111-1111-1111-1111-111111111111",
    restaurantId: "R001",
    confirmationId: "55555555-5555-5555-5555-555555555555",
    deliveryAddress: "10 MG Road, Bengaluru",
    totalAmount,
    estimatedPrepMinutes: 15,
    estimatedTravelMinutes: 12,
    estimatedTotalMinutes: 27,
    distanceKm: 4.2,
    etaBasis: "haversine_estimate",
    status: "PLACED",
    createdAt: "2026-12-27T00:00:00.000Z",
    items: [],
  };
}

describe("OrderCheckoutPanel", () => {
  afterEach(() => {
    logoutMock.mockReset();
    vi.restoreAllMocks();
  });

  it("renders itemized preview, ETA, and places a standard order after explicit confirmation", async () => {
    const user = userEvent.setup();
    const onOrderPlaced = vi.fn().mockResolvedValue(undefined);
    const placeSpy = vi
      .spyOn(apiClient, "placeOrder")
      .mockResolvedValueOnce(makePlacedOrder(300));

    render(
      <OrderCheckoutPanel
        preview={makePreview()}
        cart={makeCart(2)}
        onRefreshPreview={vi.fn()}
        onOrderPlaced={onOrderPlaced}
        onBackToBrowse={vi.fn()}
      />,
    );

    expect(screen.getByText("Masala Dosa")).toBeInTheDocument();
    expect(screen.getByText(/27 mins/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: "Confirm & Place Order" });
    expect(submitBtn).toBeDisabled();

    await user.click(screen.getByRole("checkbox"));
    expect(submitBtn).toBeEnabled();

    await user.click(submitBtn);

    await waitFor(() => {
      expect(placeSpy).toHaveBeenCalledWith("jwt-checkout-123", {
        confirmationId: "bb_conf_test_123",
        deliveryAddress: "10 MG Road, Bengaluru",
      });
    });
    expect(onOrderPlaced).toHaveBeenCalledTimes(1);
  });

  it("requires two-step confirmation for high-value orders (> ₹2,000)", async () => {
    const user = userEvent.setup();
    const onOrderPlaced = vi.fn().mockResolvedValue(undefined);
    const hvSpy = vi.spyOn(apiClient, "confirmHighValueOrder").mockResolvedValueOnce({
      confirmationId: "bb_conf_test_123",
      secondConfirmationId: "bb_hvconf_456",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    const placeSpy = vi
      .spyOn(apiClient, "placeOrder")
      .mockResolvedValueOnce(makePlacedOrder(2500));

    render(
      <OrderCheckoutPanel
        preview={makePreview({ subtotal: 2500, requiresSecondConfirmation: true })}
        cart={makeCart(2)}
        onRefreshPreview={vi.fn()}
        onOrderPlaced={onOrderPlaced}
        onBackToBrowse={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("checkbox"));

    const step1Btn = screen.getByRole("button", {
      name: "Confirm High-Value Order (Step 1 of 2)",
    });
    await user.click(step1Btn);

    await waitFor(() => {
      expect(hvSpy).toHaveBeenCalledWith("jwt-checkout-123", {
        confirmationId: "bb_conf_test_123",
      });
    });
    expect(placeSpy).not.toHaveBeenCalled();

    const step2Btn = await screen.findByRole("button", {
      name: "Confirm Again & Place Order (Step 2 of 2)",
    });
    await user.click(step2Btn);

    await waitFor(() => {
      expect(placeSpy).toHaveBeenCalledWith("jwt-checkout-123", {
        confirmationId: "bb_conf_test_123",
        secondConfirmationId: "bb_hvconf_456",
        deliveryAddress: "10 MG Road, Bengaluru",
      });
    });
    expect(onOrderPlaced).toHaveBeenCalledTimes(1);
  });

  it("blocks placement and allows refresh when confirmation is expired or cart is stale", async () => {
    const user = userEvent.setup();
    const onRefreshPreview = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <OrderCheckoutPanel
        preview={makePreview({ expiresAt: new Date(Date.now() - 5000).toISOString() })}
        cart={makeCart(2)}
        onRefreshPreview={onRefreshPreview}
        onOrderPlaced={vi.fn()}
        onBackToBrowse={vi.fn()}
      />,
    );

    expect(screen.getByText(/This order confirmation has expired/i)).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirm & Place Order" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Refresh Order Preview" }));
    expect(onRefreshPreview).toHaveBeenCalledTimes(1);

    rerender(
      <OrderCheckoutPanel
        preview={makePreview({ cartVersion: 2 })}
        cart={makeCart(3)}
        onRefreshPreview={onRefreshPreview}
        onOrderPlaced={vi.fn()}
        onBackToBrowse={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/Your cart was modified after this preview was generated/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Refresh Order Preview" }));
    expect(onRefreshPreview).toHaveBeenCalledTimes(2);
  });

  it("prevents duplicate order submissions while placement is in flight", async () => {
    const user = userEvent.setup();
    let resolvePlace!: (order: OrderResponse) => void;
    const placeSpy = vi.spyOn(apiClient, "placeOrder").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePlace = resolve;
        }),
    );

    render(
      <OrderCheckoutPanel
        preview={makePreview()}
        cart={makeCart(2)}
        onRefreshPreview={vi.fn()}
        onOrderPlaced={vi.fn().mockResolvedValue(undefined)}
        onBackToBrowse={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("checkbox"));
    const submitBtn = screen.getByRole("button", { name: "Confirm & Place Order" });
    await user.click(submitBtn);

    const placingBtn = screen.getByRole("button", { name: "Placing Order..." });
    expect(placingBtn).toBeDisabled();
    await user.click(placingBtn);
    expect(placeSpy).toHaveBeenCalledTimes(1);

    resolvePlace(makePlacedOrder(300));
    await waitFor(() => {
      expect(placeSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("calls logout when confirmHighValueOrder or placeOrder returns 401", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "confirmHighValueOrder").mockRejectedValueOnce(
      new ApiClientError(401, "TOKEN_EXPIRED", "Session expired"),
    );
    vi.spyOn(apiClient, "placeOrder").mockRejectedValueOnce(
      new ApiClientError(401, "TOKEN_EXPIRED", "Session expired"),
    );

    const { rerender } = render(
      <OrderCheckoutPanel
        preview={makePreview({ subtotal: 2500, requiresSecondConfirmation: true })}
        cart={makeCart(2)}
        onRefreshPreview={vi.fn()}
        onOrderPlaced={vi.fn()}
        onBackToBrowse={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Confirm High-Value Order (Step 1 of 2)" }));

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });

    logoutMock.mockReset();

    rerender(
      <OrderCheckoutPanel
        preview={makePreview({ subtotal: 300, requiresSecondConfirmation: false })}
        cart={makeCart(2)}
        onRefreshPreview={vi.fn()}
        onOrderPlaced={vi.fn()}
        onBackToBrowse={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Confirm & Place Order" }));

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });
  });
});
