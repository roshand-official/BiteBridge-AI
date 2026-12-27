import React, { useEffect, useState } from "react";
import {
  AllergenSchema,
  CitySchema,
  DietSchema,
  UpdateProfileRequestSchema,
  type Allergen,
  type City,
  type Diet,
} from "@bitebridge/shared";
import { ApiClientError } from "../api/client.js";
import { useAuth } from "../context/AuthContext.js";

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

export function ProfileSettings(): React.JSX.Element {
  const { user, profile, updateProfile } = useAuth();

  const [name, setName] = useState(user?.name ?? "");
  const [city, setCity] = useState<City>((profile?.city as City) ?? "Bengaluru");
  const [diet, setDiet] = useState<Diet>(profile?.diet ?? "veg");
  const [allergens, setAllergens] = useState<Allergen[]>(profile?.allergens ?? []);
  const [budget, setBudget] = useState(profile?.budget ? String(profile.budget) : "");
  const [address, setAddress] = useState(profile?.address ?? "");

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (user && profile) {
      setName(user.name);
      setCity(profile.city as City);
      setDiet(profile.diet);
      setAllergens(profile.allergens);
      setBudget(profile.budget !== null ? String(profile.budget) : "");
      setAddress(profile.address ?? "");
    }
  }, [user, profile]);

  if (!user || !profile) {
    return <></>;
  }

  function toggleAllergen(allergen: Allergen): void {
    setSuccessMessage(null);
    setAllergens((prev) =>
      prev.includes(allergen) ? prev.filter((item) => item !== allergen) : [...prev, allergen],
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    let nextBudget: number | null = null;
    if (budget.trim().length > 0) {
      const numeric = Number(budget.trim());
      if (!Number.isInteger(numeric) || numeric <= 0) {
        setErrorMessage("Budget must be a positive whole number or left blank.");
        return;
      }
      nextBudget = numeric;
    }

    const nextAddress = address.trim().length > 0 ? address.trim() : null;

    const parsed = UpdateProfileRequestSchema.safeParse({
      name: name.trim(),
      city,
      diet,
      allergens,
      budget: nextBudget,
      address: nextAddress,
    });

    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Please check your profile inputs.");
      return;
    }

    setSaving(true);
    try {
      await updateProfile(parsed.data);
      setSuccessMessage("Profile preferences saved and synced with BiteBridge guardrails.");
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Unable to update profile right now.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-label="Profile and Dietary Preferences">
      <div className="section-header">
        <div>
          <h2>Profile &amp; Dietary Preferences</h2>
          <p className="muted-text">
            Signed in as <strong>{user.email}</strong>. These settings are enforced server-side on
            every menu, cart, and Genie order.
          </p>
        </div>
      </div>

      {errorMessage && (
        <div className="alert alert-error" role="alert">
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div className="alert alert-success" role="status">
          {successMessage}
        </div>
      )}

      <form className="form-stack" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="profile-name">Full Name</label>
            <input
              id="profile-name"
              type="text"
              required
              value={name}
              onChange={(e) => {
                setSuccessMessage(null);
                setName(e.target.value);
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="profile-city">City</label>
            <select
              id="profile-city"
              value={city}
              onChange={(e) => {
                setSuccessMessage(null);
                setCity(e.target.value as City);
              }}
            >
              {CitySchema.options.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="profile-diet">Dietary Preference</label>
            <select
              id="profile-diet"
              value={diet}
              onChange={(e) => {
                setSuccessMessage(null);
                setDiet(e.target.value as Diet);
              }}
            >
              {DietSchema.options.map((d) => (
                <option key={d} value={d}>
                  {DIET_LABELS[d]}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="profile-budget">Max Budget (₹, leave blank for no limit)</label>
            <input
              id="profile-budget"
              type="number"
              min={1}
              step={1}
              value={budget}
              onChange={(e) => {
                setSuccessMessage(null);
                setBudget(e.target.value);
              }}
              placeholder="No budget limit"
            />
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

        <div className="field">
          <label htmlFor="profile-address">Delivery Address</label>
          <input
            id="profile-address"
            type="text"
            value={address}
            onChange={(e) => {
              setSuccessMessage(null);
              setAddress(e.target.value);
            }}
            placeholder="Street, neighborhood, landmark"
          />
        </div>

        <div className="form-actions">
          <button className="btn-primary" type="submit" disabled={saving}>
            {saving ? "Saving changes..." : "Save Preferences"}
          </button>
        </div>
      </form>
    </section>
  );
}
