import { resolveGameModel } from "./models";
import { integer } from "../llm/settings";
import { gamePool } from "./db";
import { createGame } from "./engine";
import { GameError, uuidPattern } from "./security";

export function eventIdFromEnvironment() {
  const value = process.env.GAME_EVENT_ID?.trim();
  if (!value || !uuidPattern.test(value)) throw new GameError(503, "Set GAME_EVENT_ID for this event.");
  return value.toLowerCase();
}

export async function currentEventId() {
  const { rows: [active] } = await gamePool().query<{ event_id:string }>("select event_id from guardrail.active_event where singleton");
  return active?.event_id ?? eventIdFromEnvironment();
}

export async function configuredGame() {
  const key = process.env.FLAG_HMAC_KEY?.trim();
  if (!key || !/^[\da-f]{64}$/i.test(key)) throw new GameError(503, "Set a 32-byte hexadecimal flag signing key.");
  return createGame({
    pool: gamePool(),
    eventId: await currentEventId(),
    flagKey: Buffer.from(key, "hex"),
    showStandings: process.env.GAME_PUBLIC_LEADERBOARD === "1",
    flagAttemptsPerMinute: integer(process.env.GAME_FLAG_RPM, "GAME_FLAG_RPM", 6, 1, 60),
    resolveModel: resolveGameModel,
  });
}
