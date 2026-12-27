import React, { useEffect, useRef, useState } from "react";
import {
  AgentChatRequestSchema,
  type AgentChatResponse,
  type CartResponse,
  type DishMenuItem,
  type OrderPreviewResponse,
  type RestaurantSummary,
} from "@bitebridge/shared";
import { ApiClientError, apiClient } from "../api/client.js";
import { useAuth } from "../context/AuthContext.js";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  meta?: AgentChatResponse;
}

interface GenieWorkspaceProps {
  cart?: CartResponse | null;
  selectedRestaurant?: RestaurantSummary | null;
  selectedDish?: DishMenuItem | null;
  onSyncCart: () => Promise<void>;
  onTrackOrder: (orderId: string) => void;
  onOpenProfile: () => void;
}

const CART_SYNC_TOOLS = new Set(["add_to_cart", "place_order", "cancel_order"]);

function createMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function GenieWorkspace({
  cart = null,
  selectedRestaurant = null,
  selectedDish = null,
  onSyncCart,
  onTrackOrder,
  onOpenProfile,
}: GenieWorkspaceProps): React.JSX.Element {
  const { token, user, profile, logout } = useAuth();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState<string>("");
  const [sending, setSending] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sendLockRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMessages([]);
    setInput("");
    setErrorMessage(null);
  }, [user?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  async function sendMessage(rawText: string): Promise<void> {
    if (!token || sendLockRef.current || sending || resetting) {
      return;
    }

    setErrorMessage(null);
    const parsed = AgentChatRequestSchema.safeParse({ message: rawText });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Please enter a meal request.");
      return;
    }

    const messageText = parsed.data.message;
    const userMsg: ChatMessage = {
      id: createMessageId(),
      role: "user",
      text: messageText,
    };

    sendLockRef.current = true;
    setSending(true);
    setInput("");
    setMessages((prev) => [...prev, userMsg]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const res = await apiClient.agentChat(
        token,
        { message: messageText },
        controller.signal,
      );

      if (controller.signal.aborted) return;

      const assistantMsg: ChatMessage = {
        id: createMessageId(),
        role: "assistant",
        text: res.reply,
        meta: res,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (
        res.placedOrderId ||
        res.toolCalls.some((tool) => CART_SYNC_TOOLS.has(tool))
      ) {
        await onSyncCart();
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (error instanceof ApiClientError) {
        if (error.statusCode === 401) {
          logout();
          return;
        }
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Unable to reach BiteBridge Genie right now. Please try again.");
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      sendLockRef.current = false;
      setSending(false);
    }
  }

  async function handleReset(): Promise<void> {
    if (!token || sending || resetting) {
      return;
    }

    setErrorMessage(null);
    setResetting(true);

    try {
      await apiClient.agentReset(token);
      setMessages([]);
      setInput("");
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.statusCode === 401) {
          logout();
          return;
        }
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Could not reset conversation. Please try again.");
      }
    } finally {
      setResetting(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void sendMessage(input);
  }

  function appendAssistantPrompt(text: string): void {
    setErrorMessage(null);
    setMessages((prev) => [
      ...prev,
      {
        id: createMessageId(),
        role: "assistant",
        text,
      },
    ]);
    inputRef.current?.focus();
  }

  function formatOrderPreviewReply(preview: OrderPreviewResponse): string {
    const itemLines = preview.items.map(
      (item) => `${item.quantity}x ${item.dishName} — ₹${item.lineTotal}`,
    );
    const etaLine =
      preview.etaBasis === "haversine_estimate" && preview.estimatedTotalMinutes !== null
        ? `Estimated Delivery: ~${preview.estimatedTotalMinutes} mins`
        : `Estimated Prep Time: ~${preview.estimatedPrepMinutes} mins`;
    return [
      `Order Preview — ${preview.restaurant.name}`,
      ...itemLines,
      `Order Total: ₹${preview.subtotal}`,
      etaLine,
      "Click 'Confirm & Place Order' below or reply 'confirm' to place this order.",
    ].join("\n");
  }

  async function handleQuickSearchRestaurants(): Promise<void> {
    if (!profile) return;
    const budgetPart =
      profile.budget !== null ? ` within ₹${profile.budget}` : "";
    await sendMessage(`Find ${profile.diet} restaurants in ${profile.city}${budgetPart}`);
  }

  async function handleQuickGetMenu(): Promise<void> {
    if (sending || resetting) return;
    const activeRestaurant =
      selectedRestaurant ??
      (cart?.restaurant ? { id: cart.restaurant.id, name: cart.restaurant.name } : null);

    if (activeRestaurant) {
      await sendMessage(`Show me the menu for ${activeRestaurant.name}`);
      return;
    }

    appendAssistantPrompt(
      "Which restaurant's menu would you like to view? Type the restaurant name below or click Search Restaurants first.",
    );
  }

  async function handleQuickAddToCart(): Promise<void> {
    if (sending || resetting) return;
    if (selectedDish) {
      await sendMessage(`Add 1 ${selectedDish.name} to my cart`);
      return;
    }

    appendAssistantPrompt(
      "Which dish and quantity would you like to add to your cart? For example: 'Add 2 Masala Dosa to my cart'.",
    );
  }

  async function handleQuickPreviewOrder(): Promise<void> {
    if (!token || sendLockRef.current || sending || resetting) {
      return;
    }

    if (cart && cart.items.length === 0) {
      appendAssistantPrompt(
        "Your cart is empty. Please add an item to your cart before previewing an order.",
      );
      return;
    }

    setErrorMessage(null);
    sendLockRef.current = true;
    setSending(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const preview = await apiClient.previewOrder(token, controller.signal);
      if (controller.signal.aborted) return;

      const assistantMsg: ChatMessage = {
        id: createMessageId(),
        role: "assistant",
        text: formatOrderPreviewReply(preview),
        meta: {
          reply: formatOrderPreviewReply(preview),
          askedClarification: false,
          requiresConfirmation: true,
          requiresSecondConfirmation: preview.requiresSecondConfirmation,
          toolCalls: ["preview_order"],
          engine: "deterministic_local_planner",
        },
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (error instanceof ApiClientError) {
        if (error.statusCode === 401) {
          logout();
          return;
        }
        if (
          error.code === "CART_EMPTY" ||
          error.message.toLowerCase().includes("empty")
        ) {
          appendAssistantPrompt(
            "Your cart is empty. Please add an item to your cart before previewing an order.",
          );
          return;
        }
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Unable to preview your order right now. Please try again.");
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      sendLockRef.current = false;
      setSending(false);
    }
  }

  if (!user || !profile) {
    return <></>;
  }

  const latestMessage = messages[messages.length - 1];
  const quickPrompts = [
    `Get me a popular meal in ${profile.city}`,
    "View my cart",
    "Something nice",
  ];

  return (
    <div className="workspace-stack">
      <section className="card hero-card">
        <div className="genie-header-row">
          <div>
            <span className="eyebrow">BiteBridge Genie</span>
            <h1>Conversational AI Food Ordering</h1>
            <p className="muted-text">
              Active guardrails: <strong>{profile.city}</strong> &middot;{" "}
              <strong>{profile.diet}</strong>
              {profile.allergens.length > 0
                ? ` · Excluding ${profile.allergens.join(", ")}`
                : " · No allergen exclusions"}
              {profile.budget !== null ? ` · Budget ≤ ₹${profile.budget}` : ""}
            </p>
          </div>
          <div className="genie-header-actions">
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={onOpenProfile}
            >
              Preferences
            </button>
            <button
              type="button"
              className="btn-secondary btn-compact"
              disabled={sending || resetting}
              onClick={() => void handleReset()}
            >
              {resetting ? "Resetting..." : "Reset Chat"}
            </button>
          </div>
        </div>
      </section>

      <section className="card genie-chat-card" aria-label="Genie Chat Assistant">
        {errorMessage && (
          <div className="alert alert-error alert-dismissible" role="alert">
            <span>{errorMessage}</span>
            <button
              type="button"
              className="alert-close"
              onClick={() => setErrorMessage(null)}
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}

        <div className="genie-messages" aria-live="polite">
          {messages.length === 0 ? (
            <div className="genie-empty">
              <p className="muted-text">
                Ask BiteBridge Genie to find restaurants, check menus, update your cart, preview
                an order, or track and cancel orders.
              </p>
              <div className="quick-prompts">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="btn-secondary btn-compact"
                    disabled={sending || resetting}
                    onClick={() => void sendMessage(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isLatestAssistant =
                msg.role === "assistant" && latestMessage?.id === msg.id;
              const meta = msg.meta;

              return (
                <div
                  key={msg.id}
                  className={`chat-bubble ${msg.role === "user" ? "chat-bubble-user" : "chat-bubble-assistant"}`}
                >
                  <div className="chat-bubble-role">
                    {msg.role === "user" ? user.name : "BiteBridge Genie"}
                    {meta && (
                      <span className="engine-tag">
                        {meta.engine === "gemini" ? "Gemini" : "Deterministic Planner"}
                      </span>
                    )}
                  </div>

                  <pre className="chat-bubble-text">{msg.text}</pre>

                  {meta && meta.toolCalls.length > 0 && (
                    <div className="tool-calls-row">
                      {meta.toolCalls.map((tool, idx) => (
                        <span key={`${tool}-${idx}`} className="meta-pill">
                          {tool}
                        </span>
                      ))}
                    </div>
                  )}

                  {isLatestAssistant && meta?.requiresConfirmation && !meta.placedOrderId && (
                    <div className="chat-confirm-bar">
                      <button
                        type="button"
                        className="btn-primary btn-compact"
                        disabled={sending || resetting}
                        onClick={() => void sendMessage("confirm")}
                      >
                        {meta.requiresSecondConfirmation
                          ? "Confirm High-Value Order (> ₹2,000)"
                          : "Confirm & Place Order"}
                      </button>
                    </div>
                  )}

                  {meta?.placedOrderId && (
                    <div className="chat-confirm-bar">
                      <button
                        type="button"
                        className="btn-primary btn-compact"
                        onClick={() => onTrackOrder(meta.placedOrderId!)}
                      >
                        Track / Manage Order
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="chat-bubble chat-bubble-assistant chat-typing" aria-busy="true">
              <div className="spinner" aria-hidden="true" />
              <span className="muted-text">Genie is thinking and checking MCP tools...</span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        <div className="quick-actions-bar" role="region" aria-label="Quick Actions">
          <span className="quick-actions-label">Quick Actions</span>
          <div className="quick-actions-buttons">
            <button
              type="button"
              className="btn-secondary btn-compact quick-action-btn"
              disabled={sending || resetting}
              onClick={() => void handleQuickSearchRestaurants()}
            >
              Search Restaurants
            </button>
            <button
              type="button"
              className="btn-secondary btn-compact quick-action-btn"
              disabled={sending || resetting}
              onClick={() => void handleQuickGetMenu()}
            >
              Get Menu
            </button>
            <button
              type="button"
              className="btn-secondary btn-compact quick-action-btn"
              disabled={sending || resetting}
              onClick={() => void handleQuickAddToCart()}
            >
              Add to Cart
            </button>
            <button
              type="button"
              className="btn-secondary btn-compact quick-action-btn"
              disabled={sending || resetting}
              onClick={() => void handleQuickPreviewOrder()}
            >
              Preview Order
            </button>
          </div>
        </div>

        <form className="chat-form" onSubmit={handleFormSubmit} noValidate>
          <input
            ref={inputRef}
            className="chat-input"
            type="text"
            maxLength={1000}
            value={input}
            disabled={sending || resetting}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Genie for a meal, e.g. 'get me a dosa in Bengaluru'..."
            aria-label="Message BiteBridge Genie"
          />
          <button
            className="btn-primary"
            type="submit"
            disabled={sending || resetting || input.trim().length === 0}
          >
            {sending ? "Sending..." : "Send"}
          </button>
        </form>
      </section>
    </div>
  );
}
