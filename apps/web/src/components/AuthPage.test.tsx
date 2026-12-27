import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "../api/client.js";
import { AuthPage } from "./AuthPage.js";

const loginMock = vi.fn();
const registerMock = vi.fn();

vi.mock("../context/AuthContext.js", () => ({
  useAuth: () => ({
    login: loginMock,
    register: registerMock,
  }),
}));

describe("AuthPage", () => {
  afterEach(() => {
    loginMock.mockReset();
    registerMock.mockReset();
  });

  it("validates login input, toggles password visibility, and submits credentials", async () => {
    const user = userEvent.setup();
    loginMock.mockResolvedValueOnce(undefined);

    render(<AuthPage />);

    // Invalid email triggers client-side Zod validation before calling login
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(loginMock).not.toHaveBeenCalled();

    // Password visibility toggle
    const pwdInput = screen.getByLabelText("Password") as HTMLInputElement;
    expect(pwdInput.type).toBe("password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(pwdInput.type).toBe("text");

    // Valid credentials
    await user.clear(screen.getByLabelText("Email"));
    await user.type(screen.getByLabelText("Email"), "aarav@example.com");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith({
        email: "aarav@example.com",
        password: "secret123",
      });
    });
  });

  it("displays API and unexpected login errors", async () => {
    const user = userEvent.setup();
    loginMock
      .mockRejectedValueOnce(new ApiClientError(401, "INVALID_CREDENTIALS", "Invalid email or password"))
      .mockRejectedValueOnce(new Error("boom"));

    render(<AuthPage />);

    await user.type(screen.getByLabelText("Email"), "aarav@example.com");
    await user.type(screen.getByLabelText("Password"), "wrongpass");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");

    await user.click(screen.getByRole("button", { name: "Sign In" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in failed. Please try again.");
  });

  it("switches to registration, validates budget, submits full profile, and handles errors", async () => {
    const user = userEvent.setup();
    registerMock
      .mockRejectedValueOnce(new ApiClientError(409, "EMAIL_EXISTS", "Email already registered"))
      .mockResolvedValueOnce(undefined);

    render(<AuthPage />);

    await user.click(screen.getByRole("tab", { name: "Create Account" }));

    await user.type(screen.getByLabelText("Full Name"), "Aarav Sharma");
    await user.type(screen.getByLabelText("Email"), "aarav@example.com");
    await user.type(screen.getByLabelText("Password (min 8 characters)"), "StrongPass123!");
    await user.selectOptions(screen.getByLabelText("City"), "Mumbai");
    await user.selectOptions(screen.getByLabelText("Dietary Preference"), "jain");
    await user.click(screen.getByRole("checkbox", { name: "Dairy" }));
    await user.type(screen.getByLabelText("Max Budget (₹, optional)"), "-50");

    await user.click(screen.getByRole("button", { name: "Create Account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Budget must be a positive whole number (e.g. 500).",
    );
    expect(registerMock).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Max Budget (₹, optional)"));
    await user.type(screen.getByLabelText("Max Budget (₹, optional)"), "650");
    await user.type(screen.getByLabelText("Delivery Address (optional)"), "12 Marine Drive");

    // First submit fails with API error
    await user.click(screen.getByRole("button", { name: "Create Account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email already registered");

    // Second submit succeeds
    await user.click(screen.getByRole("button", { name: "Create Account" }));
    await waitFor(() => {
      expect(registerMock).toHaveBeenLastCalledWith({
        name: "Aarav Sharma",
        email: "aarav@example.com",
        password: "StrongPass123!",
        city: "Mumbai",
        diet: "jain",
        allergens: ["dairy"],
        budget: 650,
        address: "12 Marine Drive",
      });
    });
  });
});
