import { z } from "zod";
import type { ProviderUsageMetrics } from "./types.js";

export type GenieProviderErrorCode =
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_API_ERROR"
  | "PROVIDER_MALFORMED_RESPONSE";

export class GenieProviderError extends Error {
  public readonly code: GenieProviderErrorCode;

  constructor(code: GenieProviderErrorCode, message: string) {
    super(message);
    this.name = "GenieProviderError";
    this.code = code;
  }
}

export interface ModelGenerateRequest {
  systemInstruction: string;
  userPrompt: string;
  timeoutMs?: number;
}

export interface ModelGenerateResponse {
  text: string;
  usage: ProviderUsageMetrics | null;
}

export interface GenieModelProvider {
  readonly name: string;
  isAvailable(): boolean;
  generate(request: ModelGenerateRequest): Promise<ModelGenerateResponse>;
}

const GeminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              text: z.string().optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
      totalTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export class GeminiModelProvider implements GenieModelProvider {
  public readonly name = "gemini";
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(options?: { apiKey?: string; model?: string; baseUrl?: string }) {
    this.apiKey = (options?.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
    this.model = options?.model ?? process.env.GEMINI_MODEL ?? "gemini-2.0-flash";
    this.baseUrl =
      options?.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta/models";
  }

  public isAvailable(): boolean {
    return this.apiKey.length > 0;
  }

  public async generate(request: ModelGenerateRequest): Promise<ModelGenerateResponse> {
    if (!this.isAvailable()) {
      throw new GenieProviderError(
        "PROVIDER_UNAVAILABLE",
        "GEMINI_API_KEY is not configured; Gemini provider is unavailable.",
      );
    }

    const timeoutMs = request.timeoutMs ?? 20000;
    const url = `${this.baseUrl}/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: request.systemInstruction }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: request.userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new GenieProviderError(
          "PROVIDER_TIMEOUT",
          `Gemini request timed out after ${timeoutMs}ms`,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new GenieProviderError("PROVIDER_API_ERROR", `Gemini network error: ${message}`);
    }

    if (!response.ok) {
      throw new GenieProviderError(
        "PROVIDER_API_ERROR",
        `Gemini API returned HTTP ${response.status}`,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new GenieProviderError(
        "PROVIDER_MALFORMED_RESPONSE",
        "Gemini API returned invalid JSON",
      );
    }

    const parsed = GeminiResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new GenieProviderError(
        "PROVIDER_MALFORMED_RESPONSE",
        "Gemini API response did not match expected schema",
      );
    }

    const text = parsed.data.candidates[0]?.content.parts
      .map((p) => p.text ?? "")
      .join("")
      .trim();

    if (!text) {
      throw new GenieProviderError(
        "PROVIDER_MALFORMED_RESPONSE",
        "Gemini API returned an empty candidate response",
      );
    }

    const meta = parsed.data.usageMetadata;
    const usage: ProviderUsageMetrics | null = meta
      ? {
          promptTokens: meta.promptTokenCount ?? 0,
          completionTokens: meta.candidatesTokenCount ?? 0,
          totalTokens: meta.totalTokenCount ?? 0,
          estimatedCostUsd: null,
        }
      : null;

    return { text, usage };
  }
}
