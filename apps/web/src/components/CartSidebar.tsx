import React from "react";
import { MAX_CART_ITEM_QUANTITY, type CartResponse } from "@bitebridge/shared";

interface CartSidebarProps {
  cart: CartResponse | null;
  loading: boolean;
  mutatingDishId: string | null;
  clearing: boolean;
  previewLoading: boolean;
  errorMessage: string | null;
  onUpdateQuantity: (dishId: string, quantity: number) => Promise<void>;
  onRemoveItem: (dishId: string) => Promise<void>;
  onClearCart: () => Promise<boolean | void>;
  onReviewOrder: () => Promise<void>;
  onDismissError: () => void;
}

export function CartSidebar({
  cart,
  loading,
  mutatingDishId,
  clearing,
  previewLoading,
  errorMessage,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onReviewOrder,
  onDismissError,
}: CartSidebarProps): React.JSX.Element {
  const items = cart?.items ?? [];
  const isEmpty = items.length === 0;

  return (
    <aside className="card cart-sidebar" aria-label="Your Cart">
      <div className="cart-header">
        <div>
          <h2>Your Cart</h2>
          {cart?.restaurant && (
            <p className="muted-text cart-restaurant">
              From <strong>{cart.restaurant.name}</strong> ({cart.restaurant.city})
            </p>
          )}
        </div>
        {!isEmpty && (
          <button
            type="button"
            className="btn-secondary btn-compact"
            disabled={clearing || mutatingDishId !== null}
            onClick={() => void onClearCart()}
          >
            {clearing ? "Clearing..." : "Clear Cart"}
          </button>
        )}
      </div>

      {errorMessage && (
        <div className="alert alert-error alert-dismissible" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="alert-close"
            onClick={onDismissError}
            aria-label="Dismiss cart error"
          >
            ×
          </button>
        </div>
      )}

      {loading && !cart ? (
        <div className="cart-empty" aria-busy="true">
          <div className="spinner" aria-hidden="true" />
          <p className="muted-text">Loading cart...</p>
        </div>
      ) : isEmpty ? (
        <div className="cart-empty">
          <p className="muted-text">Your cart is empty.</p>
          <p className="muted-text cart-hint">
            Select an open restaurant and add dishes to build your order.
          </p>
        </div>
      ) : (
        <>
          <ul className="cart-item-list">
            {items.map((item) => {
              const isBusy = clearing || mutatingDishId === item.dishId;
              return (
                <li key={item.id} className="cart-item-row">
                  <div className="cart-item-info">
                    <span className="cart-item-name">{item.dish.name}</span>
                    <span className="muted-text cart-item-meta">
                      ₹{item.unitPrice} × {item.quantity} = <strong>₹{item.lineTotal}</strong>
                    </span>
                  </div>

                  <div className="cart-item-controls">
                    <div className="qty-stepper" aria-label={`Quantity for ${item.dish.name}`}>
                      <button
                        type="button"
                        className="btn-secondary btn-step"
                        disabled={isBusy}
                        aria-label={`Decrease quantity of ${item.dish.name}`}
                        onClick={() => {
                          if (item.quantity <= 1) {
                            void onRemoveItem(item.dishId);
                          } else {
                            void onUpdateQuantity(item.dishId, item.quantity - 1);
                          }
                        }}
                      >
                        −
                      </button>
                      <span className="qty-value">{item.quantity}</span>
                      <button
                        type="button"
                        className="btn-secondary btn-step"
                        disabled={isBusy || item.quantity >= MAX_CART_ITEM_QUANTITY}
                        aria-label={`Increase quantity of ${item.dish.name}`}
                        onClick={() => void onUpdateQuantity(item.dishId, item.quantity + 1)}
                      >
                        +
                      </button>
                    </div>

                    <button
                      type="button"
                      className="btn-link-danger"
                      disabled={isBusy}
                      onClick={() => void onRemoveItem(item.dishId)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="cart-summary">
            <div className="cart-summary-row">
              <span className="muted-text">Items</span>
              <span>{cart?.totalItems ?? 0}</span>
            </div>
            <div className="cart-summary-row cart-subtotal-row">
              <span>Subtotal</span>
              <strong>₹{cart?.subtotal ?? 0}</strong>
            </div>
            <button
              type="button"
              className="btn-primary cart-review-btn"
              disabled={previewLoading || clearing || mutatingDishId !== null}
              onClick={() => void onReviewOrder()}
            >
              {previewLoading ? "Preparing Preview..." : "Review Order"}
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
