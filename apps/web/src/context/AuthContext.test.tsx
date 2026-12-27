import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, apiClient } from "../api/client.js";
import { AuthProvider, useAuth } from "./AuthContext.js";

const SAMPLE_USER = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Asha Rao",
  email: "asha@example.com",
  createdAt: "2026-12-27T00:00:00.000Z",
};

const SAMPLE_PROFILE = {
  id: "22222222-2222-2222-2222-222222222222",
  userId: SAMPLE_USER.id,
  city: "Bengaluru",
  address: "10 MG Road",
  diet: "veg" as const,
  allergens: [],
  budget: 500,
};

function AuthHarness() {
  const { isAuthenticated, isRestoring, token, user, login, register, logout } = useAuth();

  return (
    <div>
      <div data-testid="restoring">{String(isRestoring)}</div>
      <div data-testid="authenticated">{String(isAuthenticated)}</div>
      <div data-testid="token">{token ?? "none"}</div>
      <div data-testid="user-name">{user?.name ?? "none"}</div>
      <button
        type="button"
        onClick={() =>
          void login({ email: "asha@example.com", password: "Password123!" })
        }
      >
        Login
      </button>
      <button
        type="button"
        onClick={() =>
          void register({
            name: "Asha Rao",
            email: "asha@example.com",
            password: "Password123!",
            city: "Bengaluru",
            diet: "veg",
            allergens: [],
          })
        }
      >
        Register
      </button>
      <button type="button" onClick={logout}>
        Logout
      </button>
    </div>
  );
}

describe("AuthContext", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("restores session from stored JWT on startup", async () => {
    window.localStorage.setItem("bitebridge_auth_token", "stored-jwt");
    vi.spyOn(apiClient, "getProfile").mockResolvedValue({
      user: SAMPLE_USER,
      profile: SAMPLE_PROFILE,
    });

    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("restoring")).toHaveTextContent("false");
    });
    expect(screen.getByTestId("authenticated")).toHaveTextContent("true");
    expect(screen.getByTestId("user-name")).toHaveTextContent("Asha Rao");
    expect(screen.getByTestId("token")).toHaveTextContent("stored-jwt");
  });

  it("clears invalid session on 401 and 404 startup errors", async () => {
    for (const statusCode of [401, 404]) {
      window.localStorage.setItem("bitebridge_auth_token", `bad-jwt-${statusCode}`);
      vi.spyOn(apiClient, "getProfile").mockRejectedValueOnce(
        new ApiClientError(statusCode, "UNAUTHORIZED", "Invalid session"),
      );

      const { unmount } = render(
        <AuthProvider>
          <AuthHarness />
        </AuthProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("restoring")).toHaveTextContent("false");
      });
      expect(screen.getByTestId("authenticated")).toHaveTextContent("false");
      expect(screen.getByTestId("token")).toHaveTextContent("none");
      expect(window.localStorage.getItem("bitebridge_auth_token")).toBeNull();
      unmount();
    }
  });

  it("preserves stored JWT when startup getProfile hits a network error", async () => {
    window.localStorage.setItem("bitebridge_auth_token", "valid-jwt-offline");
    vi.spyOn(apiClient, "getProfile").mockRejectedValueOnce(
      new ApiClientError(0, "NETWORK_ERROR", "Server unreachable"),
    );

    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("restoring")).toHaveTextContent("false");
    });
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBe("valid-jwt-offline");
    expect(screen.getByTestId("token")).toHaveTextContent("valid-jwt-offline");
  });

  it("supports login, register, and logout", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "login").mockResolvedValue({
      token: "login-jwt",
      expiresIn: "1h",
      user: SAMPLE_USER,
      profile: SAMPLE_PROFILE,
    });
    vi.spyOn(apiClient, "register").mockResolvedValue({
      token: "register-jwt",
      expiresIn: "1h",
      user: { ...SAMPLE_USER, name: "New User" },
      profile: SAMPLE_PROFILE,
    });

    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Login" }));
    await waitFor(() => {
      expect(screen.getByTestId("authenticated")).toHaveTextContent("true");
    });
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBe("login-jwt");

    await user.click(screen.getByRole("button", { name: "Logout" }));
    expect(screen.getByTestId("authenticated")).toHaveTextContent("false");
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Register" }));
    await waitFor(() => {
      expect(screen.getByTestId("user-name")).toHaveTextContent("New User");
    });
    expect(window.localStorage.getItem("bitebridge_auth_token")).toBe("register-jwt");
  });

  it("ignores stale startup restoration result if login completes first", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("bitebridge_auth_token", "stale-jwt");

    let resolveRestore!: (value: { user: typeof SAMPLE_USER; profile: typeof SAMPLE_PROFILE }) => void;
    vi.spyOn(apiClient, "getProfile").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRestore = resolve;
        }),
    );
    vi.spyOn(apiClient, "login").mockResolvedValueOnce({
      token: "fresh-login-jwt",
      expiresIn: "1h",
      user: { ...SAMPLE_USER, name: "Fresh User" },
      profile: SAMPLE_PROFILE,
    });

    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Login" }));
    await waitFor(() => {
      expect(screen.getByTestId("token")).toHaveTextContent("fresh-login-jwt");
    });

    await act(async () => {
      resolveRestore({ user: { ...SAMPLE_USER, name: "Stale User" }, profile: SAMPLE_PROFILE });
    });

    expect(screen.getByTestId("user-name")).toHaveTextContent("Fresh User");
    expect(screen.getByTestId("token")).toHaveTextContent("fresh-login-jwt");
  });
});
