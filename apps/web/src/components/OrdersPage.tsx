import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  OrderParamsSchema,
  type OrderResponse,
  type OrderStatus,
  type PaginationMeta,
} from "@bitebridge/shared";
import { ApiClientError, apiClient } from "../api/client.js";
import { useAuth } from "../context/AuthContext.js";

const CANCELLABLE_STATUSES = new Set<OrderStatus>([
  "PLACED",
  "pending_confirmation",
  "confirmed",
]);

interface OrdersPageProps {
  selectedOrderId: string | null;
  onSelectOrderId: (orderId: string | null) => void;
  onBrowseRestaurants: () => void;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

function formatEtaSummary(order: OrderResponse): string {
  if (order.estimatedTotalMinutes !== null) {
    return `${order.estimatedTotalMinutes} mins (${order.estimatedPrepMinutes ?? 0}m prep + ${order.estimatedTravelMinutes ?? 0}m travel${order.distanceKm !== null ? `, ${order.distanceKm} km` : ""})`;
  }
  if (order.estimatedPrepMinutes !== null) {
    return `${order.estimatedPrepMinutes} mins prep (travel ETA unavailable without coordinates)`;
  }
  return "Unavailable";
}

export function OrdersPage({
  selectedOrderId,
  onSelectOrderId,
  onBrowseRestaurants,
}: OrdersPageProps): React.JSX.Element {
  const { token, logout } = useAuth();

  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState<number>(1);
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);

  const [lookupInput, setLookupInput] = useState<string>("");
  const [selectedOrder, setSelectedOrder] = useState<OrderResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [confirmingCancel, setConfirmingCancel] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const cancelLockRef = useRef(false);

