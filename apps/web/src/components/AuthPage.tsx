import React, { useState } from "react";
import {
  AllergenSchema,
  CitySchema,
  DietSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
  type Allergen,
  type City,
  type Diet,
} from "@bitebridge/shared";
import { ApiClientError } from "../api/client.js";
import { useAuth } from "../context/AuthContext.js";

type AuthMode = "login" | "register";

const DIET_LABELS: Record<Diet, string> = {
  veg: "Vegetarian",
  jain: "Jain (No Onion/Garlic)",
  eggetarian: "Eggetarian",
  nonveg: "Non-Vegetarian",
};

const ALLERGEN_LABELS: Record<Allergen, string> = {
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  peanut: "Peanut",
  tree_nut: "Tree Nut",
  egg: "Egg",
  shellfish: "Shellfish",
};

export function AuthPage(): React.JSX.Element {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<AuthMode>("login");

  // Login state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register state
  const [name, setName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [city, setCity] = useState<City>("Bengaluru");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [budget, setBudget] = useState("");
  const [address, setAddress] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function switchMode(nextMode: AuthMode): void {
    setMode(nextMode);
    setErrorMessage(null);
  }

  function toggleAllergen(allergen: Allergen): void {
    setAllergens((prev) =>
      prev.includes(allergen) ? prev.filter((item) => item !== allergen) : [...prev, allergen],
    );
  }

  async function handleLoginSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);

    const parsed = LoginRequestSchema.safeParse({
      email: loginEmail,
      password: loginPassword,
    });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Please enter a valid email and password");
      return;
    }

    setSubmitting(true);
    try {
      await login(parsed.data);
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Sign in failed. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegisterSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);

    let parsedBudget: number | undefined;
    if (budget.trim().length > 0) {
      const numeric = Number(budget.trim());
      if (!Number.isInteger(numeric) || numeric <= 0) {
        setErrorMessage("Budget must be a positive whole number (e.g. 500).");
        return;
      }
      parsedBudget = numeric;
    }

    const parsed = RegisterRequestSchema.safeParse({
      name,
      email: regEmail,
      password: regPassword,
      city,
      diet,
      allergens,
      ...(parsedBudget !== undefined ? { budget: parsedBudget } : {}),
      ...(address.trim().length > 0 ? { address: address.trim() } : {}),
    });

    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Please check your registration details.");
      return;
    }

    setSubmitting(true);
    try {
      await register(parsed.data);
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Registration failed. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-layout">
      <section className="auth-intro card">
        <span className="eyebrow">BiteBridge AI Commerce</span>
        <h1>Safe, Dietary-Aware Food Ordering</h1>
        <p className="muted-text">
          Sign in or create your profile so BiteBridge Genie enforces your exact dietary, allergen,
          and budget guardrails on every restaurant search, cart item, and order.
        </p>
        <ul className="feature-list">
          <li>Server-enforced veg, Jain, eggetarian &amp; allergen safety</li>
          <li>Transparent order previews with distance-based delivery ETA</li>
          <li>Explicit confirmation before any order is placed</li>
        </ul>
      </section>

      <section className="auth-card card" aria-label="Account Authentication">
        <div className="tab-row" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`tab-button ${mode === "login" ? "active" : ""}`}
            onClick={() => switchMode("login")}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`tab-button ${mode === "register" ? "active" : ""}`}
            onClick={() => switchMode("register")}
          >
            Create Account
          </button>
        </div>

        {errorMessage && (
          <div className="alert alert-error" role="alert">
            {errorMessage}
          </div>
        )}

        {mode === "login" ? (
          <form className="form-stack" onSubmit={(e) => void handleLoginSubmit(e)} noValidate>
            <div className="field">
              <label htmlFor="login-email">Email</label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div className="password-row">
                <input
                  id="login-password"
                  type={showLoginPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => setShowLoginPassword((prev) => !prev)}
                  aria-label={showLoginPassword ? "Hide password" : "Show password"}
                >
                  {showLoginPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <button className="btn-primary" type="submit" disabled={submitting}>
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>
        ) : (
          <form className="form-stack" onSubmit={(e) => void handleRegisterSubmit(e)} noValidate>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="reg-name">Full Name</label>
                <input
                  id="reg-name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                />
              </div>

              <div className="field">
                <label htmlFor="reg-email">Email</label>
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="aarav@example.com"
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="reg-password">Password (min 8 characters)</label>
              <div className="password-row">
                <input
                  id="reg-password"
                  type={showRegPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="At least 8 characters"
                />
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => setShowRegPassword((prev) => !prev)}
                  aria-label={showRegPassword ? "Hide password" : "Show password"}
                >
                  {showRegPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="reg-city">City</label>
                <select
                  id="reg-city"
                  value={city}
                  onChange={(e) => setCity(e.target.value as City)}
                >
                  {CitySchema.options.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="reg-diet">Dietary Preference</label>
                <select
                  id="reg-diet"
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as Diet)}
                >
                  {DietSchema.options.map((d) => (
                    <option key={d} value={d}>
                      {DIET_LABELS[d]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <fieldset className="field fieldset-reset">
              <legend>Allergens to Exclude</legend>
              <div className="checkbox-grid">
                {AllergenSchema.options.map((allergen) => {
                  const checked = allergens.includes(allergen);
                  return (
                    <label
                      key={allergen}
                      className={`checkbox-chip ${checked ? "selected" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAllergen(allergen)}
                      />
                      <span>{ALLERGEN_LABELS[allergen]}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="reg-budget">Max Budget (₹, optional)</label>
                <input
                  id="reg-budget"
                  type="number"
                  min={1}
                  step={1}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="e.g. 500"
                />
              </div>

              <div className="field">
                <label htmlFor="reg-address">Delivery Address (optional)</label>
                <input
                  id="reg-address"
                  type="text"
                  autoComplete="street-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="12 MG Road, Indiranagar"
                />
              </div>
            </div>

            <button className="btn-primary" type="submit" disabled={submitting}>
              {submitting ? "Creating account..." : "Create Account"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
