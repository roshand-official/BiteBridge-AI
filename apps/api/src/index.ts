import { createPrismaClient } from "@bitebridge/db";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";

const env = loadEnv();
const prisma = createPrismaClient({ databaseUrl: env.DATABASE_URL });
const app = createApp(env, prisma);

const server = app.listen(env.API_PORT, () => {
  console.log(`[api] BiteBridge Commerce API listening on http://localhost:${env.API_PORT}`);
});

function shutdown(signal: string): void {
  console.log(`[api] Received ${signal}, shutting down...`);
  server.close(async () => {
    const dispose = app.locals.dispose as (() => Promise<void>) | undefined;
    await dispose?.();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
