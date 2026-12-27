import React from "react";
import { useAuth } from "../context/AuthContext.js";

export type ActiveTab = "browse" | "orders" | "workspace" | "profile";

interface HeaderProps {
  activeTab: ActiveTab;
  cartItemCount: number;
  onSelectTab: (tab: ActiveTab) => void;
}

export function Header({
  activeTab,
  cartItemCount,
  onSelectTab,
}: HeaderProps): React.JSX.Element {
  const { isAuthenticated, user, profile, logout } = useAuth();

  return (
    <header className="site-header">
      <div className="header-inner">
        <div className="brand">
          <span className="brand-badge" aria-hidden="true">
            BB
          </span>
          <span>BiteBridge AI</span>
        </div>

        {isAuthenticated && user && profile ? (
          <nav className="header-nav" aria-label="User navigation">
            <div className="user-summary">
              <span className="user-name">{user.name}</span>
              <span className="meta-pill">{profile.city}</span>
              <span className="status-pill">{profile.diet}</span>
            </div>

            <div className="nav-actions">
              <button
                type="button"
                className={`btn-nav ${activeTab === "browse" ? "active" : ""}`}
                onClick={() => onSelectTab("browse")}
              >
                Browse &amp; Cart{cartItemCount > 0 ? ` (${cartItemCount})` : ""}
              </button>
              <button
                type="button"
                className={`btn-nav ${activeTab === "orders" ? "active" : ""}`}
                onClick={() => onSelectTab("orders")}
              >
                My Orders
              </button>
              <button
                type="button"
                className={`btn-nav ${activeTab === "workspace" ? "active" : ""}`}
                onClick={() => onSelectTab("workspace")}
              >
                Genie Workspace
              </button>
              <button
                type="button"
                className={`btn-nav ${activeTab === "profile" ? "active" : ""}`}
                onClick={() => onSelectTab("profile")}
              >
                Profile &amp; Preferences
              </button>
              <button type="button" className="btn-secondary btn-compact" onClick={logout}>
                Sign Out
              </button>
            </div>
          </nav>
        ) : (
          <span className="status-pill">MCP Commerce Platform</span>
        )}
      </div>
    </header>
  );
}
