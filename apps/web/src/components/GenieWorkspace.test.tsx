import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, apiClient } from "../api/client.js";
import { GenieWorkspace } from "./GenieWorkspace.js";

const logoutMock = vi.fn();

vi.mock("../context/AuthContext.js", () => ({
  useAuth: () => ({
    token: "jwt-genie-123",
    user: {
      id: "11111111-1111-1111-1111-111111111111",
      name: "Asha Rao",
      email: "asha@example.com",
      createdAt: "2026-12-27T00:00:00.000Z",
    },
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

describe("GenieWorkspace", () => {
  beforeEach(() => {
    logoutMock.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("submits chat message, displays reply, and syncs cart when cart tools run", async () => {
    const user = userEvent.setup();
    const onSyncCart = vi.fn().mockResolvedValue(undefined);
    const chatSpy = vi.spyOn(apiClient, "agentChat").mockResolvedValueOnce({
      reply: "Order Preview — Dosa Junction\n1x Masala Dosa = ₹150\nReply 'confirm' to place this order.",
      askedClarification: false,
      requiresConfirmation: true,
      requiresSecondConfirmation: false,
      toolCalls: ["search_restaurants", "get_menu", "add_to_cart", "preview_order"],
      engine: "deterministic_local_planner",
    });

    render(
      <GenieWorkspace
        onSyncCart={onSyncCart}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const input = screen.getByLabelText("Message BiteBridge Genie");
    await user.type(input, "get me a dosa");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(chatSpy).toHaveBeenCalledWith(
        "jwt-genie-123",
        { message: "get me a dosa" },
        expect.any(AbortSignal),
      );
    });

    expect(screen.getByText("get me a dosa")).toBeInTheDocument();
    expect(screen.getByText(/Order Preview — Dosa Junction/i)).toBeInTheDocument();
    expect(onSyncCart).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Confirm & Place Order" })).toBeInTheDocument();
  });

  it("prevents duplicate submissions while a chat request is in flight", async () => {
    const user = userEvent.setup();
    let resolveChat!: (res: Awaited<ReturnType<typeof apiClient.agentChat>>) => void;
    const chatSpy = vi.spyOn(apiClient, "agentChat").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveChat = resolve;
        }),
    );

    render(
      <GenieWorkspace
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const input = screen.getByLabelText("Message BiteBridge Genie");
    await user.type(input, "view my cart");
    await user.click(screen.getByRole("button", { name: "Send" }));

    const sendingBtn = screen.getByRole("button", { name: "Sending..." });
    expect(sendingBtn).toBeDisabled();
    expect(input).toBeDisabled();
    await user.click(sendingBtn);
    expect(chatSpy).toHaveBeenCalledTimes(1);

    resolveChat({
      reply: "Your cart is currently empty.",
      askedClarification: false,
      requiresConfirmation: false,
      requiresSecondConfirmation: false,
      toolCalls: ["view_cart"],
      engine: "deterministic_local_planner",
    });

    await waitFor(() => {
      expect(screen.getByText("Your cart is currently empty.")).toBeInTheDocument();
    });
  });

  it("sends explicit confirmation and navigates to order tracking when placed", async () => {
    const user = userEvent.setup();
    const onSyncCart = vi.fn().mockResolvedValue(undefined);
    const onTrackOrder = vi.fn();

    const chatSpy = vi
      .spyOn(apiClient, "agentChat")
      .mockResolvedValueOnce({
        reply: "Preview ready",
        askedClarification: false,
        requiresConfirmation: true,
        requiresSecondConfirmation: false,
        toolCalls: ["preview_order"],
        engine: "deterministic_local_planner",
      })
      .mockResolvedValueOnce({
        reply: "Order placed! Your order ID is ord-123.",
        askedClarification: false,
        requiresConfirmation: false,
        requiresSecondConfirmation: false,
        placedOrderId: "ord-123",
        toolCalls: ["place_order"],
        engine: "deterministic_local_planner",
      });

    render(
      <GenieWorkspace
        onSyncCart={onSyncCart}
        onTrackOrder={onTrackOrder}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Message BiteBridge Genie"), "order dosa");
    await user.click(screen.getByRole("button", { name: "Send" }));

    const confirmBtn = await screen.findByRole("button", { name: "Confirm & Place Order" });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(chatSpy).toHaveBeenNthCalledWith(
        2,
        "jwt-genie-123",
        { message: "confirm" },
        expect.any(AbortSignal),
      );
    });

    const trackBtn = await screen.findByRole("button", { name: "Track / Manage Order" });
    await user.click(trackBtn);
    expect(onTrackOrder).toHaveBeenCalledWith("ord-123");
    expect(onSyncCart).toHaveBeenCalledTimes(1);
  });

  it("logs out on 401 authentication errors", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "agentChat").mockRejectedValueOnce(
      new ApiClientError(401, "TOKEN_EXPIRED", "Authentication token has expired"),
    );

    render(
      <GenieWorkspace
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Message BiteBridge Genie"), "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });
  });

  it("resets conversation via agentReset and clears visible messages", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "agentChat").mockResolvedValueOnce({
      reply: "What cuisine would you like?",
      askedClarification: true,
      requiresConfirmation: false,
      requiresSecondConfirmation: false,
      toolCalls: [],
      engine: "deterministic_local_planner",
    });
    const resetSpy = vi.spyOn(apiClient, "agentReset").mockResolvedValueOnce({ reset: true });

    render(
      <GenieWorkspace
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Message BiteBridge Genie"), "something nice");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("What cuisine would you like?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset Chat" }));

    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledWith("jwt-genie-123");
    });
    expect(screen.queryByText("What cuisine would you like?")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Ask BiteBridge Genie to find restaurants/i),
    ).toBeInTheDocument();
  });

  it("Quick Actions: Search Restaurants sends guardrail-aware search prompt to Genie", async () => {
    const user = userEvent.setup();
    const chatSpy = vi.spyOn(apiClient, "agentChat").mockResolvedValueOnce({
      reply: "Found 3 veg restaurants in Bengaluru: Dosa Junction, Green Leaf, Spice Route.",
      askedClarification: false,
      requiresConfirmation: false,
      requiresSecondConfirmation: false,
      toolCalls: ["search_restaurants"],
      engine: "deterministic_local_planner",
    });

    render(
      <GenieWorkspace
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Search Restaurants" }));

    await waitFor(() => {
      expect(chatSpy).toHaveBeenCalledWith(
        "jwt-genie-123",
        { message: "Find veg restaurants in Bengaluru within ₹500" },
        expect.any(AbortSignal),
      );
    });
    expect(
      await screen.findByText(/Found 3 veg restaurants in Bengaluru/i),
    ).toBeInTheDocument();
  });

  it("Quick Actions: Get Menu uses selected restaurant or asks user when none is selected", async () => {
    const user = userEvent.setup();
    const chatSpy = vi.spyOn(apiClient, "agentChat").mockResolvedValueOnce({
      reply: "Menu for Dosa Junction: Masala Dosa (₹150)",
      askedClarification: false,
      requiresConfirmation: false,
      requiresSecondConfirmation: false,
      toolCalls: ["get_menu"],
      engine: "deterministic_local_planner",
    });

    const { rerender } = render(
      <GenieWorkspace
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Get Menu" }));
    expect(
      await screen.findByText(/Which restaurant's menu would you like to view/i),
    ).toBeInTheDocument();
    expect(chatSpy).not.toHaveBeenCalled();

    rerender(
      <GenieWorkspace
        selectedRestaurant={{
          id: "REST01",
          name: "Dosa Junction",
          city: "Bengaluru",
          cuisine: "South Indian",
          description: "Crispy dosas",
          lat: 12.9716,
          lng: 77.5946,
          rating: 4.6,
          openHours: "08:00-22:00",
          isOpen: true,
          priceBand: 2,
        }}
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Get Menu" }));
    await waitFor(() => {
      expect(chatSpy).toHaveBeenCalledWith(
        "jwt-genie-123",
        { message: "Show me the menu for Dosa Junction" },
        expect.any(AbortSignal),
      );
    });
    expect(await screen.findByText(/Masala Dosa \(₹150\)/i)).toBeInTheDocument();
  });

  it("Quick Actions: Add to Cart uses selected dish or asks user for dish and quantity", async () => {
    const user = userEvent.setup();
    const onSyncCart = vi.fn().mockResolvedValue(undefined);
    const chatSpy = vi.spyOn(apiClient, "agentChat").mockResolvedValueOnce({
      reply: "Added 1x Masala Dosa to your cart.",
      askedClarification: false,
      requiresConfirmation: false,
      requiresSecondConfirmation: false,
      toolCalls: ["add_to_cart"],
      engine: "deterministic_local_planner",
    });

    const { rerender } = render(
      <GenieWorkspace
        onSyncCart={onSyncCart}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add to Cart" }));
    expect(
      await screen.findByText(/Which dish and quantity would you like to add/i),
    ).toBeInTheDocument();
    expect(chatSpy).not.toHaveBeenCalled();

    rerender(
      <GenieWorkspace
        selectedDish={{
          id: "DISH01",
          restaurantId: "REST01",
          name: "Masala Dosa",
          description: null,
          vegType: "veg",
          jainFriendly: false,
          spiceLevel: 2,
          allergens: [],
          price: 150,
          prepMinutes: 15,
          rating: 4.5,
        }}
        onSyncCart={onSyncCart}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add to Cart" }));
    await waitFor(() => {
      expect(chatSpy).toHaveBeenCalledWith(
        "jwt-genie-123",
        { message: "Add 1 Masala Dosa to my cart" },
        expect.any(AbortSignal),
      );
    });
    expect(onSyncCart).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Added 1x Masala Dosa/i)).toBeInTheDocument();
  });

  it("Quick Actions: Preview Order handles empty cart, displays live preview, and prevents duplicate requests", async () => {
    const user = userEvent.setup();
    let resolvePreview!: (res: Awaited<ReturnType<typeof apiClient.previewOrder>>) => void;
    const previewSpy = vi.spyOn(apiClient, "previewOrder").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePreview = resolve;
        }),
    );

    const { rerender } = render(
      <GenieWorkspace
        cart={{
          id: "cart-empty",
          status: "active",
          restaurantId: null,
          restaurant: null,
          version: 1,
          items: [],
          totalItems: 0,
          subtotal: 0,
        }}
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Preview Order" }));
    expect(
      await screen.findByText(/Your cart is empty\. Please add an item/i),
    ).toBeInTheDocument();
    expect(previewSpy).not.toHaveBeenCalled();

    rerender(
      <GenieWorkspace
        cart={{
          id: "cart-1",
          status: "active",
          restaurantId: "REST01",
          restaurant: {
            id: "REST01",
            name: "Dosa Junction",
            city: "Bengaluru",
            cuisine: "South Indian",
            description: "Crispy dosas",
            lat: 12.9716,
            lng: 77.5946,
            rating: 4.6,
            openHours: "08:00-22:00",
            isOpen: true,
            priceBand: 2,
          },
          version: 2,
          items: [
            {
              id: "item-1",
              dishId: "DISH01",
              quantity: 2,
              unitPrice: 160,
              lineTotal: 320,
              dish: {
                id: "DISH01",
                restaurantId: "REST01",
                name: "Masala Dosa",
                description: null,
                vegType: "veg",
                jainFriendly: false,
                spiceLevel: 2,
                allergens: [],
                price: 160,
                prepMinutes: 15,
                rating: 4.5,
              },
            },
          ],
          totalItems: 2,
          subtotal: 320,
        }}
        onSyncCart={vi.fn()}
        onTrackOrder={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const previewBtn = screen.getByRole("button", { name: "Preview Order" });
    await user.click(previewBtn);
    expect(previewBtn).toBeDisabled();
    await user.click(previewBtn);
    expect(previewSpy).toHaveBeenCalledTimes(1);

    resolvePreview({
      confirmationId: "conf-1",
      expiresAt: "2026-12-27T23:30:00.000Z",
      cartId: "cart-1",
      cartVersion: 2,
      restaurant: {
        id: "REST01",
        name: "Dosa Junction",
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Crispy dosas",
        lat: 12.9716,
        lng: 77.5946,
        rating: 4.6,
        openHours: "08:00-22:00",
        isOpen: true,
        priceBand: 2,
      },
      items: [
        {
          dishId: "DISH01",
          dishName: "Masala Dosa",
          vegType: "veg",
          jainFriendly: false,
          quantity: 2,
          unitPrice: 160,
          lineTotal: 320,
          prepMinutes: 15,
        },
      ],
      totalItems: 2,
      subtotal: 320,
      requiresSecondConfirmation: false,
      distanceKm: 2.5,
      estimatedPrepMinutes: 15,
      estimatedTravelMinutes: 10,
      estimatedTotalMinutes: 25,
      etaBasis: "haversine_estimate",
    });

    expect(await screen.findByText(/Order Preview — Dosa Junction/i)).toBeInTheDocument();
    expect(screen.getByText(/2x Masala Dosa — ₹320/i)).toBeInTheDocument();
    expect(screen.getByText(/Order Total: ₹320/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm & Place Order" })).toBeInTheDocument();
  });
});
