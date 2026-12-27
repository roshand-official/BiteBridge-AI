import type {
  AddCartItemRequest,
  AgentChatRequest,
  AgentChatResponse,
  AgentResetResponse,
  ApiErrorResponse,
  AuthResponse,
  CartResponse,
  ConfirmHighValueOrderRequest,
  ConfirmHighValueOrderResponse,
  LoginRequest,
  OrderHistoryQuery,
  OrderHistoryResponse,
  OrderPreviewResponse,
  OrderResponse,
  PlaceOrderRequest,
  PublicUser,
  RegisterRequest,
  RestaurantMenuQuery,
  RestaurantMenuResponse,
  RestaurantSearchQuery,
  RestaurantSearchResponse,
  UpdateCartItemRequest,
  UpdateProfileRequest,
  UserProfileResponse,
} from "@bitebridge/shared";

export interface ProfileEnvelope {
  user: PublicUser;
  profile: UserProfileResponse;
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const AGENT_CHAT_TIMEOUT_MS = 30_000;

export function resolveApiBaseUrl(
  rawUrl: string | undefined = import.meta.env.VITE_API_BASE_URL,
  isDev: boolean = import.meta.env.DEV,
): string {
  const trimmed = rawUrl?.trim() ?? "";
  if (trimmed.length > 0) {
    return trimmed.replace(/\/+$/, "");
  }
  return isDev ? "http://localhost:4000" : "";
}

const API_BASE_URL = resolveApiBaseUrl();

async function requestJson<T>(
  path: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    token?: string;
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const requestController = new AbortController();
  let timedOut = false;

  const onCallerAbort = (): void => {
    requestController.abort();
  };

  if (options.signal) {
    if (options.signal.aborted) {
      requestController.abort();
    } else {
      options.signal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const timeoutId =
    timeoutMs > 0
      ? globalThis.setTimeout(() => {
          timedOut = true;
          requestController.abort();
        }, timeoutMs)
      : undefined;

  let response: Response;
  let text: string;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method,
      headers,
      signal: requestController.signal,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    text = await response.text();
  } catch (error) {
    if (timedOut) {
      throw new ApiClientError(
        408,
        "REQUEST_TIMEOUT",
        "Request timed out. Please try again.",
      );
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "Unable to reach the BiteBridge API. Please check that the server is running.",
    );
  } finally {
    if (timeoutId !== undefined) {
      globalThis.clearTimeout(timeoutId);
    }
    options.signal?.removeEventListener("abort", onCallerAbort);
  }

  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const apiErr = parsed as ApiErrorResponse | null;
    if (apiErr && typeof apiErr === "object" && apiErr.error) {
      throw new ApiClientError(
        response.status,
        apiErr.error.code,
        apiErr.error.message,
        apiErr.error.details,
      );
    }
    throw new ApiClientError(
      response.status,
      response.status === 401 ? "UNAUTHORIZED" : "API_ERROR",
      `Request failed with status ${response.status}`,
    );
  }

  return parsed as T;
}

export const apiClient = {
  register(payload: RegisterRequest, signal?: AbortSignal): Promise<AuthResponse> {
    return requestJson<AuthResponse>("/auth/register", {
      method: "POST",
      body: payload,
      signal,
    });
  },

  login(payload: LoginRequest, signal?: AbortSignal): Promise<AuthResponse> {
    return requestJson<AuthResponse>("/auth/login", {
      method: "POST",
      body: payload,
      signal,
    });
  },

  getProfile(token: string, signal?: AbortSignal): Promise<ProfileEnvelope> {
    return requestJson<ProfileEnvelope>("/profile", {
      method: "GET",
      token,
      signal,
    });
  },

  updateProfile(
    token: string,
    payload: UpdateProfileRequest,
    signal?: AbortSignal,
  ): Promise<ProfileEnvelope> {
    return requestJson<ProfileEnvelope>("/profile", {
      method: "PATCH",
      token,
      body: payload,
      signal,
    });
  },

  searchRestaurants(
    token: string,
    query: Partial<RestaurantSearchQuery>,
    signal?: AbortSignal,
  ): Promise<RestaurantSearchResponse> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") {
        params.set(key, String(value));
      }
    }
    const qs = params.toString();
    return requestJson<RestaurantSearchResponse>(`/restaurants${qs ? `?${qs}` : ""}`, {
      method: "GET",
      token,
      signal,
    });
  },

  getRestaurantMenu(
    token: string,
    restaurantId: string,
    query: Partial<RestaurantMenuQuery>,
    signal?: AbortSignal,
  ): Promise<RestaurantMenuResponse> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") {
        params.set(key, String(value));
      }
    }
    const qs = params.toString();
    return requestJson<RestaurantMenuResponse>(
      `/restaurants/${encodeURIComponent(restaurantId)}/menu${qs ? `?${qs}` : ""}`,
      {
        method: "GET",
        token,
        signal,
      },
    );
  },

  getCart(token: string, signal?: AbortSignal): Promise<CartResponse> {
    return requestJson<CartResponse>("/cart", {
      method: "GET",
      token,
      signal,
    });
  },

  addCartItem(
    token: string,
    payload: AddCartItemRequest,
    signal?: AbortSignal,
  ): Promise<CartResponse> {
    return requestJson<CartResponse>("/cart/items", {
      method: "POST",
      token,
      body: payload,
      signal,
    });
  },

  updateCartItem(
    token: string,
    dishId: string,
    payload: UpdateCartItemRequest,
    signal?: AbortSignal,
  ): Promise<CartResponse> {
    return requestJson<CartResponse>(`/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      token,
      body: payload,
      signal,
    });
  },

  removeCartItem(
    token: string,
    dishId: string,
    signal?: AbortSignal,
  ): Promise<CartResponse> {
    return requestJson<CartResponse>(`/cart/items/${encodeURIComponent(dishId)}`, {
      method: "DELETE",
      token,
      signal,
    });
  },

  clearCart(token: string, signal?: AbortSignal): Promise<CartResponse> {
    return requestJson<CartResponse>("/cart", {
      method: "DELETE",
      token,
      signal,
    });
  },

  previewOrder(token: string, signal?: AbortSignal): Promise<OrderPreviewResponse> {
    return requestJson<OrderPreviewResponse>("/orders/preview", {
      method: "POST",
      token,
      signal,
    });
  },

  confirmHighValueOrder(
    token: string,
    payload: ConfirmHighValueOrderRequest,
    signal?: AbortSignal,
  ): Promise<ConfirmHighValueOrderResponse> {
    return requestJson<ConfirmHighValueOrderResponse>("/orders/confirm-high-value", {
      method: "POST",
      token,
      body: payload,
      signal,
    });
  },

  placeOrder(
    token: string,
    payload: PlaceOrderRequest,
    signal?: AbortSignal,
  ): Promise<OrderResponse> {
    return requestJson<OrderResponse>("/orders", {
      method: "POST",
      token,
      body: payload,
      signal,
    });
  },

  listOrders(
    token: string,
    query: Partial<OrderHistoryQuery> = {},
    signal?: AbortSignal,
  ): Promise<OrderHistoryResponse> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        params.set(key, String(value));
      }
    }
    const qs = params.toString();
    return requestJson<OrderHistoryResponse>(`/orders${qs ? `?${qs}` : ""}`, {
      method: "GET",
      token,
      signal,
    });
  },

  trackOrder(
    token: string,
    orderId: string,
    signal?: AbortSignal,
  ): Promise<OrderResponse> {
    return requestJson<OrderResponse>(`/orders/${encodeURIComponent(orderId)}`, {
      method: "GET",
      token,
      signal,
    });
  },

  cancelOrder(
    token: string,
    orderId: string,
    signal?: AbortSignal,
  ): Promise<OrderResponse> {
    return requestJson<OrderResponse>(`/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      token,
      signal,
    });
  },

  agentChat(
    token: string,
    payload: AgentChatRequest,
    signal?: AbortSignal,
  ): Promise<AgentChatResponse> {
    return requestJson<AgentChatResponse>("/agent/chat", {
      method: "POST",
      token,
      body: payload,
      signal,
      timeoutMs: AGENT_CHAT_TIMEOUT_MS,
    });
  },

  agentReset(token: string, signal?: AbortSignal): Promise<AgentResetResponse> {
    return requestJson<AgentResetResponse>("/agent/reset", {
      method: "POST",
      token,
      signal,
    });
  },
};
