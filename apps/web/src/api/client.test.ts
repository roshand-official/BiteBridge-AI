import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_CHAT_TIMEOUT_MS,
  ApiClientError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  apiClient,
  resolveApiBaseUrl,
} from "./client.js";

describe("apiClient", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("attaches Bearer token on authenticated requests and omits it on login", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "jwt-123",
            expiresIn: "1h",
            user: {
              id: "11111111-1111-1111-1111-111111111111",
              name: "Asha",
              email: "asha@example.com",
              createdAt: "2026-12-27T00:00:00.000Z",
            },
            profile: {
              id: "22222222-2222-2222-2222-222222222222",
              userId: "11111111-1111-1111-1111-111111111111",
              city: "Bengaluru",
              address: null,
              diet: "veg",
              allergens: [],
              budget: 500,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: {
              id: "11111111-1111-1111-1111-111111111111",
              name: "Asha",
              email: "asha@example.com",
              createdAt: "2026-12-27T00:00:00.000Z",
            },
            profile: {
              id: "22222222-2222-2222-2222-222222222222",
              userId: "11111111-1111-1111-1111-111111111111",
              city: "Bengaluru",
              address: null,
              diet: "veg",
              allergens: [],
              budget: 500,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const loginRes = await apiClient.login({
      email: "asha@example.com",
      password: "Password123!",
    });
    expect(loginRes.token).toBe("jwt-123");

    const loginInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const loginHeaders = loginInit.headers as Record<string, string>;
    expect(loginHeaders.Authorization).toBeUndefined();

    const profileRes = await apiClient.getProfile("jwt-123");
    expect(profileRes.user.email).toBe("asha@example.com");

    const profileInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const profileHeaders = profileInit.headers as Record<string, string>;
    expect(profileHeaders.Authorization).toBe("Bearer jwt-123");
  });

  it("parses standardized API error responses into ApiClientError", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Invalid email or password",
          },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      apiClient.login({ email: "asha@example.com", password: "wrong" }),
    ).rejects.toMatchObject({
      name: "ApiClientError",
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password",
    });
  });

  it("handles non-JSON HTTP error responses with fallback error codes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("Bad Gateway", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiClient.getCart("jwt-123")).rejects.toMatchObject({
      name: "ApiClientError",
      statusCode: 502,
      code: "API_ERROR",
    });
  });

  it("throws ApiClientError(0, NETWORK_ERROR) on network failure and rethrows AbortError", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
    vi.stubGlobal("fetch", fetchMock);

    try {
      await apiClient.getProfile("jwt-123");
      expect.unreachable("Expected NETWORK_ERROR");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiClientError);
      expect((error as ApiClientError).statusCode).toBe(0);
      expect((error as ApiClientError).code).toBe("NETWORK_ERROR");
    }

    await expect(apiClient.getProfile("jwt-123")).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("forwards AbortSignal on explicitly aborted requests, rethrows AbortError, and preserves stored auth token", async () => {
    window.localStorage.setItem("bitebridge_auth_token", "jwt-keep-me");
    try {
      const controller = new AbortController();

      const fetchMock = vi.fn().mockImplementation(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const sig = init?.signal;
            if (sig?.aborted) {
              reject(new DOMException("The operation was aborted.", "AbortError"));
              return;
            }
            sig?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const pending = apiClient.getProfile("jwt-keep-me", controller.signal);
      controller.abort();

      await expect(pending).rejects.toMatchObject({
        name: "AbortError",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const passedSignal = (fetchMock.mock.calls[0]?.[1] as RequestInit).signal;
      expect(passedSignal).toBeInstanceOf(AbortSignal);
      expect(passedSignal?.aborted).toBe(true);
      expect(window.localStorage.getItem("bitebridge_auth_token")).toBe("jwt-keep-me");
    } finally {
      window.localStorage.removeItem("bitebridge_auth_token");
    }
  });

  it("times out after default timeout with 408 REQUEST_TIMEOUT without removing stored auth token", async () => {
    vi.useFakeTimers();
    window.localStorage.setItem("bitebridge_auth_token", "jwt-keep-timeout");
    try {
      const fetchMock = vi.fn().mockImplementation(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const pending = apiClient.getProfile("jwt-keep-timeout");
      const expectation = expect(pending).rejects.toMatchObject({
        name: "ApiClientError",
        statusCode: 408,
        code: "REQUEST_TIMEOUT",
      });

      await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
      await expectation;
      expect(window.localStorage.getItem("bitebridge_auth_token")).toBe("jwt-keep-timeout");
    } finally {
      window.localStorage.removeItem("bitebridge_auth_token");
    }
  });

  it("allows longer timeout for agentChat before timing out with 408 REQUEST_TIMEOUT", async () => {
    vi.useFakeTimers();
    let settled = false;

    const fetchMock = vi.fn().mockImplementation(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const pending = apiClient.agentChat("jwt-123", { message: "hello" }).catch((err: unknown) => {
      settled = true;
      throw err;
    });

    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(settled).toBe(false);

    const expectation = expect(pending).rejects.toMatchObject({
      name: "ApiClientError",
      statusCode: 408,
      code: "REQUEST_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(AGENT_CHAT_TIMEOUT_MS - DEFAULT_REQUEST_TIMEOUT_MS);
    await expectation;
  });

  it("uses same-origin relative URLs in production when VITE_API_BASE_URL is unset", () => {
    expect(resolveApiBaseUrl(undefined, false)).toBe("");
    expect(resolveApiBaseUrl("  ", false)).toBe("");
    expect(resolveApiBaseUrl(undefined, true)).toBe("http://localhost:4000");
    expect(resolveApiBaseUrl("https://api.bitebridge.ai/", false)).toBe(
      "https://api.bitebridge.ai",
    );
  });
});
