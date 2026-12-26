import type { City } from "@bitebridge/shared";
import type { AgentConversationState, PlannedIntent } from "./types.js";

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const KNOWN_CITIES: readonly City[] = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
];

const KNOWN_CUISINES = [
  "South Indian",
  "North Indian",
  "Chinese",
  "Street Food",
  "Healthy",
  "Seafood",
  "Biryani",
  "Desserts",
] as const;

export function parseQuantityFromText(text: string): number | undefined {
  const numericMatch = text.match(/\b(\d{1,2})\b/);
  if (numericMatch) {
    const val = Number(numericMatch[1]);
    if (val >= 1 && val <= 20) return val;
  }

  const lower = text.toLowerCase();
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) {
      return value;
    }
  }
  return undefined;
}

export function isExplicitConfirmation(
  text: string,
  stage: AgentConversationState["confirmationStage"],
): boolean {
  if (stage === "none") {
    return false;
  }

  const normalized = text.trim().toLowerCase();
  const explicitPatterns = [
    /^yes\b/,
    /\bconfirm\b/,
    /\bplace (the |my )?order\b/,
    /\bproceed\b/,
    /\bgo ahead\b/,
    /\bi confirm\b/,
  ];

  return explicitPatterns.some((pattern) => pattern.test(normalized));
}

export function planDeterministicIntent(
  userMessage: string,
  state: AgentConversationState,
): PlannedIntent {
  const text = userMessage.trim();
  const lower = text.toLowerCase();

  // 1. Explicit confirmation when a preview is active
  if (isExplicitConfirmation(text, state.confirmationStage)) {
    return { type: "confirm_order" };
  }

  // 2. Track / Cancel order
  const uuidMatch = text.match(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  );
  if (/\bcancel\b/.test(lower)) {
    return { type: "cancel_order", orderId: uuidMatch?.[0] ?? state.lastOrderId };
  }
  if (/\b(track|status)\b/.test(lower)) {
    return { type: "track_order", orderId: uuidMatch?.[0] ?? state.lastOrderId };
  }

  // 3. View cart / Preview order
  if (/^(view|show|check)\s+(my\s+)?cart\b/.test(lower)) {
    return { type: "view_cart" };
  }
  if (/\bpreview\b/.test(lower)) {
    return { type: "preview_order" };
  }

  // 4. Context-dependent follow-up: "make it two" / "make it 3"
  if (/^(make it|change to|update to)\s+/.test(lower)) {
    const qty = parseQuantityFromText(lower);
    if (!qty || !state.lastDishId) {
      return {
        type: "clarify",
        question:
          "Which dish would you like to change the quantity for, and how many would you like?",
      };
    }
    return { type: "adjust_quantity", quantity: qty };
  }

  // 5. Ambiguous / underspecified requests
  const ambiguousPhrases = new Set([
    "something nice",
    "anything",
    "surprise me",
    "food",
    "hungry",
    "help",
    "okay",
    "ok",
    "sure",
  ]);
  if (ambiguousPhrases.has(lower) || text.split(/\s+/).length <= 2 && !parseQuantityFromText(lower)) {
    if (!KNOWN_CUISINES.some((c) => lower.includes(c.toLowerCase())) && !/\b(biryani|dosa|idli|dessert|curry|rice|paneer|chicken|prawn|jain)\b/.test(lower)) {
      return {
        type: "clarify",
        question:
          "What kind of cuisine or dish are you in the mood for, and do you have a budget or restaurant in mind?",
      };
    }
  }

  // 6. Search & order intent extraction
  const city = KNOWN_CITIES.find((c) => lower.includes(c.toLowerCase()));
  let cuisine = KNOWN_CUISINES.find((c) => lower.includes(c.toLowerCase()));
  if (!cuisine && /\bdessert\b/.test(lower)) cuisine = "Desserts";

  const budgetMatch = lower.match(/\bunder\s+(\d+)\b/);
  const maxPrice = budgetMatch ? Number(budgetMatch[1]) : undefined;

  const quantity =
    parseQuantityFromText(
      lower.replace(/\bunder\s+\d+\b/g, "").replace(/\bin\s+\d+\s*minutes?\b/g, ""),
    ) ?? 1;

  const jainFriendly = /\bjain\b/.test(lower) ? true : undefined;

  let dishQuery: string | undefined;
  const knownDishes = [
    "paneer biryani",
    "chicken biryani",
    "egg fried rice",
    "prawn curry",
    "biryani",
    "dosa",
    "idli",
  ];
  for (const d of knownDishes) {
    if (lower.includes(d)) {
      dishQuery = d;
      break;
    }
  }

  const fromRestMatch = text.match(
    /\bfrom\s+([A-Za-z0-9\s]+?)(?:\s+in\s+(?:Bengaluru|Chennai|Delhi|Hyderabad|Mumbai|Pune)|,|$)/i,
  );
  const restaurantQuery = fromRestMatch?.[1]?.trim();

  return {
    type: "search_and_order",
    dishQuery,
    restaurantQuery,
    cuisine,
    city,
    maxPrice,
    jainFriendly,
    quantity,
    wantsImmediateOrder: /\b(order|get me|want|please)\b/.test(lower),
  };
}
