import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createGracefulShutdown } from "./shutdown.js";

const env = loadEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

const server = app.listen(env.API_PORT, () => {
  console.log(`[api] BiteBridge Commerce API listening on http://localhost:${env.API_PORT}`);
});

const shutdown = createGracefulShutdown(server, {
  serviceName: "api",
  onCleanup: async () => {
    let disposeErr: unknown;
    try {
      const dispose = app.locals.dispose as (() => Promise<void>) | undefined;
      await dispose?.();
    } catch (error) {
      disposeErr = error;
    }
    await prisma.$disconnect();
    if (disposeErr !== undefined) {
      throw disposeErr;
    }
  },
});

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
