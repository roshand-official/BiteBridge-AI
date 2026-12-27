import { Router } from "express";
import { GenieAgent } from "@bitebridge/agent";
import type { PrismaClient } from "@bitebridge/db";
import {
  AgentChatRequestSchema,
  type AgentChatRequest,
  type AgentChatResponse,
  type AgentResetResponse,
  type City,
  type UserProfileResponse,
} from "@bitebridge/shared";
import type { ApiEnv } from "../config/env.js";
import { createAuthenticateMiddleware } from "../middleware/authenticate.js";
import { AppError } from "../middleware/error-handler.js";
import type { ApiRateLimiters } from "../middleware/rate-limit.js";
import { validateRequest } from "../middleware/validate-request.js";
import { toUserProfileResponse } from "../utils/serializers.js";

interface AgentSessionEntry {
  agent: GenieAgent;
  token: string;
  profileSignature: string;
  lastAccessAt: number;
}

function buildProfileSignature(
  profile: Pick<UserProfileResponse, "city" | "diet" | "allergens" | "budget">,
): string {
  return JSON.stringify({
    city: profile.city,
    diet: profile.diet,
    allergens: [...profile.allergens].sort(),
    budget: profile.budget,
  });
}

export function createAgentRouter(
  env: ApiEnv,
  prisma: PrismaClient,
  limiters?: Pick<ApiRateLimiters, "agentIp" | "agentUser">,
): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);
  const sessions = new Map<string, AgentSessionEntry>();
  const userLocks = new Map<string, Promise<void>>();

  async function withUserLock<T>(userId: string, task: () => Promise<T>): Promise<T> {
    const previous = userLocks.get(userId) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = previous.catch(() => {}).then(() => current);
    userLocks.set(userId, tail);

    await previous.catch(() => {});
    try {
      return await task();
    } finally {
      releaseCurrent();
      if (userLocks.get(userId) === tail) {
        userLocks.delete(userId);
      }
    }
  }

  async function pruneExpiredSessions(now: number, activeUserId: string): Promise<void> {
    for (const [uid, entry] of sessions.entries()) {
      if (uid === activeUserId || userLocks.has(uid)) {
        continue;
      }
      if (now - entry.lastAccessAt > env.AGENT_SESSION_TTL_MS) {
        sessions.delete(uid);
        await entry.agent.close().catch(() => {});
      }
    }
  }

  async function getOrCreateSession(
    userId: string,
    token: string,
    profile: Pick<UserProfileResponse, "city" | "diet" | "allergens" | "budget">,
  ): Promise<GenieAgent> {
    const now = Date.now();
    await pruneExpiredSessions(now, userId);

    const signature = buildProfileSignature(profile);
    const existing = sessions.get(userId);
    if (existing) {
      if (existing.token === token && existing.profileSignature === signature) {
        existing.lastAccessAt = now;
        return existing.agent;
      }
      sessions.delete(userId);
      await existing.agent.close().catch(() => {});
    }

    const agent = new GenieAgent({
      mcpUrl: env.MCP_URL,
      apiBaseUrl: `http://127.0.0.1:${env.API_PORT}`,
      token,
      userCity: profile.city as City,
    });

    sessions.set(userId, {
      agent,
      token,
      profileSignature: signature,
      lastAccessAt: now,
    });

    return agent;
  }

  router.post(
    "/agent/chat",
    authenticate,
    ...(limiters ? [limiters.agentUser, limiters.agentIp] : []),
    validateRequest({ body: AgentChatRequestSchema }),
    async (req, res, next) => {
      try {
        const userId = req.auth!.userId;
        const token = req.headers.authorization!.slice("Bearer ".length).trim();
        const { message } = req.body as AgentChatRequest;

        const response = await withUserLock(userId, async (): Promise<AgentChatResponse> => {
          const profileRecord = await prisma.userProfile.findUnique({
            where: { userId },
          });
          if (!profileRecord) {
            throw new AppError(404, "PROFILE_NOT_FOUND", "User profile not found");
          }

          const profile = toUserProfileResponse(profileRecord);
          const agent = await getOrCreateSession(userId, token, profile);

          const turn = await agent.handleTurn(message, {
            city: profile.city,
            diet: profile.diet,
            allergens: profile.allergens,
            budget: profile.budget,
          });

          return {
            reply: turn.reply,
            askedClarification: turn.askedClarification,
            requiresConfirmation: turn.requiresConfirmation,
            requiresSecondConfirmation: turn.requiresSecondConfirmation,
            ...(turn.placedOrderId ? { placedOrderId: turn.placedOrderId } : {}),
            toolCalls: turn.toolCalls,
            engine: turn.engine,
          };
        });

        res.status(200).json(response);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/agent/reset", authenticate, async (req, res, next) => {
    try {
      const userId = req.auth!.userId;

      await withUserLock(userId, async () => {
        const existing = sessions.get(userId);
        if (existing) {
          sessions.delete(userId);
          await existing.agent.close().catch(() => {});
        }
      });

      const response: AgentResetResponse = { reset: true };
      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
