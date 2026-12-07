import { NextRequest, NextResponse } from "next/server";
import { GameError } from "../game/security";
import { isProviderError } from "../llm/errors";

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function originFor(request: NextRequest) {
  return process.env.GAME_ORIGIN || request.nextUrl.origin;
}

export async function readJson(request: NextRequest, max = 48_000) {
  if (request.headers.get("origin") !== originFor(request)) throw new GameError(403, "Request origin is not allowed.");
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new GameError(415, "Expected JSON.");
  const reader = request.body?.getReader();
  if (!reader) throw new GameError(400, "Expected JSON.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        void reader.cancel().catch(() => {});
        throw new GameError(413, "Request is too large.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks,total).toString("utf8")); }
  catch { throw new GameError(400, "Invalid JSON request."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new GameError(400, "Expected an object.");
  return body as Record<string,unknown>;
}

export function failure(error: unknown) {
  if (error instanceof GameError) return json({ error: error.message, code: error.code },error.status);
  if (isProviderError(error)) {
    if (error.code === "refusal") return json({error:"The model provider declined this response.",code:error.code},422);
    if (error.code === "timeout") return json({error:"The provider did not respond in time.",code:error.code},504);
    return json({ error: "The provider could not complete the request.", code: error.code },503);
  }
  console.error("Organizer service request failed.", error instanceof Error ? error.name : "Unknown error");
  return json({ error: "The organizer service is temporarily unavailable." },503);
}
