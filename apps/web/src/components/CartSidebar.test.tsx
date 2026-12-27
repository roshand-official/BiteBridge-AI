import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MAX_CART_ITEM_QUANTITY, type CartResponse } from "@bitebridge/shared";
import { describe, expect, it, vi } from "vitest";
import { CartSidebar } from "./CartSidebar.js";

function makeCart(overrides?: Partial<CartResponse>): CartResponse {
  return {
    id: "33333333-3333-3333-3333-333333333333",
    restaurantId: "R001",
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
    version: 1,
    status: "active",
    items: [
      {
        id: "item-1",
        dishId: "D001",
        quantity: 2,
        unitPrice: 150,
        lineTotal: 300,
        dish: {
          id: "D001",
          restaurantId: "R001",
          name: "Masala Dosa",
          description: null,
          price: 150,
          vegType: "veg",
          jainFriendly: true,
          allergens: [],
          spiceLevel: 2,
          prepMinutes: 15,
          rating: 4.6,
        },
      },
      {
        id: "item-2",
        dishId: "D002",
        quantity: 1,
        unitPrice: 80,
        lineTotal: 80,
        dish: {
          id: "D002",
          restaurantId: "R001",
          name: "Filter Coffee",
          description: null,
          price: 80,
          vegType: "veg",
          jainFriendly: true,
          allergens: ["dairy"],
          spiceLevel: 0,
          prepMinutes: 5,
          rating: 4.8,
        },
      },
    ],
    subtotal: 380,
    totalItems: 3,
    ...overrides,
  };
}

describe("CartSidebar", () => {
  it("renders loading and empty cart states", () => {
    const { rerender } = render(
      <CartSidebar
        cart={null}
        loading={true}
        mutatingDishId={null}
        clearing={false}
        previewLoading={false}
        errorMessage={null}
        onUpdateQuantity={vi.fn()}
        onRemoveItem={vi.fn()}
        onClearCart={vi.fn()}
        onReviewOrder={vi.fn()}
        onDismissError={vi.fn()}
      />,
    );

    expect(screen.getByText("Loading cart...")).toBeInTheDocument();

    rerender(
      <CartSidebar
        cart={null}
        loading={false}
        mutatingDishId={null}
        clearing={false}
        previewLoading={false}
        errorMessage={null}
        onUpdateQuantity={vi.fn()}
        onRemoveItem={vi.fn()}
        onClearCart={vi.fn()}
        onReviewOrder={vi.fn()}
        onDismissError={vi.fn()}
      />,
    );

    expect(screen.getByText("Your cart is empty.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review Order" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear Cart" })).not.toBeInTheDocument();
  });

  it("renders cart items and handles quantity updates, item removal, clear, and review", async () => {
    const user = userEvent.setup();
    const onUpdateQuantity = vi.fn().mockResolvedValue(undefined);
    const onRemoveItem = vi.fn().mockResolvedValue(undefined);
    const onClearCart = vi.fn().mockResolvedValue(true);
    const onReviewOrder = vi.fn().mockResolvedValue(undefined);

    render(
      <CartSidebar
        cart={makeCart()}
        loading={false}
        mutatingDishId={null}
        clearing={false}
        previewLoading={false}
        errorMessage={null}
        onUpdateQuantity={onUpdateQuantity}
        onRemoveItem={onRemoveItem}
        onClearCart={onClearCart}
        onReviewOrder={onReviewOrder}
        onDismissError={vi.fn()}
      />,
    );

    expect(screen.getByText("Dosa Junction")).toBeInTheDocument();
    expect(screen.getByText("Masala Dosa")).toBeInTheDocument();
    expect(screen.getByText("₹380")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Increase quantity of Masala Dosa" }));
    expect(onUpdateQuantity).toHaveBeenCalledWith("D001", 3);

    await user.click(screen.getByRole("button", { name: "Decrease quantity of Masala Dosa" }));
    expect(onUpdateQuantity).toHaveBeenCalledWith("D001", 1);

    // Decreasing quantity from 1 removes the item
    await user.click(screen.getByRole("button", { name: "Decrease quantity of Filter Coffee" }));
    expect(onRemoveItem).toHaveBeenCalledWith("D002");

    await user.click(screen.getAllByRole("button", { name: "Remove" })[0]!);
    expect(onRemoveItem).toHaveBeenCalledWith("D001");

    await user.click(screen.getByRole("button", { name: "Clear Cart" }));
    expect(onClearCart).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Review Order" }));
    expect(onReviewOrder).toHaveBeenCalledTimes(1);
  });

  it("caps quantity increment at MAX_CART_ITEM_QUANTITY and supports dismissing errors", async () => {
    const user = userEvent.setup();
    const onDismissError = vi.fn();
    const cart = makeCart();
    cart.items[0]!.quantity = MAX_CART_ITEM_QUANTITY;

    render(
      <CartSidebar
        cart={cart}
        loading={false}
        mutatingDishId={null}
        clearing={false}
        previewLoading={false}
        errorMessage="Budget exceeded"
        onUpdateQuantity={vi.fn()}
        onRemoveItem={vi.fn()}
        onClearCart={vi.fn()}
        onReviewOrder={vi.fn()}
        onDismissError={onDismissError}
      />,
    );

    expect(screen.getByRole("button", { name: "Increase quantity of Masala Dosa" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Budget exceeded");

    await user.click(screen.getByRole("button", { name: "Dismiss cart error" }));
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });
});
