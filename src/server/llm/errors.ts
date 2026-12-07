import type { ModelReply } from "./provider";

const errorCodes = ["invalid_request", "queue_full", "rate_limit", "timeout", "cancelled",
  "network", "http", "refusal", "invalid_response", "budget", "internal"] as const;

export type ErrorCode = typeof errorCodes[number];

export class ProviderError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details: Readonly<{
      status?: number;
      retryable?: boolean;
      retryAfterMs?: number;
      usage?: ModelReply["usage"];
    }> = {},
  ) {
    super(`Model request failed (${code}).`);
    this.name = "ProviderError";
  }
}

// A retained provider runtime may have been created by an earlier Next.js module instance.
export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof Error && error.name === "ProviderError"
    && "code" in error && errorCodes.some(code => code === error.code)
    && "details" in error && typeof error.details === "object" && error.details !== null;
}

export function retryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1_000 : undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - now) : undefined;
}
