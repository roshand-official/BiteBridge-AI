import React, { useCallback, useEffect, useState } from "react";
import type {
  CartResponse,
  OrderPreviewResponse,
  OrderResponse,
} from "@bitebridge/shared";
import { ApiClientError, apiClient } from "./api/client.js";
import { AuthPage } from "./components/AuthPage.js";
import { CartSidebar } from "./components/CartSidebar.js";
import { Header, type ActiveTab } from "./components/Header.js";
import { OrderCheckoutPanel } from "./components/OrderCheckoutPanel.js";
import { OrderSuccessCard } from "./components/OrderSuccessCard.js";
import { OrdersPage } from "./components/OrdersPage.js";
import { ProfileSettings } from "./components/ProfileSettings.js";
import { RestaurantBrowser } from "./components/RestaurantBrowser.js";
import { AuthProvider, useAuth } from "./context/AuthContext.js";

function AppShell(): React.JSX.Element {
  const { isAuthenticated, isRestoring, token, user, profile } = useAuth();
  const [activeTab, setActiveTab] = useState<ActiveTab>("browse");

  const [cart, setCart] = useState<CartResponse | null>(null);
  const [cartLoading, setCartLoading] = useState<boolean>(false);
  const [mutatingDishId, setMutatingDishId] = useState<string | null>(null);
  const [clearingCart, setClearingCart] = useState<boolean>(false);
  const [cartError, setCartError] = useState<string | null>(null);

  const [orderPreview, setOrderPreview] = useState<OrderPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [placedOrder, setPlacedOrder] = useState<OrderResponse | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab("browse");
    setCartError(null);
    setOrderPreview(null);
    setPlacedOrder(null);
    setSelectedOrderId(null);
  }, [isAuthenticated, user?.id]);

  const loadCart = useCallback(
    async (signal?: AbortSignal) => {
      if (!token || !isAuthenticated) {
        setCart(null);
        return;
      }
      setCartLoading(true);
      try {
        const nextCart = await apiClient.getCart(token, signal);
        if (!signal?.aborted) {
          setCart(nextCart);
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (!signal?.aborted) {
          setCartError(
            error instanceof ApiClientError ? error.message : "Unable to load your cart.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setCartLoading(false);
        }
      }
    },
    [token, isAuthenticated],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadCart(controller.signal);
    return () => controller.abort();
  }, [loadCart]);

  async function handleAddToCart(dishId: string, quantity: number): Promise<boolean> {
    if (!token) return false;
    setMutatingDishId(dishId);
    setCartError(null);
    try {
      const updated = await apiClient.addCartItem(token, { dishId, quantity });
      setCart(updated);
      return true;
    } catch (error) {
      setCartError(
        error instanceof ApiClientError ? error.message : "Could not add dish to cart.",
      );
      return false;
    } finally {
      setMutatingDishId(null);
    }
  }

  async function handleUpdateQuantity(dishId: string, quantity: number): Promise<void> {
    if (!token) return;
    setMutatingDishId(dishId);
    setCartError(null);
    try {
      const updated = await apiClient.updateCartItem(token, dishId, { quantity });
      setCart(updated);
    } catch (error) {
      setCartError(
        error instanceof ApiClientError ? error.message : "Could not update item quantity.",
      );
    } finally {
      setMutatingDishId(null);
    }
  }

  async function handleRemoveItem(dishId: string): Promise<void> {
    if (!token) return;
    setMutatingDishId(dishId);
    setCartError(null);
    try {
      const updated = await apiClient.removeCartItem(token, dishId);
      setCart(updated);
    } catch (error) {
      setCartError(
        error instanceof ApiClientError ? error.message : "Could not remove item from cart.",
      );
    } finally {
      setMutatingDishId(null);
    }
  }

  async function handleClearCart(): Promise<void> {
    if (!token) return;
    setClearingCart(true);
    setCartError(null);
    try {
      const updated = await apiClient.clearCart(token);
      setCart(updated);
      setOrderPreview(null);
    } catch (error) {
      setCartError(
        error instanceof ApiClientError ? error.message : "Could not clear your cart.",
      );
    } finally {
      setClearingCart(false);
    }
  }

  async function handleReviewOrder(): Promise<void> {
    if (!token) return;
    setPreviewLoading(true);
    setCartError(null);
    try {
      const preview = await apiClient.previewOrder(token);
      setPlacedOrder(null);
      setOrderPreview(preview);
    } catch (error) {
      setCartError(
        error instanceof ApiClientError
          ? error.message
          : "Unable to generate order preview right now.",
      );
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleOrderPlaced(order: OrderResponse): Promise<void> {
    setOrderPreview(null);
    setPlacedOrder(order);
    await loadCart();
  }

  return (
    <div className="app-shell">
      <Header
        activeTab={activeTab}
        cartItemCount={cart?.totalItems ?? 0}
        onSelectTab={setActiveTab}
      />

      <main className="main-content">
        {isRestoring ? (
          <section className="card loading-card" aria-busy="true" aria-live="polite">
            <div className="spinner" aria-hidden="true" />
            <p>Restoring your BiteBridge session...</p>
          </section>
        ) : !isAuthenticated || !user || !profile ? (
          <AuthPage />
        ) : activeTab === "profile" ? (
          <ProfileSettings />
        ) : activeTab === "orders" ? (
          <OrdersPage
            selectedOrderId={selectedOrderId}
            onSelectOrderId={setSelectedOrderId}
            onBrowseRestaurants={() => setActiveTab("browse")}
          />
        ) : activeTab === "workspace" ? (
          <div className="workspace-stack">
            <section className="card hero-card">
              <span className="eyebrow">Authenticated Session Ready</span>
              <h1>Welcome, {user.name}</h1>
              <p className="muted-text">
                Active guardrails: <strong>{profile.city}</strong> &middot;{" "}
                <strong>{profile.diet}</strong>
                {profile.allergens.length > 0
                  ? ` · Excluding ${profile.allergens.join(", ")}`
                  : " · No allergen exclusions"}
                {profile.budget !== null ? ` · Budget ≤ ₹${profile.budget}` : ""}
              </p>
            </section>

            <section className="card workspace-placeholder" aria-label="Genie Workspace">
              <h2>Genie Workspace</h2>
              <p className="muted-text">
                Conversational Genie ordering (<code>POST /agent/chat</code>) and order preview /
                confirmation / tracking will be connected here in the next task.
              </p>
              <div className="placeholder-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setActiveTab("browse")}
                >
                  Browse Restaurants &amp; Cart
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setActiveTab("profile")}
                >
                  Review Profile &amp; Preferences
                </button>
              </div>
            </section>
          </div>
        ) : placedOrder ? (
          <OrderSuccessCard
            order={placedOrder}
            onTrackOrder={(orderId) => {
              setPlacedOrder(null);
              setSelectedOrderId(orderId);
              setActiveTab("orders");
            }}
            onBrowseAgain={() => {
              setPlacedOrder(null);
              setActiveTab("browse");
            }}
            onOpenWorkspace={() => {
              setPlacedOrder(null);
              setActiveTab("workspace");
            }}
          />
        ) : orderPreview ? (
          <OrderCheckoutPanel
            preview={orderPreview}
            cart={cart}
            onRefreshPreview={handleReviewOrder}
            onOrderPlaced={handleOrderPlaced}
            onBackToBrowse={() => setOrderPreview(null)}
          />
        ) : (
          <div className="browse-layout">
            <RestaurantBrowser
              cart={cart}
              mutatingDishId={mutatingDishId}
              onAddToCart={handleAddToCart}
              onClearCart={handleClearCart}
            />
            <CartSidebar
              cart={cart}
              loading={cartLoading}
              mutatingDishId={mutatingDishId}
              clearing={clearingCart}
              previewLoading={previewLoading}
              errorMessage={cartError}
              onUpdateQuantity={handleUpdateQuantity}
              onRemoveItem={handleRemoveItem}
              onClearCart={handleClearCart}
              onReviewOrder={handleReviewOrder}
              onDismissError={() => setCartError(null)}
            />
          </div>
        )}
      </main>
    </div>
  );
}

export function App(): React.JSX.Element {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
