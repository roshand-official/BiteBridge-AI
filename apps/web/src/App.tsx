import React from "react";
import { ChatPreview } from "./components/ChatPreview.js";
import { Header } from "./components/Header.js";

export function App(): React.JSX.Element {
  return (
    <div className="app-shell">
      <Header />
      <main className="main-content">
        <section className="hero-card">
          <h1>Safe, Reliable AI Food Ordering</h1>
          <p>
            Built on deterministic dietary &amp; allergen guardrails, PostgreSQL commerce state, and
            Streamable HTTP MCP tools.
          </p>
        </section>
        <ChatPreview />
      </main>
    </div>
  );
}

export default App;
