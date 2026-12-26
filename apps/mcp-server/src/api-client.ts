import type { ApiErrorResponse, PublicUser, UserProfileResponse } from "@bitebridge/shared";

export interface AuthenticatedUserContext {
  token: string;
  user: PublicUser;
  profile: UserProfileResponse;
}

export class CommerceApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "CommerceApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class CommerceApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  public async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    token: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
    },
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (options?.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    let body: string | undefined;
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    const response = await fetch(url.toString(), {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    });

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
        throw new CommerceApiError(
          response.status,
          apiErr.error.code,
          apiErr.error.message,
          apiErr.error.details,
        );
      }
      throw new CommerceApiError(
        response.status,
        "COMMERCE_API_ERROR",
        `Commerce API returned HTTP ${response.status}`,
      );
    }

    return parsed as T;
  }

  public async verifyUserProfile(token: string): Promise<AuthenticatedUserContext> {
    const data = await this.request<{ user: PublicUser; profile: UserProfileResponse }>(
      "GET",
      "/profile",
      token,
    );
    return {
      token,
      user: data.user,
      profile: data.profile,
    };
  }
}
