import React, { useState } from "react";

export function ChatPreview(): React.JSX.Element {
  const [prompt, setPrompt] = useState("");

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
  }

  return (
    <section className="chat-card" aria-label="Ordering Assistant">
      <div className="chat-messages">
        <p>
          <strong>BiteBridge AI Assistant</strong>
        </p>
        <p>
          Dietary-aware, allergen-safe food ordering powered by Model Context Protocol. Agent
          orchestration will be connected in an upcoming phase.
        </p>
      </div>
      <form className="chat-form" onSubmit={handleSubmit}>
        <input
          className="chat-input"
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask BiteBridge AI for a meal (coming soon)..."
          aria-label="Meal request"
        />
        <button className="chat-submit" type="submit" disabled>
          Send
        </button>
      </form>
    </section>
  );
}
