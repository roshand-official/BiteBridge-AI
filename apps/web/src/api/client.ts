import type {
  ApiErrorResponse,
  AuthResponse,
  LoginRequest,
  PublicUser,
  RegisterRequest,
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

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL?.trim() || "http://localhost:4000"
).replace(/\/+$/, "");

async function requestJson<T>(
  path: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    token?: string;
    body?: unknown;
    signal?: AbortSignal;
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

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method,
      headers,
      signal: options.signal,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "Unable to reach the BiteBridge API. Please check that the server is running.",
    );
  }

  const text = await response.text();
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
};
