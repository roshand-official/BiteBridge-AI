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
});
