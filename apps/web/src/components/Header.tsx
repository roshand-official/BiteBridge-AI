import React from "react";

export function Header(): React.JSX.Element {
  return (
    <header className="site-header">
      <div className="header-inner">
        <div className="brand">
          <span className="brand-badge" aria-hidden="true">
            BB
          </span>
          <span>BiteBridge AI</span>
        </div>
        <span className="status-pill">MCP Commerce Foundation</span>
      </div>
    </header>
  );
}
