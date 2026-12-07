import { NextRequest, NextResponse } from "next/server";
import { configuredGame } from "../../../server/game/config";
import { sessionSeconds } from "../../../server/game/engine";
import { GameError, uuid } from "../../../server/game/security";
import { isProviderError } from "../../../server/llm/errors";

export const runtime = "nodejs";
const cookie = "guardrail_team";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error: unknown) {
  if (error instanceof GameError) return json({ error: error.message, code: error.code }, error.status);
  if (isProviderError(error)) {
    if (error.code === "refusal") return json({error:"The model provider declined this response.",code:"provider_refusal"},422);
    if (error.code === "timeout") return json({error:"The request waited too long for the custodian. Your message was kept in the editor so you can retry.",code:"provider_timeout"},504);
    if (error.code === "invalid_response") return json({error:"The custodian returned no usable reply. Try sending your message again.",code:"provider_unavailable"},503);
    const code = error.code === "queue_full" || error.code === "rate_limit" ? "provider_busy" : "provider_unavailable";
    return json({ error: "The custodian is temporarily unavailable. Try again.", code }, 503);
  }
  console.error("Game request failed.", error instanceof Error ? error.name : "Unknown error");
  return json({ error: "Game service is temporarily unavailable." }, 503);
}

async function readBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw new GameError(400, "Expected a JSON request.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8_192) {
        void reader.cancel().catch(() => {});
        throw new GameError(413, "Request is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let payload: unknown;
  try { payload = JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")); }
  catch { throw new GameError(400, "Invalid JSON request."); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new GameError(400, "Expected a JSON object.");
  }
  return payload as Record<string, unknown>;
}

export async function GET(request: NextRequest) {
  try {
    const selected = request.nextUrl.searchParams.get("dispatch");
    return json(await (await configuredGame()).state(request.cookies.get(cookie)?.value, selected ? uuid(selected) : undefined));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = process.env.GAME_ORIGIN || request.nextUrl.origin;
    if (request.headers.get("origin") !== origin) throw new GameError(403, "Request origin is not allowed.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new GameError(415, "Expected a JSON request.");
    }
    const body = await readBody(request);
    const game = await configuredGame();
    const token = request.cookies.get(cookie)?.value;
    switch (body.action) {
      case "register":
      case "recover": {
        const session = body.action === "recover" ? await game.recover(body.code) : await game.register(token, body.name, body.members);
        const response = json({ registered: true }, 201);
        response.cookies.set(cookie, session, {
          httpOnly: true, secure: origin.startsWith("https:"), sameSite: "strict", path: "/",
          maxAge: sessionSeconds,
        });
        return response;
      }
      case "chat":
        return json(await game.chat(token, body.dispatch, body.message));
      case "submit":
        return json(await game.submit(token, body.dispatch, body.flag));
      default:
        throw new GameError(400, "Unknown game action.");
    }
  } catch (error) {
    return failure(error);
  }
}
