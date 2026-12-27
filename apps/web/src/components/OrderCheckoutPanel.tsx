import React, { useEffect, useRef, useState } from "react";
import {
  HIGH_VALUE_ORDER_THRESHOLD,
  PlaceOrderRequestSchema,
  type CartResponse,
  type OrderPreviewResponse,
  type OrderResponse,
} from "@bitebridge/shared";
import { ApiClientError, apiClient } from "../api/client.js";
import { useAuth } from "../context/AuthContext.js";

interface OrderCheckoutPanelProps {
  preview: OrderPreviewResponse;
  cart: CartResponse | null;
  onRefreshPreview: () => Promise<void>;
  onOrderPlaced: (order: OrderResponse) => Promise<void>;
  onBackToBrowse: () => void;
}

export function OrderCheckoutPanel({
  preview,
  cart,
  onRefreshPreview,
  onOrderPlaced,
  onBackToBrowse,
}: OrderCheckoutPanelProps): React.JSX.Element {
  const { token, profile, logout } = useAuth();

  const [deliveryAddress, setDeliveryAddress] = useState<string>(
    profile?.address ?? profile?.city ?? "",
  );
  const [explicitChecked, setExplicitChecked] = useState<boolean>(false);
  const [secondConfirmationId, setSecondConfirmationId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const submitLockRef = useRef(false);

  useEffect(() => {
    setExplicitChecked(false);
    setSecondConfirmationId(null);
    setNeedsRefresh(false);
    setErrorMessage(null);
    setNowMs(Date.now());
  }, [preview.confirmationId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const expiresAtMs = Date.parse(preview.expiresAt);
  const isExpired = Number.isFinite(expiresAtMs) && nowMs >= expiresAtMs;
  const isCartStale = cart !== null && cart.version !== preview.cartVersion;
  const isHighValue =
    preview.requiresSecondConfirmation || preview.subtotal > HIGH_VALUE_ORDER_THRESHOLD;
  const mustRefresh = isExpired || isCartStale || needsRefresh;

  async function handleRefresh(): Promise<void> {
    setRefreshing(true);
    setErrorMessage(null);
    try {
      await onRefreshPreview();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleConfirmAndPlace(): Promise<void> {
    if (!token || submitLockRef.current || submitting || mustRefresh) {
      return;
    }

    setErrorMessage(null);

    if (!explicitChecked) {
      setErrorMessage("Please check the explicit order confirmation box before placing your order.");
      return;
    }

    if (isHighValue && !secondConfirmationId) {
      submitLockRef.current = true;
      setSubmitting(true);
      try {
        const hv = await apiClient.confirmHighValueOrder(token, {
          confirmationId: preview.confirmationId,
        });
        setSecondConfirmationId(hv.secondConfirmationId);
      } catch (error) {
        if (error instanceof ApiClientError) {
          if (error.statusCode === 401) {
            logout?.();
            return;
          }
          if (
            error.code === "CONFIRMATION_EXPIRED" ||
            error.code === "STALE_CONFIRMATION" ||
            error.code === "CONFIRMATION_ALREADY_USED"
          ) {
            setNeedsRefresh(true);
          }
          setErrorMessage(error.message);
        } else {
          setErrorMessage("Unable to complete high-value confirmation. Please try again.");
        }
      } finally {
        submitLockRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    const trimmedAddress = deliveryAddress.trim();
    if (!trimmedAddress) {
      setErrorMessage("Please enter a delivery address.");
      return;
    }

    const parsed = PlaceOrderRequestSchema.safeParse({
      confirmationId: preview.confirmationId,
      ...(secondConfirmationId ? { secondConfirmationId } : {}),
      deliveryAddress: trimmedAddress,
    });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Invalid order request.");
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);

    try {
      const order = await apiClient.placeOrder(token, parsed.data);
      await onOrderPlaced(order);
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.statusCode === 401) {
          logout?.();
          return;
        }
        if (
          error.code === "CONFIRMATION_EXPIRED" ||
          error.code === "STALE_CONFIRMATION" ||
          error.code === "CONFIRMATION_ALREADY_USED"
        ) {
          setNeedsRefresh(true);
        }
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Unable to place order right now. Please try again.");
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  const remainingSeconds = Number.isFinite(expiresAtMs)
    ? Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000))
    : 0;
  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;

  return (
    <section className="card checkout-panel" aria-label="Order Preview and Confirmation">
      <div className="menu-top-bar">
        <button
          type="button"
          className="btn-secondary btn-compact"
          disabled={submitting}
          onClick={onBackToBrowse}
        >
          ← Back to Cart
        </button>
        <span className="meta-pill">
          {isExpired
            ? "Preview expired"
            : `Confirmation valid for ${mins}:${String(secs).padStart(2, "0")}`}
        </span>
      </div>

      <div className="section-header">
        <h2>Review &amp; Confirm Order</h2>
        <p className="muted-text">
          From <strong>{preview.restaurant.name}</strong> ({preview.restaurant.city}) · Cart v
          {preview.cartVersion}
        </p>
      </div>

      {isCartStale && (
        <div className="alert alert-warning" role="alert">
          <span>
            Your cart was modified after this preview was generated. Refresh the preview before
            placing your order.
          </span>
          <div className="conflict-actions">
            <button
              type="button"
              className="btn-primary btn-compact"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              {refreshing ? "Refreshing..." : "Refresh Order Preview"}
            </button>
          </div>
        </div>
      )}

      {isExpired && !isCartStale && (
        <div className="alert alert-warning" role="alert">
          <span>
            This order confirmation has expired. Request a fresh preview to confirm current prices
            and availability.
          </span>
          <div className="conflict-actions">
            <button
              type="button"
              className="btn-primary btn-compact"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              {refreshing ? "Refreshing..." : "Refresh Order Preview"}
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="alert alert-error" role="alert">
          <div>{errorMessage}</div>
          {needsRefresh && !isExpired && !isCartStale && (
            <div className="conflict-actions" style={{ marginTop: "0.5rem" }}>
              <button
                type="button"
                className="btn-primary btn-compact"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                {refreshing ? "Refreshing..." : "Refresh Order Preview"}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="checkout-grid">
        <div className="checkout-items">
          <h3>Itemized Summary ({preview.totalItems} items)</h3>
          <ul className="preview-item-list">
            {preview.items.map((item) => (
              <li key={item.dishId} className="preview-item-row">
                <div>
                  <strong>{item.dishName}</strong>
                  <div className="muted-text cart-hint">
                    {item.quantity} × ₹{item.unitPrice} · Prep ~{item.prepMinutes} mins
                  </div>
                </div>
                <strong>₹{item.lineTotal}</strong>
              </li>
            ))}
          </ul>

          <div className="cart-summary">
            <div className="cart-summary-row">
              <span className="muted-text">Subtotal (Live DB Prices)</span>
              <span>₹{preview.subtotal}</span>
            </div>
            <div className="cart-summary-row cart-subtotal-row">
              <span>Order Total</span>
              <strong>₹{preview.subtotal}</strong>
            </div>
          </div>
        </div>

        <div className="checkout-confirm-box">
          <h3>Delivery &amp; ETA</h3>

          <div className="eta-card">
            {preview.etaBasis === "haversine_estimate" &&
            preview.estimatedTotalMinutes !== null &&
            preview.estimatedTravelMinutes !== null ? (
              <>
                <div className="eta-headline">
                  Estimated Delivery: <strong>{preview.estimatedTotalMinutes} mins</strong>
                </div>
                <p className="muted-text cart-hint">
                  {preview.estimatedPrepMinutes} mins prep + {preview.estimatedTravelMinutes} mins
                  travel ({preview.distanceKm} km estimated road distance)
                </p>
              </>
            ) : (
              <>
                <div className="eta-headline">
                  Estimated Prep Time: <strong>{preview.estimatedPrepMinutes} mins</strong>
                </div>
                <p className="muted-text cart-hint">
                  Travel time unavailable (no delivery coordinates saved on profile).
                </p>
              </>
            )}
          </div>

          <div className="field">
            <label htmlFor="checkout-address">Delivery Address</label>
            <input
              id="checkout-address"
              type="text"
              maxLength={500}
              disabled={submitting}
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Enter street, neighborhood, city"
            />
          </div>

          {isHighValue && (
            <div className="alert alert-warning" role="note">
              <strong>High-Value Order (Over ₹{HIGH_VALUE_ORDER_THRESHOLD}):</strong>{" "}
              {secondConfirmationId
                ? "Second confirmation token issued by backend. Click below to place your order."
                : "Backend-enforced two-step confirmation is required before placing this order."}
            </div>
          )}

          <label className={`confirm-checkbox ${explicitChecked ? "checked" : ""}`}>
            <input
              type="checkbox"
              checked={explicitChecked}
              disabled={submitting || mustRefresh}
              onChange={(e) => {
                setExplicitChecked(e.target.checked);
              }}
            />
            <span>
              I have reviewed the restaurant, items, delivery address, and total of{" "}
              <strong>₹{preview.subtotal}</strong> and explicitly confirm placing this order.
            </span>
          </label>

          <div className="checkout-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={submitting || mustRefresh || !explicitChecked}
              onClick={() => void handleConfirmAndPlace()}
            >
              {submitting
                ? isHighValue && !secondConfirmationId
                  ? "Confirming High-Value Order..."
                  : "Placing Order..."
                : isHighValue && !secondConfirmationId
                  ? "Confirm High-Value Order (Step 1 of 2)"
                  : isHighValue && secondConfirmationId
                    ? "Confirm Again & Place Order (Step 2 of 2)"
                    : "Confirm & Place Order"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
