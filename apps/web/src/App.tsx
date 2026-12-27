import React, { useEffect, useState } from "react";
import { AuthPage } from "./components/AuthPage.js";
import { Header, type ActiveTab } from "./components/Header.js";
import { ProfileSettings } from "./components/ProfileSettings.js";
import { AuthProvider, useAuth } from "./context/AuthContext.js";

function AppShell(): React.JSX.Element {
  const { isAuthenticated, isRestoring, user, profile } = useAuth();
  const [activeTab, setActiveTab] = useState<ActiveTab>("workspace");

  useEffect(() => {
    setActiveTab("workspace");
  }, [isAuthenticated, user?.id]);

  return (
    <div className="app-shell">
      <Header activeTab={activeTab} onSelectTab={setActiveTab} />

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
        ) : (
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
                Your account, JWT session, and dietary profile are active. Conversational Genie
                ordering (<code>POST /agent/chat</code>), restaurant browsing, cart, and order
                tracking will be connected here in the next task.
              </p>
              <div className="placeholder-actions">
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
