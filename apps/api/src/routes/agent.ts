import { Router } from "express";
import { GenieAgent, type GenieAgentOptions } from "@bitebridge/agent";
import type { PrismaClient } from "@bitebridge/db";
import {
  AgentChatRequestSchema,
  type AgentChatRequest,
  type AgentChatResponse,
  type AgentResetResponse,
  type City,
  type UserProfileResponse,
} from "@bitebridge/shared";
import { type ApiEnv, resolveAgentApiBaseUrl, resolveMcpUrl } from "../config/env.js";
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

export interface AgentRouterOptions {
  reaperIntervalMs?: number;
  createAgent?: (options: GenieAgentOptions) => GenieAgent;
}

export type AgentRouter = Router & {
  dispose: () => Promise<void>;
  getSessionCount: () => number;
};

export function createAgentRouter(
  env: ApiEnv,
  prisma: PrismaClient,
  limiters?: Pick<ApiRateLimiters, "agentIp" | "agentUser">,
  options?: AgentRouterOptions,
): AgentRouter {
  const router = Router() as AgentRouter;
  const authenticate = createAuthenticateMiddleware(env);
  const sessions = new Map<string, AgentSessionEntry>();
  const userLocks = new Map<string, Promise<void>>();
  const createAgent = options?.createAgent ?? ((opts: GenieAgentOptions) => new GenieAgent(opts));
  let disposed = false;
  let reaping = false;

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

  async function reapExpiredSessions(): Promise<void> {
    if (disposed || reaping) {
      return;
    }
    reaping = true;
    try {
      const candidateIds = Array.from(sessions.keys());
      for (const uid of candidateIds) {
        if (disposed) {
          break;
        }
        if (userLocks.has(uid)) {
          continue;
        }
        const candidate = sessions.get(uid);
        if (!candidate || Date.now() - candidate.lastAccessAt <= env.AGENT_SESSION_TTL_MS) {
          continue;
        }

        await withUserLock(uid, async () => {
          const current = sessions.get(uid);
          if (!current || current !== candidate) {
            return;
          }
          if (Date.now() - current.lastAccessAt <= env.AGENT_SESSION_TTL_MS) {
            return;
          }
          sessions.delete(uid);
          await current.agent.close().catch(() => {});
        });
      }
    } finally {
      reaping = false;
    }
  }

  const reaperIntervalMs =
    options?.reaperIntervalMs ??
    Math.min(60_000, Math.max(100, Math.floor(env.AGENT_SESSION_TTL_MS / 2)));
  const reaperTimer = setInterval(() => {
    void reapExpiredSessions();
  }, reaperIntervalMs);
  reaperTimer.unref();

  async function getOrCreateSession(
    userId: string,
    token: string,
    profile: Pick<UserProfileResponse, "city" | "diet" | "allergens" | "budget">,
  ): Promise<GenieAgent> {
    const now = Date.now();
    const signature = buildProfileSignature(profile);
    const existing = sessions.get(userId);
    if (existing) {
      const isExpired = now - existing.lastAccessAt > env.AGENT_SESSION_TTL_MS;
      if (!isExpired && existing.token === token && existing.profileSignature === signature) {
        existing.lastAccessAt = now;
        return existing.agent;
      }
      sessions.delete(userId);
      await existing.agent.close().catch(() => {});
    }

    const agent = createAgent({
      mcpUrl: resolveMcpUrl(env),
      apiBaseUrl: resolveAgentApiBaseUrl(env),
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
          if (disposed) {
            throw new AppError(503, "SERVICE_UNAVAILABLE", "Agent service is shutting down");
          }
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

          const activeEntry = sessions.get(userId);
          if (activeEntry && activeEntry.agent === agent) {
            activeEntry.lastAccessAt = Date.now();
          }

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

  router.getSessionCount = (): number => sessions.size;

  router.dispose = async (): Promise<void> => {
    disposed = true;
    clearInterval(reaperTimer);

    const trackedUserIds = new Set<string>([
      ...sessions.keys(),
      ...userLocks.keys(),
    ]);
    await Promise.all(
      Array.from(trackedUserIds).map((uid) =>
        withUserLock(uid, async () => {
          const entry = sessions.get(uid);
          if (entry) {
            sessions.delete(uid);
            await entry.agent.close().catch(() => {});
          }
        }),
      ),
    );
  };

  return router;
}
