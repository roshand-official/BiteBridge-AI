import React from "react";
import type { OrderResponse } from "@bitebridge/shared";

interface OrderSuccessCardProps {
  order: OrderResponse;
  onTrackOrder: (orderId: string) => void;
  onBrowseAgain: () => void;
  onOpenWorkspace: () => void;
}

export function OrderSuccessCard({
  order,
  onTrackOrder,
  onBrowseAgain,
  onOpenWorkspace,
}: OrderSuccessCardProps): React.JSX.Element {
  return (
    <section className="card success-order-card" aria-label="Order Placed Successfully">
      <div className="alert alert-success" role="status">
        Order placed successfully! Your cart has been cleared.
      </div>

      <div className="section-header">
        <span className="eyebrow">Order Confirmed</span>
        <h2>Order #{order.id.slice(0, 8)}</h2>
        <p className="muted-text">
          Full Order ID: <code>{order.id}</code>
        </p>
      </div>

      <div className="order-meta-grid">
        <div className="order-meta-item">
          <span className="muted-text">Status</span>
          <span className="status-pill">{order.status}</span>
        </div>
        <div className="order-meta-item">
          <span className="muted-text">Total Paid</span>
          <strong>₹{order.totalAmount}</strong>
        </div>
        <div className="order-meta-item">
          <span className="muted-text">Delivery Address</span>
          <strong>{order.deliveryAddress}</strong>
        </div>
        <div className="order-meta-item">
          <span className="muted-text">Estimated Delivery</span>
          <strong>
            {order.estimatedTotalMinutes !== null
              ? `${order.estimatedTotalMinutes} mins (${order.estimatedPrepMinutes ?? 0}m prep + ${order.estimatedTravelMinutes ?? 0}m travel)`
              : order.estimatedPrepMinutes !== null
                ? `${order.estimatedPrepMinutes} mins prep`
                : "Unavailable"}
          </strong>
        </div>
      </div>

      <div className="checkout-items" style={{ marginTop: "1.25rem" }}>
        <h3>Order Items</h3>
        <ul className="preview-item-list">
          {order.items.map((item) => (
            <li key={item.id} className="preview-item-row">
              <span>
                {item.quantity} × <strong>{item.dishName}</strong> (@ ₹{item.unitPrice})
              </span>
              <strong>₹{item.lineTotal}</strong>
            </li>
          ))}
        </ul>
      </div>

      <div className="placeholder-actions" style={{ marginTop: "1.5rem" }}>
        <button type="button" className="btn-primary" onClick={() => onTrackOrder(order.id)}>
          Track / Manage Order
        </button>
        <button type="button" className="btn-secondary" onClick={onBrowseAgain}>
          Browse Restaurants
        </button>
        <button type="button" className="btn-secondary" onClick={onOpenWorkspace}>
          Open Genie Workspace
        </button>
      </div>
    </section>
  );
}
