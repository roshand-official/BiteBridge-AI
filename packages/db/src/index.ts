import { PrismaClient } from "@prisma/client";

export interface DatabaseConfig {
  databaseUrl: string;
}

export function createPrismaClient(config?: Partial<DatabaseConfig>): PrismaClient {
  if (config?.databaseUrl) {
    return new PrismaClient({
      datasources: {
        db: {
          url: config.databaseUrl,
        },
      },
    });
  }

  return new PrismaClient();
}

export { PrismaClient } from "@prisma/client";
export type * from "@prisma/client";
