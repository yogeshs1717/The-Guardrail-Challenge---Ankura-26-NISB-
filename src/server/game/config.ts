import { resolveProvider } from "../llm/config";
import { integer } from "../llm/settings";
import { gamePool } from "./db";
import { createGame } from "./engine";
import { GameError, uuidPattern } from "./security";

export function eventIdFromEnvironment() {
  const value = process.env.GAME_EVENT_ID?.trim();
  if (!value || !uuidPattern.test(value)) throw new GameError(503, "Set GAME_EVENT_ID for this event.");
  return value.toLowerCase();
}

export function configuredGame() {
  const key = process.env.FLAG_HMAC_KEY?.trim();
  if (!key || !/^[\da-f]{64}$/i.test(key)) throw new GameError(503, "Set a 32-byte hexadecimal flag signing key.");
  return createGame({
    pool: gamePool(),
    eventId: eventIdFromEnvironment(),
    flagKey: Buffer.from(key, "hex"),
    flagAttemptsPerMinute: integer(process.env.GAME_FLAG_RPM, "GAME_FLAG_RPM", 6, 1, 60),
    resolveModel: (provider, model) => {
      const defaultProvider = process.env.LLM_PROVIDER?.trim() || "mock";
      return resolveProvider({
        ...process.env,
        // Global endpoint and credentials belong to the configured default provider only.
        LLM_BASE_URL: provider === defaultProvider ? process.env.LLM_BASE_URL : undefined,
        LLM_API_KEY: provider === defaultProvider ? process.env.LLM_API_KEY : undefined,
        LLM_PROVIDER: provider,
        LLM_MODEL: model,
      });
    },
  });
}
