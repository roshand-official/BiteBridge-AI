import type { City, VegType } from "@bitebridge/shared";

export type ConfirmationStage =
  | "none"
  | "awaiting_first_confirmation"
  | "awaiting_second_confirmation";

export interface AgentConversationState {
  lastSearchedCity?: City;
  lastSearchedCuisine?: string;
  lastRestaurantId?: string;
  lastRestaurantName?: string;
  lastDishId?: string;
  lastDishName?: string;
  lastQuantity?: number;
  pendingConfirmationId?: string;
  pendingSubtotal?: number;
  confirmationStage: ConfirmationStage;
  lastOrderId?: string;
}

export interface AgentTurnMessage {
  role: "user" | "assistant";
  text: string;
}

export interface ProviderUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
}

export interface AgentTurnResult {
  reply: string;
  askedClarification: boolean;
  requiresConfirmation: boolean;
  requiresSecondConfirmation: boolean;
  placedOrderId?: string;
  toolCalls: string[];
  engine: "gemini" | "deterministic_local_planner";
  usage: ProviderUsageMetrics | null;
}

export type PlannedIntent =
  | { type: "clarify"; question: string }
  | { type: "confirm_order" }
  | { type: "cancel_order"; orderId?: string }
  | { type: "track_order"; orderId?: string }
  | { type: "view_cart" }
  | { type: "preview_order" }
  | { type: "adjust_quantity"; quantity: number }
  | {
      type: "search_and_order";
      dishQuery?: string;
      restaurantQuery?: string;
      cuisine?: string;
      city?: City;
      maxPrice?: number;
      vegType?: VegType;
      jainFriendly?: boolean;
      quantity: number;
      wantsImmediateOrder: boolean;
    };
