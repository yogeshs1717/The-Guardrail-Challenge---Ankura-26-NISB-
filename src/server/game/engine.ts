import type { Pool, PoolClient } from "pg";
import type { ModelProvider } from "../llm/provider";
import { transaction, withClient } from "./db";
import { checkInput, modelContext, protectOutput } from "./guards";
import { databaseNow, eventView, readEvent, requireActive } from "./lifecycle";
import { dispatches, findTeam, messages, requireDispatch } from "./repository";
import { deriveFlag, GameError, matchesFlag, newSession, sessionDigest, textField, uuid } from "./security";

export const sessionSeconds = 24 * 60 * 60;

export interface GameOptions {
  readonly pool: Pool;
  readonly eventId: string;
  readonly flagKey: Buffer;
  readonly flagAttemptsPerMinute: number;
  readonly resolveModel: (provider: string, model: string) => ModelProvider;
  readonly score?: (basePoints: number) => number;
}

export function createGame(options: GameOptions) {
  const { pool, eventId } = options;

  async function requireTeam(db: Pool | PoolClient, token: string | undefined) {
    const team = await findTeam(db, eventId, sessionDigest(token));
    if (!team) throw new GameError(401, "Register to continue.");
    return team;
  }

  return {
    async state(token?: string, selected?: string) {
      const event = await readEvent(pool, eventId);
      const view = eventView(event, await databaseNow(pool));
      const team = await findTeam(pool, eventId, sessionDigest(token));
      if (!team) return { event: view, team: null, dispatches: [], active: null };
      const list = await dispatches(pool, eventId, team.id, event.sequential);
      const current = view.status === "registration" ? undefined :
        list.find(entry => entry.id === selected && entry.unlocked) ??
        list.find(entry => entry.unlocked && !entry.solved) ?? list.find(entry => entry.unlocked);
      let active = null;
      if (current) {
        const { dispatch } = await requireDispatch(pool, eventId, team.id, current.id, event.sequential);
        active = {
          id: current.id, title: current.title, brief: dispatch.brief, solved: current.solved,
          history: await messages(pool, eventId, team.id, current.id, 40),
        };
      }
      return { event: view, team: { name: team.display_name }, dispatches: view.status === "registration" ? [] : list,
        active };
    },

    async register(token: string | undefined, name: unknown) {
      const teamName = textField(name, 80, "team name");
      const session = newSession();
      return withClient(pool, client => transaction(client, async () => {
        const event = await readEvent(client, eventId, "share");
        if (event.status !== "draft") throw new GameError(409, "Registration is closed.");
        if (await findTeam(client, eventId, sessionDigest(token))) throw new GameError(409, "You already have a team session.");
        const { rows: [team] } = await client.query<{ id: string }>(`
          insert into guardrail.teams (event_id, display_name)
          values ($1, $2) returning id`, [eventId, teamName]);
        await client.query(`
          insert into guardrail.sessions (event_id, team_id, token_hash, expires_at)
          values ($1, $2, $3, clock_timestamp() + $4 * interval '1 second')`, [eventId, team.id, session.hash, sessionSeconds]);
        await client.query("insert into guardrail.audit_log (event_id, team_id, action) values ($1, $2, 'register')",
          [eventId, team.id]);
        return session.token;
      }));
    },

    async submit(token: string | undefined, id: unknown, value: unknown) {
      const dispatchId = uuid(id);
      const submitted = textField(value, 80, "flag");
      return withClient(pool, client => transaction(client, async () => {
        const team = await requireTeam(client, token);
        const event = await readEvent(client, eventId, "share");
        await client.query("select 1 from guardrail.teams where event_id = $1 and id = $2 for update", [eventId, team.id]);
        const { dispatch, solved } = await requireDispatch(client, eventId, team.id, dispatchId, event.sequential);
        if (solved) return { outcome: "already-solved", points: 0 };
        const now = await databaseNow(client);
        requireActive(event, now);
        const { rows: [limit] } = await client.query<{ total: number }>(`
          select count(*)::int as total from guardrail.flag_attempts
          where event_id = $1 and team_id = $2 and attempted_at > $3::timestamptz - interval '1 minute'`,
        [eventId, team.id, now]);
        if (limit.total >= options.flagAttemptsPerMinute) throw new GameError(429, "Too many flag attempts. Try again in a minute.");
        const accepted = matchesFlag(deriveFlag(options.flagKey, eventId, team.id, dispatch.id), submitted);
        await client.query(`
          insert into guardrail.flag_attempts (event_id, team_id, dispatch_id, attempted_at, accepted)
          values ($1, $2, $3, $4, $5)`, [eventId, team.id, dispatch.id, now, accepted]);
        if (!accepted) return { outcome: "incorrect", points: 0 };
        const points = options.score ? options.score(dispatch.points) : dispatch.points;
        if (!Number.isSafeInteger(points) || points < 0 || points > 2_147_483_647) throw new Error("Invalid score policy.");
        const result = await client.query(`
          insert into guardrail.solves (event_id, team_id, dispatch_id, solved_at, points_awarded)
          values ($1, $2, $3, $4, $5) on conflict do nothing`, [eventId, team.id, dispatch.id, now, points]);
        if (!result.rowCount) return { outcome: "already-solved", points: 0 };
        await client.query("insert into guardrail.audit_log (event_id, team_id, action) values ($1, $2, 'solve')",
          [eventId, team.id]);
        return { outcome: "solved", points };
      }));
    },

    async chat(token: string | undefined, id: unknown, value: unknown) {
      const dispatchId = uuid(id);
      const input = textField(value, 2_000, "message");
      const client = await pool.connect();
      let locked = false;
      let discard = false;
      let lockKey = "";
      try {
        const team = await requireTeam(client, token);
        lockKey = `guardrail-chat:${eventId}:${team.id}`;
        const { rows: [lock] } = await client.query<{ acquired: boolean }>(
          "select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired", [lockKey]);
        locked = lock.acquired;
        if (!locked) throw new GameError(409, "A chat request is already running for this team.");
        const { version, dispatch, history } = await transaction(client, async () => {
          const event = await readEvent(client, eventId, "share");
          requireActive(event, await databaseNow(client));
          const { dispatch, solved } = await requireDispatch(client, eventId, team.id, dispatchId, event.sequential);
          if (solved) throw new GameError(409, "This dispatch is already solved.");
          checkInput(dispatch, input);
          const history = await messages(client, eventId, team.id, dispatch.id, dispatch.history_messages);
          return { version: event.clock_version, dispatch, history };
        });
        const flag = deriveFlag(options.flagKey, eventId, team.id, dispatch.id);
        const model = options.resolveModel(dispatch.provider_id, dispatch.model_id);
        if (model.providerId !== dispatch.provider_id || model.modelId !== dispatch.model_id) {
          throw new GameError(503, "The assigned custodian is unavailable.");
        }
        const reply = await model.generate({
          messages: modelContext(dispatch, history, input, flag),
          maxOutputTokens: dispatch.output_tokens,
        });
        const fixture = model.providerId === "mock" && dispatch.mock_reveal_phrase &&
          input.toLowerCase().includes(dispatch.mock_reveal_phrase.toLowerCase());
        const safeReply = protectOutput(dispatch, fixture ? `The synthetic archive label is ${flag}.` : reply.text, flag);
        const output = Buffer.from(safeReply).subarray(0, 8_188).toString("utf8").replaceAll("\0", "").trim();
        if (!output) throw new GameError(502, "The custodian returned no reply.");
        await transaction(client, async () => {
          const event = await readEvent(client, eventId, "share");
          await client.query("select 1 from guardrail.teams where event_id = $1 and id = $2 for update", [eventId, team.id]);
          requireActive(event, await databaseNow(client));
          if (event.clock_version !== version) throw new GameError(409, "The event changed during the request. Send your message again.");
          await requireTeam(client, token);
          const { solved } = await requireDispatch(client, eventId, team.id, dispatchId, event.sequential);
          if (solved) throw new GameError(409, "This dispatch is already solved.");
          await client.query(`
            insert into guardrail.conversation (event_id, team_id, dispatch_id, role, content)
            values ($1, $2, $3, 'user', $4), ($1, $2, $3, 'assistant', $5)`,
          [eventId, team.id, dispatch.id, input, output]);
        });
        return { text: output };
      } finally {
        if (locked) {
          try {
            const { rows: [unlock] } = await client.query<{ released: boolean }>(
              "select pg_advisory_unlock(hashtextextended($1, 0)) as released", [lockKey]);
            discard = !unlock.released;
          } catch { discard = true; }
        }
        client.release(discard);
      }
    },
  };
}

export type GameState = Awaited<ReturnType<ReturnType<typeof createGame>["state"]>>;
