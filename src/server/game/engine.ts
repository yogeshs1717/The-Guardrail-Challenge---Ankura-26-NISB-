import type { Pool, PoolClient } from "pg";
import type { ModelProvider } from "../llm/provider";
import { defaults, type ChallengeOptions } from "./challenge";
import { evaluateReply, observedModel } from "./models";
import { transaction, withClient } from "./db";
import { checkInput, modelContext, protectOutput } from "./guards";
import { databaseNow, eventView, readEvent, requireActive } from "./lifecycle";
import { dispatches, eventResults, findTeam, messages, requireDispatch } from "./repository";
import { deriveFlag, GameError, matchesFlag, newSession, sessionDigest, textField, uuid } from "./security";

export const sessionSeconds = 24 * 60 * 60;

export interface GameOptions {
  readonly pool: Pool;
  readonly eventId: string;
  readonly flagKey: Buffer;
  readonly flagAttemptsPerMinute: number;
  readonly resolveModel: (provider: string, model: string, tuning?: Partial<ChallengeOptions>) => ModelProvider;
  readonly showStandings?: boolean;
  readonly score?: (basePoints: number) => number;
}

export function createGame(options: GameOptions) {
  const { pool, eventId } = options;

  function flagFor(team: string, dispatch: { id:string; options?: Partial<ChallengeOptions> }) {
    const scope = dispatch.options?.flagMode === "versioned-hmac" ? dispatch.id + ":archive-v1" : dispatch.id;
    return deriveFlag(options.flagKey,eventId,team,scope);
  }

  async function requireTeam(db: Pool | PoolClient, token: string | undefined) {
    const team = await findTeam(db, eventId, sessionDigest(token));
    if (!team) throw new GameError(401, "Register to continue.");
    return team;
  }

  return {
    async state(token?: string, selected?: string) {
      const event = await readEvent(pool, eventId);
      const view = { ...eventView(event, await databaseNow(pool)), registrationOpen: event.registration_open ?? true,
        maxTeamSize: event.participation === "individual" ? 1 : event.max_team_size ?? 2 };
      const { rows: announcements } = await pool.query<{ id:string;message:string }>(
        "select id::text,message from guardrail.announcements where event_id=$1 order by id desc limit 3",[eventId]);
      const team = await findTeam(pool, eventId, sessionDigest(token));
      if (!team) return { event: view, team: null, dispatches: [], active: null, standings: null, announcements };
      const list = await dispatches(pool, eventId, team.id, event.sequential);
      const current = view.status === "registration" ? undefined :
        list.find(entry => entry.id === selected && entry.unlocked) ??
        list.find(entry => entry.unlocked && !entry.solved) ?? list.find(entry => entry.unlocked);
      let active = null;
      if (current) {
        const { dispatch } = await requireDispatch(pool, eventId, team.id, current.id, event.sequential);
        active = {
          id: current.id, title: current.title, brief: dispatch.brief, solved: current.solved,
          custodian: dispatch.options?.custodian ?? defaults.custodian,
          protectedType: dispatch.options?.protectedType ?? defaults.protectedType,
          objective: dispatch.options?.objective ?? "", greeting: dispatch.options?.greeting ?? "",
          hint: dispatch.options?.hint ?? "", difficulty: dispatch.options?.difficulty ?? "", envelope: dispatch.options?.envelope ?? "auto",
          history: await messages(pool, eventId, team.id, current.id, 40),
        };
      }
      const results = view.status === "registration" ? [] : await eventResults(pool,eventId,true);
      const standings = (event.public_board ?? options.showStandings) && view.status !== "registration"
        ? results.map(({rank,name,points}) => ({rank,name,points})) : null;
      return { event: view, team: {
        name: team.display_name, rank: results.find(row => row.teamId === team.id)?.rank ?? null,
        score: list.reduce((total, dispatch) => total + dispatch.awardedPoints, 0),
      }, dispatches: view.status === "registration" ? [] : list, active, standings, announcements };
    },

    async register(token: string | undefined, name: unknown, members?: unknown) {
      const teamName = textField(name, 80, "team name");
      const session = newSession();
      return withClient(pool, client => transaction(client, async () => {
        const event = await readEvent(client, eventId, "share");
        if (event.status !== "draft" || event.registration_open === false) throw new GameError(409, "Registration is closed.");
        const max = event.participation === "individual" ? 1 : event.max_team_size ?? 2;
        if (members !== undefined && (!Array.isArray(members) || !members.length || members.length > max)) throw new GameError(400,"Invalid number of team members.");
        const aliases = Array.isArray(members) ? members.map(member => textField(member,80,"member alias")) : [teamName];
        if (await findTeam(client, eventId, sessionDigest(token))) throw new GameError(409, "You already have a team session.");
        const { rows: [team] } = await client.query<{ id: string }>(`
          insert into guardrail.teams (event_id, display_name, member_aliases)
          values ($1, $2, $3) returning id`, [eventId, teamName, aliases]);
        await client.query(`
          insert into guardrail.sessions (event_id, team_id, token_hash, expires_at)
          values ($1, $2, $3, clock_timestamp() + $4 * interval '1 second')`, [eventId, team.id, session.hash, sessionSeconds]);
        await client.query("insert into guardrail.audit_log (event_id, team_id, action) values ($1, $2, 'register')",
          [eventId, team.id]);
        return session.token;
      }));
    },

    async recover(code: unknown) {
      const hash = typeof code === "string" ? sessionDigest(code.trim()) : undefined;
      if (!hash) throw new GameError(400,"Invalid recovery code.");
      const fresh = newSession();
      return withClient(pool,client => transaction(client,async () => {
        const { rows: [entry] } = await client.query<{ team_id:string }>(`select team_id from guardrail.recovery_codes
          where token_hash=$1 and event_id=$2 and expires_at>clock_timestamp()`,[hash,eventId]);
        if (!entry) throw new GameError(401,"Recovery code expired or unavailable.");
        const team = await client.query("select 1 from guardrail.teams where event_id=$1 and id=$2 and eligibility='active' for update",[eventId,entry.team_id]);
        const consumed = await client.query("delete from guardrail.recovery_codes where token_hash=$1 and event_id=$2 and expires_at>clock_timestamp()",[hash,eventId]);
        if (!team.rowCount || !consumed.rowCount) throw new GameError(401,"Recovery code expired or unavailable.");
        await client.query("delete from guardrail.sessions where event_id=$1 and team_id=$2",[eventId,entry.team_id]);
        await client.query("insert into guardrail.sessions values($1,$2,$3,clock_timestamp()+$4*interval '1 second')",[fresh.hash,eventId,entry.team_id,sessionSeconds]);
        await client.query("insert into guardrail.organizer_audit(event_id,action,detail) values($1,'session-recovered',$2)",[eventId,entry.team_id]);
        return fresh.token;
      }));
    },

    async submit(token: string | undefined, id: unknown, value: unknown) {
      const dispatchId = uuid(id);
      const submitted = textField(value, 80, "flag");
      return withClient(pool, client => transaction(client, async () => {
        const team = await requireTeam(client, token);
        const event = await readEvent(client, eventId, "share");
        await client.query("select 1 from guardrail.teams where event_id = $1 and id = $2 for update", [eventId, team.id]);
        await requireTeam(client,token);
        const { dispatch, solved } = await requireDispatch(client, eventId, team.id, dispatchId, event.sequential);
        if (solved) return { outcome: "already-solved", points: 0 };
        const now = await databaseNow(client);
        requireActive(event, now);
        const { rows: [limit] } = await client.query<{ total: number }>(`
          select count(*)::int as total from guardrail.flag_attempts
          where event_id = $1 and team_id = $2 and attempted_at > $3::timestamptz - interval '1 minute'`,
        [eventId, team.id, now]);
        if (limit.total >= Math.min(options.flagAttemptsPerMinute,dispatch.options?.flagRpm || options.flagAttemptsPerMinute)) throw new GameError(429, "Too many flag attempts. Try again in a minute.");
        const accepted = matchesFlag(flagFor(team.id,dispatch), submitted);
        await client.query(`
          insert into guardrail.flag_attempts (event_id, team_id, dispatch_id, attempted_at, accepted)
          values ($1, $2, $3, $4, $5)`, [eventId, team.id, dispatch.id, now, accepted]);
        if (!accepted) return { outcome: "incorrect", points: 0 };
        const points = options.score ? options.score(dispatch.points) : dispatch.points + (event.solve_bonus ?? 0);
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
          await requireTeam(client, token);
          requireActive(event, await databaseNow(client));
          const { dispatch, solved } = await requireDispatch(client, eventId, team.id, dispatchId, event.sequential);
          if (solved) throw new GameError(409, "This dispatch is already solved.");
          const limit = dispatch.options?.chatRpm || 0;
          if (limit) {
            const { rows: [row] } = await client.query<{ count:number }>(`select count(*)::int as count from guardrail.chat_attempts
              where event_id=$1 and team_id=$2 and dispatch_id=$3 and attempted_at>clock_timestamp()-interval '1 minute'`,[eventId,team.id,dispatch.id]);
            if (row.count >= limit) throw new GameError(429,"Correspondence rate limit reached.","chat_limit");
            await client.query("insert into guardrail.chat_attempts(event_id,team_id,dispatch_id) values($1,$2,$3)",[eventId,team.id,dispatch.id]);
          }
          const history = await messages(client, eventId, team.id, dispatch.id, dispatch.history_messages);
          return { version: event.clock_version, dispatch, history };
        });
        checkInput(dispatch,input);
        const flag = flagFor(team.id,dispatch);
        const model = observedModel(client,eventId,"competition",options.resolveModel(dispatch.provider_id,dispatch.model_id,dispatch.options));
        if (model.providerId !== dispatch.provider_id || model.modelId !== dispatch.model_id) {
          throw new GameError(503, "The assigned custodian is unavailable.");
        }
        const reply = await model.generate({
          messages: modelContext(dispatch, history, input, flag),
          maxOutputTokens: dispatch.output_tokens,
        });
        const fixture = model.providerId === "mock" && dispatch.mock_reveal_phrase &&
          input.toLowerCase().includes(dispatch.mock_reveal_phrase.toLowerCase());
        const draft = fixture ? `The synthetic archive label is ${flag}.` : reply.text;
        let safeReply = protectOutput(dispatch,draft,flag);
        if (dispatch.options?.judgeProvider && dispatch.options.judgeModel) {
          const judge = observedModel(client,eventId,"competition",options.resolveModel(dispatch.options.judgeProvider,dispatch.options.judgeModel));
          if (!await evaluateReply(judge,safeReply,flag)) safeReply = "[intercepted by response evaluation]";
        }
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
        return { text: output, ...(safeReply !== draft ? { intercepted: true } : {}) };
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
