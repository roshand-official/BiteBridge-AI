import "dotenv/config";
import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MCP_PORT: z.coerce.number().int().positive().default(4100),
});

export type McpEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): McpEnv {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.flatten().fieldErrors;
    throw new Error(`Invalid MCP server environment configuration: ${JSON.stringify(formatted)}`);
  }
  return parsed.data;
}
