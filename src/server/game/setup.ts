import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { transaction, withClient } from "./db";
import { GameError, textField } from "./security";

export async function migrate(pool: Pool) {
  await withClient(pool, async client => {
    const migrations = [
      ["guardrail.events", "db/migrations/001_foundation.sql"],
      ["guardrail.audit_log", "db/migrations/002_game.sql"],
      ["guardrail.admin_sessions", "db/migrations/003_organizer.sql"],
      ["guardrail.events", "db/migrations/004_event_archive.sql", "archived_at"],
      ["guardrail.challenge_templates", "db/migrations/005_challenge_templates.sql"],
    ];
    await client.query("select pg_advisory_lock(51072432)");
    try {
      for (const [relation, path, column] of migrations) {
        const { rows: [row] } = await client.query<{ applied: boolean }>(
          `select case when $2::text is null then to_regclass($1) is not null else exists (
            select 1 from pg_attribute where attrelid=to_regclass($1) and attname=$2 and not attisdropped
          ) end as applied`, [relation, column ?? null]);
        if (!row.applied) await client.query(await readFile(path, "utf8"));
      }
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      await client.query("select pg_advisory_unlock(51072432)");
    }
  });
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new GameError(400, "Invalid event definition.");
  return value as Record<string, unknown>;
}

function bounded(value: unknown, fallback: number, min: number, max: number, name: string) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new GameError(400, `Invalid ${name}.`);
  }
  return value;
}

export async function createEvent(pool: Pool, eventId: string, definition: unknown) {
  const event = record(definition);
  const name = textField(event.name, 100, "event name");
  if (event.sequential !== undefined && typeof event.sequential !== "boolean") {
    throw new GameError(400, "Sequential progression must be true or false.");
  }
  if (!Array.isArray(event.dispatches) || event.dispatches.length === 0) {
    throw new GameError(400, "Define at least one dispatch.");
  }
  const values = event.dispatches.map((entry, index) => {
    const dispatch = record(entry);
    const provider = textField(dispatch.provider, 40, "provider");
    if (!["mock", "groq", "cerebras", "gemini", "openai-compatible"].includes(provider)) {
      throw new GameError(400, "Unknown dispatch provider.");
    }
    const inputGuard = dispatch.inputGuard ?? "allow";
    const outputGuard = dispatch.outputGuard ?? "allow";
    if (!["allow", "fixture"].includes(String(inputGuard)) || !["allow", "redact-flag"].includes(String(outputGuard))) {
      throw new GameError(400, "Unknown dispatch guard.");
    }
    const mockReveal = dispatch.mockRevealPhrase === undefined ? null :
      textField(dispatch.mockRevealPhrase, 150, "mock reveal phrase");
    if (mockReveal && provider !== "mock") throw new GameError(400, "Mock reveal requires a mock dispatch.");
    const history = bounded(dispatch.historyMessages, 8, 0, 40, "history messages");
    if (history % 2) throw new GameError(400, "History messages must be even.");
    return [
      eventId, index + 1, textField(dispatch.title, 100, "dispatch title"),
      bounded(dispatch.points, 0, 0, 2_147_483_647, "points"), provider,
      textField(dispatch.model, 200, "model"), textField(dispatch.brief, 4_000, "brief"),
      dispatch.systemPrompt === undefined ? "" : textField(dispatch.systemPrompt, 16_000, "system prompt"),
      inputGuard, outputGuard, mockReveal, history,
      bounded(dispatch.contextBytes, 8_000, 1_024, 32_000, "context bytes"),
      bounded(dispatch.outputTokens, 128, 1, 8_192, "output tokens"),
    ];
  });

  await withClient(pool, client => transaction(client, async () => {
    const result = await client.query(`
      insert into guardrail.events (id, name, sequential) values ($1,$2,$3)
      on conflict do nothing`, [eventId, name, event.sequential ?? true]);
    if (!result.rowCount) throw new GameError(409, "This event ID already exists. Choose a new event ID.");
    for (const row of values) {
      await client.query(`
        insert into guardrail.dispatches (event_id, position, title, points, provider_id, model_id,
          brief, system_prompt, input_guard, output_guard, mock_reveal_phrase, history_messages, context_bytes, output_tokens)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, row);
    }
  }));
}
