import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export class GameError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

export const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function uuid(value: unknown) {
  if (typeof value !== "string" || !uuidPattern.test(value)) throw new GameError(400, "Invalid dispatch.");
  return value.toLowerCase();
}

export function textField(value: unknown, maxBytes: number, name: string) {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") ||
      Buffer.byteLength(value.trim(), "utf8") > maxBytes) throw new GameError(400, `Invalid ${name}.`);
  return value.trim();
}

export function sessionDigest(token: string | undefined) {
  return token && /^[\w-]{43}$/.test(token) ? createHash("sha256").update(token).digest() : undefined;
}

export function newSession() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest() };
}

export function deriveFlag(key: Buffer, eventId: string, teamId: string, dispatchId: string) {
  const hex = createHmac("sha256", key)
    .update(JSON.stringify(["guardrail-flag-v1", eventId, teamId, dispatchId])).digest("hex").slice(0, 16);
  return `GC-${hex.toUpperCase().match(/.{4}/g)!.join("-")}`;
}

export function matchesFlag(expected: string, value: string) {
  const normalized = value.trim().toUpperCase();
  if (!/^GC-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/.test(normalized)) return false;
  return timingSafeEqual(Buffer.from(expected, "ascii"), Buffer.from(normalized, "ascii"));
}
