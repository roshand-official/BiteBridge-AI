import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(currentDir, "../../../../.env");

dotenv.config({ path: rootEnvPath });
dotenv.config();

export const DEFAULT_DEV_CORS_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173";

export interface ParsedCorsPolicy {
  allowWildcard: boolean;
  origins: Set<string>;
}

function validateAndNormalizeOrigin(rawEntry: string): string {
  const trimmed = rawEntry.trim();
  if (!trimmed) {
    throw new Error("CORS_ORIGIN contains an empty origin entry");
  }
  if (trimmed === "*") {
    return "*";
  }

  const schemeMatch = /^(https?):\/\//i.exec(trimmed);
  if (!schemeMatch) {
    throw new Error(`Invalid CORS origin '${trimmed}': must be a valid http or https origin`);
  }
  const restAfterScheme = trimmed.slice(schemeMatch[0].length);
  if (!restAfterScheme || /[/?#\\]/.test(restAfterScheme)) {
    throw new Error(
      `Invalid CORS origin '${trimmed}': paths, query strings, and hashes are not allowed`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid CORS origin '${trimmed}': must be a valid http or https origin`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid CORS origin '${trimmed}': only http and https protocols are allowed`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(`Invalid CORS origin '${trimmed}': credentials are not allowed`);
  }
  if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`Invalid CORS origin '${trimmed}': paths, query strings, and hashes are not allowed`);
  }

  return parsed.origin;
}

export function normalizeRequestOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === "*") {
    return null;
  }
  try {
    return validateAndNormalizeOrigin(trimmed);
  } catch {
    return null;
  }
}

export function parseAllowedCorsOrigins(
  rawCorsOrigin: string | undefined,
  nodeEnv: "development" | "test" | "production",
): ParsedCorsPolicy {
  const trimmed = rawCorsOrigin?.trim() ?? "";
  if (!trimmed) {
    if (nodeEnv === "production") {
      throw new Error("CORS_ORIGIN must be explicitly configured in production");
    }
    return parseAllowedCorsOrigins(DEFAULT_DEV_CORS_ORIGINS, nodeEnv);
  }

  const entries = trimmed.split(",").map((part) => part.trim());
  if (entries.some((part) => part.length === 0)) {
    throw new Error("CORS_ORIGIN contains an empty entry");
  }

  const normalized = entries.map(validateAndNormalizeOrigin);
  const hasWildcard = normalized.includes("*");

  if (hasWildcard) {
    if (nodeEnv === "production") {
      throw new Error("Wildcard CORS_ORIGIN '*' is not allowed in production");
    }
    if (normalized.length > 1) {
      throw new Error("CORS_ORIGIN cannot mix '*' with explicit origins");
    }
    return { allowWildcard: true, origins: new Set() };
  }

  return {
    allowWildcard: false,
    origins: new Set(normalized),
  };
}

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    MCP_PORT: z.coerce.number().int().positive().default(4100),
    API_BASE_URL: z.string().url().default("http://localhost:4000"),
    CORS_ORIGIN: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    try {
      parseAllowedCorsOrigins(data.CORS_ORIGIN, data.NODE_ENV);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["CORS_ORIGIN"],
        message: error instanceof Error ? error.message : "Invalid CORS_ORIGIN",
      });
    }
  })
  .transform((data) => ({
    NODE_ENV: data.NODE_ENV,
    MCP_PORT: data.MCP_PORT,
    API_BASE_URL: data.API_BASE_URL,
    CORS_ORIGIN:
      data.CORS_ORIGIN && data.CORS_ORIGIN.trim().length > 0
        ? data.CORS_ORIGIN.trim()
        : DEFAULT_DEV_CORS_ORIGINS,
  }));

export type McpEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): McpEnv {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.flatten().fieldErrors;
    throw new Error(`Invalid MCP server environment configuration: ${JSON.stringify(formatted)}`);
  }
  return parsed.data;
}
