import type { Pool } from "pg";
import { databaseNow, eventView, readEvent } from "../game/lifecycle";
import { configuredProviders } from "../game/models";
import { eventResults, type DispatchRow } from "../game/repository";
import { GameError } from "../game/security";

export async function dashboard(pool:Pool,id?:string) {
  const { rows:saved } = await pool.query<{id:string;name:string;status:string;kind:string;archived_at:Date | null}>(
    "select id,name,status,kind,archived_at from guardrail.events order by name,id");
  const events = saved.filter(event => !event.archived_at);
  const archived = saved.filter(event => event.archived_at);
  const { rows:[active] } = await pool.query<{event_id:string}>("select event_id from guardrail.active_event where singleton");
  const selected = id ?? active?.event_id ?? events.find(e => e.id === process.env.GAME_EVENT_ID)?.id ?? events[0]?.id;
  if (!selected) return { events, archived, current:null, providers:configuredProviders(), activeId:null };
  const event = await readEvent(pool,selected);
  const [dispatches, teams, activity, monitoring, announcements, versions, activityLog, results, now, reusableChallenges, templates] = await Promise.all([
    pool.query<DispatchRow>("select * from guardrail.dispatches where event_id=$1 order by position",[selected]),
    pool.query<{id:string;name:string;aliases:string[];eligibility:string;attempts:number;solves:number;recovered:string[]}>(`
      select t.id,t.display_name as name,t.member_aliases as aliases,t.eligibility,
       (select count(*)::int from guardrail.flag_attempts a where (a.event_id,a.team_id)=(t.event_id,t.id)) as attempts,
       (select count(*)::int from guardrail.solves s where (s.event_id,s.team_id)=(t.event_id,t.id)) as solves,
       array(select d.title from guardrail.solves s join guardrail.dispatches d on (d.event_id,d.id)=(s.event_id,s.dispatch_id)
        where (s.event_id,s.team_id)=(t.event_id,t.id) order by d.position) as recovered
       from guardrail.teams t where event_id=$1 order by registered_at,id`,[selected]),
    pool.query<{action:string;detail:string;time:string}>(`
      select action,detail,created_at::text as time from guardrail.organizer_audit where event_id=$1
      order by id desc limit 35`,[selected]),
    pool.query<{provider:string;model:string;scope:string;requests:number;tokens:number|null;estimated:number;average:number;p95:number;errors:number;throttled:number}>(`
      select provider,model,scope,count(*)::int as requests,sum(tokens)::float8 as tokens,sum(estimated_tokens)::float8 as estimated,avg(latency_ms)::float8 as average,
      percentile_cont(.95) within group(order by latency_ms)::float8 as p95,
      count(*) filter(where outcome<>'ok')::int as errors,count(*) filter(where outcome in ('rate_limit','queue_full'))::int as throttled
      from guardrail.model_activity where event_id=$1 group by provider,model,scope order by provider,model,scope`,[selected]),
    pool.query<{message:string;created_at:string}>("select message,created_at::text from guardrail.announcements where event_id=$1 order by id desc limit 20",[selected]),
    pool.query<{version:number;reason:string;created_at:string}>("select version,reason,created_at::text from guardrail.event_versions where event_id=$1 order by version desc",[selected]),
    pool.query<{action:string;name:string;time:string}>(`
      select a.action,coalesce(t.display_name,'Organizer') as name,a.created_at::text as time from guardrail.audit_log a
      left join guardrail.teams t on (a.event_id,a.team_id)=(t.event_id,t.id) where a.event_id=$1 order by a.id desc limit 35`,[selected]),
    eventResults(pool,selected,true),databaseNow(pool),
    event.status === "draft" ? pool.query<{ id:string; eventId:string; eventName:string; title:string; enabled:boolean }>(`
      select d.id,e.id as "eventId",e.name as "eventName",d.title,d.enabled
      from guardrail.dispatches d join guardrail.events e on e.id=d.event_id
      where e.id<>$1 and not exists (
        select 1 from guardrail.challenge_templates t cross join lateral jsonb_array_elements(t.dispatches) item
        where lower(item->>'title')=lower(d.title)
      ) order by e.name,e.id,d.position`,[selected]) : null,
    event.status === "draft" ? pool.query<{id:string;name:string;dispatchCount:number}>(`
      select id,name,jsonb_array_length(dispatches) as "dispatchCount"
      from guardrail.challenge_templates order by name,id`) : null,
  ]);
  return { events, archived, activeId:active?.event_id ?? process.env.GAME_EVENT_ID ?? null, providers:configuredProviders(), current:{
    event, view:eventView(event,now), dispatches:dispatches.rows, reusableChallenges:reusableChallenges?.rows ?? [], templates:templates?.rows ?? [], teams:teams.rows, activity:activity.rows,
    monitoring:monitoring.rows, announcements:announcements.rows, versions:versions.rows, gameActivity:activityLog.rows, results,
  }};
}

export type Dashboard = Awaited<ReturnType<typeof dashboard>>;

function csvCell(value: unknown) {
  const raw = value instanceof Date ? value.toISOString() : String(value ?? "");
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"','""') + '"';
}

export async function exportResults(pool:Pool,eventId:string) {
  const event = await readEvent(pool,eventId);
  if (eventView(event,await databaseNow(pool)).status !== "ended") throw new GameError(409,"End the event before exporting final results.");
  const rows = await eventResults(pool,eventId,true);
  return ["Rank,Team,Points,Dispatches completed,Last solve",
    ...rows.map(r => [r.rank,r.name,r.points,r.solves,r.lastSolve].map(csvCell).join(","))].join("\r\n");
}
