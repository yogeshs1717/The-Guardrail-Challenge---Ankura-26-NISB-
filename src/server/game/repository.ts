import type { Pool, PoolClient } from "pg";
import type { ChallengeOptions } from "./challenge";
import { GameError } from "./security";

type Db = Pool | PoolClient;

export type DispatchRow = {
  id: string;
  position: number;
  title: string;
  points: number;
  brief: string;
  provider_id: string;
  model_id: string;
  system_prompt: string;
  input_guard: "allow" | "fixture";
  output_guard: "allow" | "redact-flag";
  mock_reveal_phrase: string | null;
  history_messages: number;
  context_bytes: number;
  output_tokens: number;
  options?: Partial<ChallengeOptions>;
  enabled?: boolean;
};

export type TeamRow = { id: string; display_name: string };
export type MessageRow = { role: "user" | "assistant"; content: string };
type DispatchSummary = Pick<DispatchRow, "id" | "position" | "title" | "points"> & {
  solved: boolean; unlocked: boolean; awardedPoints: number; stamp: number;
};

export async function findTeam(db: Db, eventId: string, hash?: Buffer) {
  if (!hash) return undefined;
  const { rows: [team] } = await db.query<TeamRow>(`
    select t.id, t.display_name from guardrail.sessions s
    join guardrail.teams t on (t.event_id, t.id) = (s.event_id, s.team_id)
    where s.event_id = $1 and s.token_hash = $2 and s.expires_at > clock_timestamp() and t.eligibility='active'`, [eventId, hash]);
  return team;
}

export async function dispatches(db: Db, eventId: string, teamId: string, sequential: boolean) {
  const { rows } = await db.query<DispatchSummary>(`
    select d.id, d.position, d.title, d.points, s.dispatch_id is not null as solved,
      coalesce(s.points_awarded, 0) as "awardedPoints", coalesce((d.options->>'stamp')::int,0) as stamp,
      not $3::boolean or s.dispatch_id is not null or not exists (
        select 1 from guardrail.dispatches previous
        where previous.event_id = d.event_id and previous.enabled and previous.position < d.position
          and not exists (
            select 1 from guardrail.solves done
            where (done.event_id, done.team_id, done.dispatch_id) = (previous.event_id, $2, previous.id)
          )
      ) as unlocked
    from guardrail.dispatches d
    left join guardrail.solves s on (s.event_id, s.team_id, s.dispatch_id) = (d.event_id, $2, d.id)
    where d.event_id = $1 and d.enabled order by d.position`, [eventId, teamId, sequential]);
  return rows;
}

export async function requireDispatch(db: Db, eventId: string, teamId: string, dispatchId: string, sequential: boolean) {
  const access = (await dispatches(db, eventId, teamId, sequential)).find(dispatch => dispatch.id === dispatchId);
  if (!access?.unlocked) throw new GameError(404, "Dispatch is unavailable.");
  const { rows: [dispatch] } = await db.query<DispatchRow>(`
    select id, position, title, points, brief, provider_id, model_id, system_prompt,
      input_guard, output_guard, mock_reveal_phrase, history_messages, context_bytes, output_tokens, options
    from guardrail.dispatches where event_id = $1 and id = $2`, [eventId, dispatchId]);
  if (!dispatch) throw new GameError(404, "Dispatch is unavailable.");
  return { dispatch, solved: access.solved };
}

export async function messages(db: Db, eventId: string, teamId: string, dispatchId: string, limit: number) {
  const { rows } = await db.query<MessageRow>(`
    select role, content from guardrail.conversation
    where event_id = $1 and team_id = $2 and dispatch_id = $3 order by id desc limit $4`,
  [eventId, teamId, dispatchId, limit]);
  return rows.reverse();
}

export async function eventResults(db: Db, eventId: string, activeOnly = false) {
  const { rows } = await db.query<{ rank: number; teamId: string; name: string; points: number; solves: number; lastSolve: Date | null }>(`
    select row_number() over (order by coalesce(sum(s.points_awarded), 0) desc,
        max(s.solved_at) asc nulls last, t.registered_at asc, t.id asc)::int as rank,
      t.id as "teamId", t.display_name as name, coalesce(sum(s.points_awarded), 0)::float8 as points,
      count(s.dispatch_id)::int as solves, max(s.solved_at) as "lastSolve"
    from guardrail.teams t
    left join guardrail.solves s on (s.event_id, s.team_id) = (t.event_id, t.id)
    where t.event_id = $1 and (not $2::boolean or t.eligibility='active')
    group by t.event_id, t.id
    order by rank`, [eventId,activeOnly]);
  return rows;
}
