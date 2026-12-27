import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(currentDir, "../../../../.env");

dotenv.config({ path: rootEnvPath });
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().min(1).default("1h"),
  ORDER_CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  MCP_URL: z.string().url().default("http://127.0.0.1:4100/mcp"),
  AGENT_SESSION_TTL_MS: z.coerce.number().int().positive().default(1800000),
  EVAL_API_SECRET: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().min(16, "EVAL_API_SECRET must be at least 16 characters").optional(),
  ),
});

export type ApiEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): ApiEnv {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.flatten().fieldErrors;
    throw new Error(`Invalid API environment configuration: ${JSON.stringify(formatted)}`);
  }
  return parsed.data;
}
