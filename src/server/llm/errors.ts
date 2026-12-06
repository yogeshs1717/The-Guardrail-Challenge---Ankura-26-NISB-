import type { ModelReply } from "./provider";

export type ErrorCode = "invalid_request" | "queue_full" | "rate_limit" | "timeout" |
  "cancelled" | "network" | "http" | "invalid_response" | "budget" | "internal";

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

export function retryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1_000 : undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - now) : undefined;
}
