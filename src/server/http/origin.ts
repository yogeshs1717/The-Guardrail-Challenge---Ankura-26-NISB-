import type { NextRequest } from "next/server";
import { GameError } from "../game/security";

function httpOrigin(value: string) {
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return url.origin;
  } catch {
    return undefined;
  }
}

export function requireRequestOrigin(request: NextRequest, configured = process.env.GAME_ORIGIN) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const host = request.headers.get("host");
  // Next.js can canonicalize its request URL to localhost even when the browser used 127.0.0.1.
  const authority = host && /^(?:\[[\da-f:.]+\]|[\w.-]+)(?::\d{1,5})?$/i.test(host)
    ? httpOrigin(`${request.nextUrl.protocol}//${host}`)
    : host === null ? request.nextUrl.origin : undefined;
  const expected = configured?.trim() ? httpOrigin(configured.trim()) : authority;
  if (!origin || !expected || origin !== expected || site === "cross-site" || site === "same-site") {
    throw new GameError(403, "Request origin is not allowed.");
  }
  return origin;
}
