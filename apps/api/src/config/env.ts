import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(currentDir, "../../../../.env");

dotenv.config({ path: rootEnvPath });
dotenv.config();

const TrustProxySchema = z.preprocess(
  (val) => {
    if (typeof val === "string") {
      const trimmed = val.trim();
      return trimmed === "" ? undefined : trimmed;
    }
    return val;
  },
  z
    .union([
      z.literal(false),
      z.literal("false").transform(() => false as const),
      z.enum(["loopback", "linklocal", "uniquelocal"]),
      z.coerce
        .number()
        .int()
        .min(0, "TRUST_PROXY hop count must be >= 0")
        .max(10, "TRUST_PROXY hop count must be <= 10"),
    ])
    .default(false),
);

const OptionalBooleanSchema = z.preprocess((val) => {
  if (val === undefined || val === "") return undefined;
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const normalized = val.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return val;
}, z.boolean().optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  TRUST_PROXY: TrustProxySchema,
  RATE_LIMIT_ENABLED: OptionalBooleanSchema,
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  TEST_DATABASE_URL: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().min(1).optional(),
  ),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().min(1).default("1h"),
  ORDER_CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  API_BASE_URL: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().url().optional(),
  ),
  MCP_URL: z
    .string()
    .url()
    .default("http://127.0.0.1:4100/mcp")
    .transform((raw) => {
      const parsed = new URL(raw);
      if (parsed.pathname === "/" || parsed.pathname === "") {
        parsed.pathname = "/mcp";
      }
      return parsed.toString().replace(/\/+$/, "");
    }),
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

/**
 * Resolves the API base URL used by GenieAgent for internal cart PATCH calls
 * without relying on localhost in Vercel serverless deployments.
 */
export function resolveAgentApiBaseUrl(
  env: Pick<ApiEnv, "API_BASE_URL" | "API_PORT">,
  processEnv: NodeJS.ProcessEnv = process.env,
): string {
  if (env.API_BASE_URL) {
    return env.API_BASE_URL.replace(/\/+$/, "");
  }
  const vercelProdHost = processEnv.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProdHost) {
    return `https://${vercelProdHost.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  }
  const vercelHost = processEnv.VERCEL_URL?.trim();
  if (vercelHost) {
    return `https://${vercelHost.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  }
  return `http://127.0.0.1:${env.API_PORT}`;
}