  const fetchOrders = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoadingList(true);
      setListError(null);
      try {
        const res = await apiClient.listOrders(token, { page, limit: 10 }, signal);
        if (signal?.aborted) return;
        setOrders(res.orders);
        setPagination(res.pagination);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiClientError && error.statusCode === 401) {
          logout();
          return;
        }
        setListError(
          error instanceof ApiClientError ? error.message : "Unable to load your orders.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoadingList(false);
        }
      }
    },
    [token, page, logout],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchOrders(controller.signal);
    return () => controller.abort();
  }, [fetchOrders]);

  const fetchOrderDetail = useCallback(
    async (orderId: string, signal?: AbortSignal) => {
      if (!token) return;
      setLoadingDetail(true);
      setDetailError(null);
      try {
        const order = await apiClient.trackOrder(token, orderId, signal);
        if (signal?.aborted) return;
        setSelectedOrder(order);
        setConfirmingCancel(false);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiClientError && error.statusCode === 401) {
          logout();
          return;
        }
        setSelectedOrder(null);
        setDetailError(
          error instanceof ApiClientError ? error.message : "Unable to load order details.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoadingDetail(false);
        }
      }
    },
    [token, logout],
  );

  useEffect(() => {
    if (!selectedOrderId) {
      setSelectedOrder(null);
      setDetailError(null);
      setConfirmingCancel(false);
      return;
    }
    const controller = new AbortController();
    void fetchOrderDetail(selectedOrderId, controller.signal);
    return () => controller.abort();
  }, [selectedOrderId, fetchOrderDetail]);

  function handleLookupSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setDetailError(null);
    setActionMessage(null);

    const parsed = OrderParamsSchema.safeParse({ orderId: lookupInput.trim() });
    if (!parsed.success) {
      setDetailError(parsed.error.issues[0]?.message ?? "Please enter a valid Order ID UUID.");
      return;
    }
    onSelectOrderId(parsed.data.orderId);
  }

  async function handleConfirmCancel(): Promise<void> {
    if (!token || !selectedOrder || cancelLockRef.current || cancelling) {
      return;
    }

    cancelLockRef.current = true;
    setCancelling(true);
    setDetailError(null);
    setActionMessage(null);

    try {
      await apiClient.cancelOrder(token, selectedOrder.id);
      const refreshed = await apiClient.trackOrder(token, selectedOrder.id);
      setSelectedOrder(refreshed);
      setConfirmingCancel(false);
      setActionMessage(`Order #${refreshed.id.slice(0, 8)} has been cancelled.`);
      await fetchOrders();
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.statusCode === 401) {
          logout();
          return;
        }
        setDetailError(error.message);
        if (
          error.code === "ORDER_ALREADY_CANCELLED" ||
          error.code === "ORDER_CANNOT_BE_CANCELLED"
        ) {
          setConfirmingCancel(false);
          void fetchOrderDetail(selectedOrder.id);
          void fetchOrders();
        }
      } else {
        setDetailError("Unable to cancel order right now.");
      }
    } finally {
      cancelLockRef.current = false;
      setCancelling(false);
    }
  }

  const canCancel = selectedOrder !== null && CANCELLABLE_STATUSES.has(selectedOrder.status);

  return (
    <div className="orders-layout">
      <section className="card" aria-label="Order History">
        <div className="section-header">
          <h2>My Orders</h2>
          <p className="muted-text">Track active orders, review past orders, or cancel eligible orders.</p>
        </div>

        <form className="order-lookup-form" onSubmit={handleLookupSubmit} noValidate>
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Track by Order ID (UUID)..."
            aria-label="Track by Order ID"
          />
          <button type="submit" className="btn-secondary btn-compact">
            Track
          </button>
        </form>

        {listError && (
          <div className="alert alert-error" role="alert">
            {listError}
          </div>
        )}

        {loadingList ? (
          <div className="loading-inline" aria-busy="true">
            <div className="spinner" aria-hidden="true" />
            <span className="muted-text">Loading your orders...</span>
          </div>
        ) : orders.length === 0 ? (
          <div className="empty-state">
            <p className="muted-text">You have not placed any orders yet.</p>
            <button
              type="button"
              className="btn-primary btn-compact"
              onClick={onBrowseRestaurants}
            >
              Browse Restaurants
            </button>
          </div>
        ) : (
          <>
            <ul className="orders-list">
              {orders.map((order) => {
                const isSelected = selectedOrderId === order.id;
                return (
                  <li
                    key={order.id}
                    className={`order-list-card ${isSelected ? "selected" : ""}`}
                  >
                    <div className="order-list-top">
                      <strong>Order #{order.id.slice(0, 8)}</strong>
                      <span className={`order-status-badge status-${order.status}`}>
                        {order.status}
                      </span>
                    </div>
                    <div className="muted-text cart-hint">
                      {formatDateTime(order.createdAt)} · {order.items.length} item type(s)
                    </div>
                    <div className="order-list-bottom">
                      <strong>₹{order.totalAmount}</strong>
                      <button
                        type="button"
                        className="btn-secondary btn-compact"
                        onClick={() => {
                          setActionMessage(null);
                          onSelectOrderId(order.id);
                        }}
                      >
                        {isSelected ? "Viewing" : "View & Track"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {pagination && pagination.totalPages > 1 && (
              <div className="pagination-row">
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span className="muted-text">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </section>

      <section className="card" aria-label="Order Details and Tracking">
        {!selectedOrderId ? (
          <div className="empty-state">
            <p className="muted-text">
              Select an order from your history or enter an Order ID to track its status.
            </p>
          </div>
        ) : loadingDetail && !selectedOrder ? (
          <div className="loading-inline" aria-busy="true">
            <div className="spinner" aria-hidden="true" />
            <span className="muted-text">Loading order details...</span>
          </div>
        ) : (
          <>
            {detailError && (
              <div className="alert alert-error" role="alert">
                {detailError}
              </div>
            )}
            {actionMessage && (
              <div className="alert alert-success" role="status">
                {actionMessage}
              </div>
            )}

            {selectedOrder && (
              <>
                <div className="menu-top-bar">
                  <div>
                    <span className="eyebrow">Order Details</span>
                    <h2 style={{ margin: 0 }}>Order #{selectedOrder.id.slice(0, 8)}</h2>
                    <p className="muted-text cart-hint">
                      ID: <code>{selectedOrder.id}</code>
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    disabled={loadingDetail || cancelling}
                    onClick={() => {
                      setActionMessage(null);
                      void fetchOrderDetail(selectedOrder.id);
                    }}
                  >
                    {loadingDetail ? "Refreshing..." : "Refresh Status"}
                  </button>
                </div>

                <div className="order-meta-grid" style={{ marginTop: "1rem" }}>
                  <div className="order-meta-item">
                    <span className="muted-text">Status</span>
                    <span className={`order-status-badge status-${selectedOrder.status}`}>
                      {selectedOrder.status}
                    </span>
                  </div>
                  <div className="order-meta-item">
                    <span className="muted-text">Total</span>
                    <strong>₹{selectedOrder.totalAmount}</strong>
                  </div>
                  <div className="order-meta-item">
                    <span className="muted-text">Delivery Address</span>
                    <strong>{selectedOrder.deliveryAddress}</strong>
                  </div>
                  <div className="order-meta-item">
                    <span className="muted-text">Estimated Delivery</span>
                    <strong>{formatEtaSummary(selectedOrder)}</strong>
                  </div>
                </div>

                <div className="checkout-items" style={{ marginTop: "1.25rem" }}>
                  <h3>Items</h3>
                  <ul className="preview-item-list">
                    {selectedOrder.items.map((item) => (
                      <li key={item.id} className="preview-item-row">
                        <span>
                          {item.quantity} × <strong>{item.dishName}</strong> (@ ₹{item.unitPrice})
                        </span>
                        <strong>₹{item.lineTotal}</strong>
                      </li>
                    ))}
                  </ul>
                </div>

                {canCancel && (
                  <div className="order-cancel-box">
                    {!confirmingCancel ? (
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={cancelling}
                        onClick={() => setConfirmingCancel(true)}
                      >
                        Cancel Order
                      </button>
                    ) : (
                      <div className="alert alert-warning" role="alert">
                        <span>
                          Are you sure you want to cancel Order #{selectedOrder.id.slice(0, 8)}?
                          This cannot be undone.
                        </span>
                        <div className="conflict-actions">
                          <button
                            type="button"
                            className="btn-danger btn-compact"
                            disabled={cancelling}
                            onClick={() => void handleConfirmCancel()}
                          >
                            {cancelling ? "Cancelling..." : "Yes, Cancel Order"}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary btn-compact"
                            disabled={cancelling}
                            onClick={() => setConfirmingCancel(false)}
                          >
                            Keep Order
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
