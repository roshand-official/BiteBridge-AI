import React, { useCallback, useEffect, useState } from "react";
import {
  CitySchema,
  type CartResponse,
  type City,
  type DishMenuItem,
  type PaginationMeta,
  type RestaurantSummary,
  type VegType,
} from "@bitebridge/shared";
import { ApiClientError, apiClient } from "../api/client.js";
import { useAuth } from "../context/AuthContext.js";

const CUISINES = [
  "South Indian",
  "North Indian",
  "Chinese",
  "Street Food",
  "Healthy",
  "Seafood",
  "Biryani",
  "Desserts",
] as const;

interface RestaurantBrowserProps {
  cart: CartResponse | null;
  mutatingDishId: string | null;
  onAddToCart: (dishId: string, quantity: number) => Promise<boolean>;
  onClearCart: () => Promise<boolean>;
  onSelectRestaurant?: (restaurant: RestaurantSummary | null) => void;
}

function formatPriceBand(band: number): string {
  return "₹".repeat(Math.max(1, Math.min(4, band)));
}

function vegLabel(vegType: VegType): string {
  if (vegType === "veg") return "Veg";
  if (vegType === "egg") return "Egg";
  return "Non-Veg";
}

export function RestaurantBrowser({
  cart,
  mutatingDishId,
  onAddToCart,
  onClearCart,
  onSelectRestaurant,
}: RestaurantBrowserProps): React.JSX.Element {
  const { token, profile, logout } = useAuth();

  // Search filters
  const [city, setCity] = useState<string>(profile?.city ?? "");
  const [cuisine, setCuisine] = useState<string>("");
  const [searchName, setSearchName] = useState<string>("");
  const [minRating, setMinRating] = useState<string>("");
  const [priceBand, setPriceBand] = useState<string>("");
  const [page, setPage] = useState<number>(1);

  // Restaurant list state
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loadingRestaurants, setLoadingRestaurants] = useState<boolean>(false);
  const [restaurantError, setRestaurantError] = useState<string | null>(null);

  // Selected restaurant & menu state
  const [selectedRestaurant, setSelectedRestaurant] = useState<RestaurantSummary | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishMenuItem[]>([]);
  const [menuPagination, setMenuPagination] = useState<PaginationMeta | null>(null);
  const [loadingMenu, setLoadingMenu] = useState<boolean>(false);
  const [menuError, setMenuError] = useState<string | null>(null);

  // Menu filters
  const [dishQuery, setDishQuery] = useState<string>("");
  const [vegTypeFilter, setVegTypeFilter] = useState<string>("");
  const [jainOnly, setJainOnly] = useState<boolean>(false);
  const [maxPriceFilter, setMaxPriceFilter] = useState<string>("");
  const [maxSpiceFilter, setMaxSpiceFilter] = useState<string>("");
  const [menuPage, setMenuPage] = useState<number>(1);

  // Conflict retry prompt when adding from a different restaurant
  const [conflictDishId, setConflictDishId] = useState<string | null>(null);

  useEffect(() => {
    if (profile?.city) {
      setCity(profile.city);
      setPage(1);
    }
  }, [profile?.city]);

  const fetchRestaurants = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoadingRestaurants(true);
      setRestaurantError(null);
      try {
        const res = await apiClient.searchRestaurants(
          token,
          {
            ...(city ? { city: city as City } : {}),
            ...(cuisine ? { cuisine } : {}),
            ...(searchName.trim() ? { name: searchName.trim() } : {}),
            ...(minRating ? { minRating: Number(minRating) } : {}),
            ...(priceBand ? { priceBand: Number(priceBand) } : {}),
            page,
            limit: 12,
          },
          signal,
        );
        if (signal?.aborted) return;
        setRestaurants(res.restaurants);
        setPagination(res.pagination);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiClientError && error.statusCode === 401) {
          logout();
          return;
        }
        setRestaurantError(
          error instanceof ApiClientError
            ? error.message
            : "Failed to load restaurants.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoadingRestaurants(false);
        }
      }
    },
    [token, city, cuisine, searchName, minRating, priceBand, page, logout],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchRestaurants(controller.signal);
    return () => controller.abort();
  }, [fetchRestaurants]);

  const fetchMenu = useCallback(
    async (restaurantId: string, signal?: AbortSignal) => {
      if (!token) return;
      setLoadingMenu(true);
      setMenuError(null);

      let parsedMaxPrice: number | undefined;
      if (maxPriceFilter.trim()) {
        const num = Number(maxPriceFilter.trim());
        if (!Number.isInteger(num) || num <= 0) {
          setMenuError("Max price must be a positive whole number.");
          setLoadingMenu(false);
          return;
        }
        parsedMaxPrice = num;
      }

      try {
        const res = await apiClient.getRestaurantMenu(
          token,
          restaurantId,
          {
            ...(dishQuery.trim() ? { q: dishQuery.trim() } : {}),
            ...(vegTypeFilter ? { vegType: vegTypeFilter as VegType } : {}),
            ...(jainOnly ? { jainFriendly: true } : {}),
            ...(parsedMaxPrice !== undefined ? { maxPrice: parsedMaxPrice } : {}),
            ...(maxSpiceFilter !== "" ? { maxSpiceLevel: Number(maxSpiceFilter) } : {}),
            page: menuPage,
            limit: 25,
          },
          signal,
        );
        if (signal?.aborted) return;
        setSelectedRestaurant(res.restaurant);
        setMenuDishes(res.dishes);
        setMenuPagination(res.pagination);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiClientError && error.statusCode === 401) {
          logout();
          return;
        }
        setMenuError(
          error instanceof ApiClientError
            ? error.message
            : "Failed to load restaurant menu.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoadingMenu(false);
        }
      }
    },
    [token, dishQuery, vegTypeFilter, jainOnly, maxPriceFilter, maxSpiceFilter, menuPage, profile, logout],
  );

  useEffect(() => {
    if (!selectedRestaurant) return;
    const controller = new AbortController();
    void fetchMenu(selectedRestaurant.id, controller.signal);
    return () => controller.abort();
  }, [selectedRestaurant?.id, fetchMenu]);

  function handleOpenRestaurant(restaurant: RestaurantSummary): void {
    setDishQuery("");
    setVegTypeFilter("");
    setJainOnly(false);
    setMaxPriceFilter("");
    setMaxSpiceFilter("");
    setMenuPage(1);
    setConflictDishId(null);
    setSelectedRestaurant(restaurant);
    onSelectRestaurant?.(restaurant);
  }

  function handleResetFilters(): void {
    setCity(profile?.city ?? "");
    setCuisine("");
    setSearchName("");
    setMinRating("");
    setPriceBand("");
    setPage(1);
  }

  async function handleAddDish(dishId: string): Promise<void> {
    setConflictDishId(null);
    const ok = await onAddToCart(dishId, 1);
    if (!ok && cart?.restaurantId && selectedRestaurant && cart.restaurantId !== selectedRestaurant.id) {
      setConflictDishId(dishId);
    }
  }

  async function handleClearAndAdd(dishId: string): Promise<void> {
    const cleared = await onClearCart();
    setConflictDishId(null);
    if (!cleared) {
      return;
    }
    await onAddToCart(dishId, 1);
  }

  if (selectedRestaurant) {
    return (
      <section className="card browser-panel" aria-label={`Menu for ${selectedRestaurant.name}`}>
        <div className="menu-top-bar">
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={() => {
              setSelectedRestaurant(null);
              onSelectRestaurant?.(null);
              setConflictDishId(null);
            }}
          >
            ← All Restaurants
          </button>
          <span className="meta-pill">
            {selectedRestaurant.cuisine} · {selectedRestaurant.city}
          </span>
        </div>

        <div className="restaurant-banner">
          <div>
            <h2>{selectedRestaurant.name}</h2>
            <p className="muted-text">{selectedRestaurant.description}</p>
          </div>
          <div className="restaurant-stats">
            <span className="rating-badge">★ {selectedRestaurant.rating.toFixed(1)}</span>
            <span className="meta-pill">{formatPriceBand(selectedRestaurant.priceBand)}</span>
            <span className="meta-pill">{selectedRestaurant.openHours}</span>
          </div>
        </div>

        {profile && (
          <div className="guardrail-banner" role="note">
            Showing dishes eligible for your saved profile: <strong>{profile.diet}</strong>
            {profile.allergens.length > 0 ? ` · excluding ${profile.allergens.join(", ")}` : ""}
            {profile.budget !== null ? ` · max ₹${profile.budget}` : ""}
          </div>
        )}

        {conflictDishId && (
          <div className="alert alert-warning" role="alert">
            <span>
              Your cart currently contains items from <strong>{cart?.restaurant?.name}</strong>.
              Clear your cart to add items from <strong>{selectedRestaurant.name}</strong>?
            </span>
            <div className="conflict-actions">
              <button
                type="button"
                className="btn-primary btn-compact"
                onClick={() => void handleClearAndAdd(conflictDishId)}
              >
                Clear Cart &amp; Add Item
              </button>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => setConflictDishId(null)}
              >
                Keep Current Cart
              </button>
            </div>
          </div>
        )}

        <div className="filter-bar" aria-label="Filter menu">
          <div className="field">
            <label htmlFor="menu-search">Dish Name</label>
            <input
              id="menu-search"
              type="text"
              value={dishQuery}
              onChange={(e) => {
                setDishQuery(e.target.value);
                setMenuPage(1);
              }}
              placeholder="e.g. Dosa, Biryani..."
            />
          </div>

          <div className="field">
            <label htmlFor="menu-veg">Type</label>
            <select
              id="menu-veg"
              value={vegTypeFilter}
              onChange={(e) => {
                setVegTypeFilter(e.target.value);
                setMenuPage(1);
              }}
            >
              <option value="">All eligible</option>
              <option value="veg">Veg</option>
              <option value="egg">Egg</option>
              <option value="nonveg">Non-Veg</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="menu-max-price">Max Price (₹)</label>
            <input
              id="menu-max-price"
              type="number"
              min={1}
              step={1}
              value={maxPriceFilter}
              onChange={(e) => {
                setMaxPriceFilter(e.target.value);
                setMenuPage(1);
              }}
              placeholder="Any"
            />
          </div>

          <div className="field">
            <label htmlFor="menu-spice">Max Spice</label>
            <select
              id="menu-spice"
              value={maxSpiceFilter}
              onChange={(e) => {
                setMaxSpiceFilter(e.target.value);
                setMenuPage(1);
              }}
            >
              <option value="">Any (0–5)</option>
              <option value="1">Mild (≤ 1)</option>
              <option value="2">Medium (≤ 2)</option>
              <option value="3">Spicy (≤ 3)</option>
              <option value="4">Very Spicy (≤ 4)</option>
            </select>
          </div>

          <label className={`checkbox-chip menu-jain-toggle ${jainOnly ? "selected" : ""}`}>
            <input
              type="checkbox"
              checked={jainOnly}
              onChange={(e) => {
                setJainOnly(e.target.checked);
                setMenuPage(1);
              }}
            />
            <span>Jain-friendly only</span>
          </label>
        </div>

        {menuError && (
          <div className="alert alert-error" role="alert">
            {menuError}
          </div>
        )}

        {loadingMenu ? (
          <div className="loading-inline" aria-busy="true">
            <div className="spinner" aria-hidden="true" />
            <span className="muted-text">Loading menu...</span>
          </div>
        ) : menuDishes.length === 0 ? (
          <div className="empty-state">
            <p className="muted-text">
              No eligible dishes match your current filters and saved dietary/allergen profile.
            </p>
          </div>
        ) : (
          <>
            <div className="dish-list">
              {menuDishes.map((dish) => {
                const inCart = cart?.items.find((i) => i.dishId === dish.id);
                const isAdding = mutatingDishId === dish.id;
                return (
                  <article key={dish.id} className="dish-card">
                    <div className="dish-main">
                      <div className="dish-title-row">
                        <h3>{dish.name}</h3>
                        <span className={`diet-tag diet-${dish.vegType}`}>
                          {vegLabel(dish.vegType)}
                        </span>
                        {dish.jainFriendly && <span className="jain-tag">Jain</span>}
                      </div>
                      <div className="dish-meta muted-text">
                        <span>Spice {dish.spiceLevel}/5</span>
                        <span>·</span>
                        <span>Prep ~{dish.prepMinutes} mins</span>
                        <span>·</span>
                        <span>★ {dish.rating.toFixed(1)}</span>
                        <span>·</span>
                        <span>
                          {dish.allergens.length > 0
                            ? `Allergens: ${dish.allergens.join(", ")}`
                            : "No listed allergens"}
                        </span>
                      </div>
                    </div>

                    <div className="dish-action">
                      <strong className="dish-price">₹{dish.price}</strong>
                      <button
                        type="button"
                        className="btn-primary btn-compact"
                        disabled={isAdding}
                        onClick={() => void handleAddDish(dish.id)}
                      >
                        {isAdding
                          ? "Adding..."
                          : inCart
                            ? `Add +1 (${inCart.quantity} in cart)`
                            : "Add to Cart"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {menuPagination && menuPagination.totalPages > 1 && (
              <div className="pagination-row">
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={menuPage <= 1}
                  onClick={() => setMenuPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span className="muted-text">
                  Page {menuPagination.page} of {menuPagination.totalPages}
                </span>
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={menuPage >= menuPagination.totalPages}
                  onClick={() => setMenuPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <section className="card browser-panel" aria-label="Discover Open Restaurants">
      <div className="section-header">
        <div>
          <h2>Discover Open Restaurants</h2>
          <p className="muted-text">
            Only currently open restaurants are shown. Menus automatically enforce your saved
            dietary, allergen, and budget guardrails.
          </p>
        </div>
      </div>

      <div className="filter-bar" aria-label="Search restaurants">
        <div className="field">
          <label htmlFor="search-city">City</label>
          <select
            id="search-city"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All cities</option>
            {CitySchema.options.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="search-cuisine">Cuisine</label>
          <select
            id="search-cuisine"
            value={cuisine}
            onChange={(e) => {
              setCuisine(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All cuisines</option>
            {CUISINES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="search-name">Restaurant Name</label>
          <input
            id="search-name"
            type="text"
            value={searchName}
            onChange={(e) => {
              setSearchName(e.target.value);
              setPage(1);
            }}
            placeholder="Search by name..."
          />
        </div>

        <div className="field">
          <label htmlFor="search-rating">Min Rating</label>
          <select
            id="search-rating"
            value={minRating}
            onChange={(e) => {
              setMinRating(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Any rating</option>
            <option value="3.5">3.5+</option>
            <option value="4">4.0+</option>
            <option value="4.5">4.5+</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="search-price">Price Band</label>
          <select
            id="search-price"
            value={priceBand}
            onChange={(e) => {
              setPriceBand(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Any</option>
            <option value="1">₹ (Budget)</option>
            <option value="2">₹₹ (Moderate)</option>
            <option value="3">₹₹₹ (Premium)</option>
          </select>
        </div>

        <button
          type="button"
          className="btn-secondary btn-compact filter-reset-btn"
          onClick={handleResetFilters}
        >
          Reset
        </button>
      </div>

      {restaurantError && (
        <div className="alert alert-error" role="alert">
          {restaurantError}
        </div>
      )}

      {loadingRestaurants ? (
        <div className="loading-inline" aria-busy="true">
          <div className="spinner" aria-hidden="true" />
          <span className="muted-text">Searching open restaurants...</span>
        </div>
      ) : restaurants.length === 0 ? (
        <div className="empty-state">
          <p className="muted-text">No open restaurants matched your search criteria.</p>
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={handleResetFilters}
          >
            Reset Search Filters
          </button>
        </div>
      ) : (
        <>
          <div className="restaurant-grid">
            {restaurants.map((rest) => (
              <article key={rest.id} className="restaurant-card">
                <div className="restaurant-card-top">
                  <div>
                    <h3>{rest.name}</h3>
                    <span className="muted-text restaurant-sub">
                      {rest.cuisine} · {rest.city}
                    </span>
                  </div>
                  <span className="rating-badge">★ {rest.rating.toFixed(1)}</span>
                </div>

                <p className="muted-text restaurant-desc">{rest.description}</p>

                <div className="restaurant-card-footer">
                  <div className="restaurant-tags">
                    <span className="meta-pill">{formatPriceBand(rest.priceBand)}</span>
                    <span className="meta-pill">{rest.openHours}</span>
                  </div>
                  <button
                    type="button"
                    className="btn-primary btn-compact"
                    onClick={() => handleOpenRestaurant(rest)}
                  >
                    View Menu
                  </button>
                </div>
              </article>
            ))}
          </div>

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
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} open)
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
  );
}
