import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OrderResponse } from "@bitebridge/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, apiClient } from "../api/client.js";
import { OrdersPage } from "./OrdersPage.js";

const logoutMock = vi.fn();

vi.mock("../context/AuthContext.js", () => ({
  useAuth: () => ({
    token: "jwt-orders-123",
    logout: logoutMock,
  }),
}));

const ORDER_1: OrderResponse = {
  id: "11111111-1111-4111-8111-111111111111",
  userId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  restaurantId: "R001",
  confirmationId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  deliveryAddress: "10 MG Road, Bengaluru",
  totalAmount: 300,
  estimatedPrepMinutes: 15,
  estimatedTravelMinutes: 10,
  estimatedTotalMinutes: 25,
  distanceKm: 3.5,
  etaBasis: "haversine_estimate",
  status: "PLACED",
  createdAt: "2026-12-27T10:00:00.000Z",
  items: [
    {
      id: "oi-1",
      dishId: "D001",
      dishName: "Masala Dosa",
      quantity: 2,
      unitPrice: 150,
      lineTotal: 300,
    },
  ],
};

const ORDER_2_DELIVERED: OrderResponse = {
  ...ORDER_1,
  id: "22222222-2222-4222-8222-222222222222",
  status: "delivered",
  totalAmount: 450,
};

describe("OrdersPage", () => {
  afterEach(() => {
    logoutMock.mockReset();
    vi.restoreAllMocks();
  });

  it("renders empty state and triggers browse restaurants callback", async () => {
    const user = userEvent.setup();
    const onBrowseRestaurants = vi.fn();
    vi.spyOn(apiClient, "listOrders").mockResolvedValueOnce({
      orders: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
    });

    render(
      <OrdersPage
        selectedOrderId={null}
        onSelectOrderId={vi.fn()}
        onBrowseRestaurants={onBrowseRestaurants}
      />,
    );

    expect(await screen.findByText("You have not placed any orders yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Browse Restaurants" }));
    expect(onBrowseRestaurants).toHaveBeenCalledTimes(1);
  });

  it("displays order history, validates UUID lookup, and cancels an eligible order", async () => {
    const user = userEvent.setup();
    const onSelectOrderId = vi.fn();

    vi.spyOn(apiClient, "listOrders")
      .mockResolvedValueOnce({
        orders: [ORDER_1, ORDER_2_DELIVERED],
        pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
      })
      .mockResolvedValueOnce({
        orders: [{ ...ORDER_1, status: "cancelled" }, ORDER_2_DELIVERED],
        pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
      });

    vi.spyOn(apiClient, "trackOrder")
      .mockResolvedValueOnce(ORDER_1)
      .mockResolvedValueOnce({ ...ORDER_1, status: "cancelled" });

    const cancelSpy = vi
      .spyOn(apiClient, "cancelOrder")
      .mockResolvedValueOnce({ ...ORDER_1, status: "cancelled" });

    render(
      <OrdersPage
        selectedOrderId={ORDER_1.id}
        onSelectOrderId={onSelectOrderId}
        onBrowseRestaurants={vi.fn()}
      />,
    );

    expect(await screen.findByText("Masala Dosa")).toBeInTheDocument();
    expect(screen.getByText(/25 mins/i)).toBeInTheDocument();

    // Invalid UUID lookup shows error without calling onSelectOrderId
    await user.type(screen.getByLabelText("Track by Order ID"), "not-a-uuid");
    await user.click(screen.getByRole("button", { name: "Track" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(onSelectOrderId).not.toHaveBeenCalled();

    // Cancel flow
    await user.click(screen.getByRole("button", { name: "Cancel Order" }));
    expect(screen.getByText(/Are you sure you want to cancel Order/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, Cancel Order" }));

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith("jwt-orders-123", ORDER_1.id);
    });
    expect(await screen.findByRole("status")).toHaveTextContent("has been cancelled");
    expect(screen.queryByRole("button", { name: "Cancel Order" })).not.toBeInTheDocument();
  });

  it("hides Cancel Order for non-cancellable orders and shows API errors", async () => {
    vi.spyOn(apiClient, "listOrders").mockRejectedValueOnce(
      new ApiClientError(500, "INTERNAL_SERVER_ERROR", "Unable to fetch orders"),
    );
    vi.spyOn(apiClient, "trackOrder").mockResolvedValueOnce(ORDER_2_DELIVERED);

    render(
      <OrdersPage
        selectedOrderId={ORDER_2_DELIVERED.id}
        onSelectOrderId={vi.fn()}
        onBrowseRestaurants={vi.fn()}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to fetch orders");
    expect(await screen.findByText("Masala Dosa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel Order" })).not.toBeInTheDocument();
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it("calls logout when listOrders returns 401", async () => {
    vi.spyOn(apiClient, "listOrders").mockRejectedValueOnce(
      new ApiClientError(401, "TOKEN_EXPIRED", "Session expired"),
    );

    render(
      <OrdersPage
        selectedOrderId={null}
        onSelectOrderId={vi.fn()}
        onBrowseRestaurants={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });
  });

  it("calls logout when trackOrder or cancelOrder returns 401", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "listOrders").mockResolvedValue({
      orders: [ORDER_1],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    vi.spyOn(apiClient, "trackOrder")
      .mockRejectedValueOnce(new ApiClientError(401, "TOKEN_EXPIRED", "Session expired"))
      .mockResolvedValueOnce(ORDER_1);
    vi.spyOn(apiClient, "cancelOrder").mockRejectedValueOnce(
      new ApiClientError(401, "TOKEN_EXPIRED", "Session expired"),
    );

    const { rerender } = render(
      <OrdersPage
        selectedOrderId={ORDER_1.id}
        onSelectOrderId={vi.fn()}
        onBrowseRestaurants={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });

    logoutMock.mockReset();

    rerender(
      <OrdersPage
        selectedOrderId={ORDER_2_DELIVERED.id}
        onSelectOrderId={vi.fn()}
        onBrowseRestaurants={vi.fn()}
      />,
    );

    const cancelBtn = await screen.findByRole("button", { name: "Cancel Order" });
    await user.click(cancelBtn);
    await user.click(screen.getByRole("button", { name: "Yes, Cancel Order" }));

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });
  });
});
