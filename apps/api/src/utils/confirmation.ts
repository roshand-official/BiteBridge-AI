import { createHash, randomBytes } from "node:crypto";
import type { CartSnapshotItem } from "@bitebridge/core";

/**
 * Generates an unpredictable, cryptographically random confirmation token
 * (returned once to the client) and its SHA-256 hex digest (stored in DB).
 */
export function generateConfirmationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `bb_conf_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashConfirmationToken(rawToken);
  return { rawToken, tokenHash };
}

export function generateHighValueConfirmationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `bb_hvconf_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashConfirmationToken(rawToken);
  return { rawToken, tokenHash };
}

/**
 * Computes the SHA-256 hex digest of a raw confirmation token.
 */
export function hashConfirmationToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/**
 * Computes a deterministic SHA-256 snapshot hash binding the restaurant,
 * cart items, quantities, live unit prices, and total amount.
 */
export function computeCartSnapshotHash(
  restaurantId: string,
  items: readonly CartSnapshotItem[],
  subtotal: number,
): string {
  const canonicalItems = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => ({
      dishId: item.dishId,
      dishName: item.dishName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }));

  const payload = JSON.stringify({
    restaurantId,
    subtotal,
    items: canonicalItems,
  });

  return createHash("sha256").update(payload, "utf8").digest("hex");
}
