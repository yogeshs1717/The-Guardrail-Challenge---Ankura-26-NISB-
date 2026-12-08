import type { Pool } from "pg";
import { choice, numberField } from "../game/challenge";
import { transaction, withClient } from "../game/db";
import { changeEvent, databaseNow, eventView, readEvent } from "../game/lifecycle";
import { GameError, newSession, textField, uuid, uuidPattern } from "../game/security";
import { audit } from "./challenges";

export async function createOrganizerEvent(pool: Pool, body: Record<string,unknown>) {
  const name = textField(body.name,100,"event name");
  const kind = choice(body.kind,["test","competition"],"event type");
  return withClient(pool,client => transaction(client,async () => {
    const { rows: [event] } = await client.query<{ id:string }>(`
      insert into guardrail.events(name,kind,registration_open,public_board) values($1,$2,false,$3) returning id`,
    [name,kind,kind === "competition"]);
    await audit(client,event.id,"create-event");
    return event;
  }));
}

export async function eventAction(pool: Pool, id: string, action: string, body: Record<string,unknown>) {
  if (action === "start" || action === "pause" || action === "resume" || action === "end") {
    if (action === "end" && body.confirm !== "END") throw new GameError(400,"Confirm ending the event.");
    await changeEvent(pool,id,action);
    return {};
  }
  return withClient(pool,client => transaction(client,async () => {
    if (["select-event","delete-event","archive-event","next-round"].includes(action)) await client.query("select pg_advisory_xact_lock(23345123)");
    const event = await readEvent(client,id,"update");
    if (event.archived_at && action !== "next-round") throw new GameError(409,"Archived events are read-only.");
    const view = eventView(event,await databaseNow(client));
    let detail = "";
    const update = async (query:string, args:unknown[] = []) => client.query(query,[id,...args]);
    switch (action) {
      case "next-round": {
        if (event.kind !== "competition" || view.status !== "ended") {
          throw new GameError(409,"Finish the competition before creating its next round.");
        }
        const enabled = await update("select 1 from guardrail.dispatches where event_id=$1 and enabled limit 1");
        if (!enabled.rowCount) throw new GameError(409,"This competition has no enabled dispatches to copy.");
        const base = event.name.replace(/ - Round \d+$/,"").slice(0,80).trimEnd();
        const prefix = base+" - Round ";
        const { rows: existing } = await client.query<{name:string}>(
          "select name from guardrail.events where left(name,length($1::text))=$1",[prefix]);
        let number = 2;
        for (const { name } of existing) {
          const suffix = name.slice(prefix.length);
          if (/^\d{1,9}$/.test(suffix)) number = Math.max(number,Number(suffix)+1);
        }
        const { rows: [round] } = await client.query<{ id:string }>(`
          insert into guardrail.events(name,kind,registration_open,participation,max_team_size,duration_minutes,solve_bonus,sequential,public_board)
          select $2,kind,false,participation,max_team_size,duration_minutes,solve_bonus,sequential,public_board
          from guardrail.events where id=$1 returning id`,[id,prefix+number]);
        await update(`
          insert into guardrail.dispatches(event_id,position,title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
            mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options)
          select $2,position,title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
            mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options
          from guardrail.dispatches where event_id=$1`,[round.id]);
        await audit(client,round.id,action,"Copied from "+event.name+" ("+id+")");
        return round;
      }
      case "select-event": {
        const { rows: [prior] } = await client.query<{ id: string; status:string; closes_at:Date | null }>(`
          select e.id,e.status,e.closes_at from guardrail.events e where e.id=coalesce((select event_id from guardrail.active_event where singleton),$1::uuid) for share of e`,
        [uuidPattern.test(process.env.GAME_EVENT_ID ?? "") ? process.env.GAME_EVENT_ID : null]);
        if (prior && prior.id !== id && (prior.status === "paused" || (prior.status === "running" && prior.closes_at && prior.closes_at > await databaseNow(client)))) {
          throw new GameError(409,"End the current public event before switching.");
        }
        await update("insert into guardrail.active_event(singleton,event_id) values(true,$1) on conflict(singleton) do update set event_id=excluded.event_id");
        break;
      }
      case "delete-event":
      case "archive-event": {
        const deleting = action === "delete-event";
        if (body.confirm !== (deleting ? "DELETE EVENT" : "ARCHIVE EVENT")) {
          throw new GameError(400,"Confirm the event change.");
        }
        const { rows: [publicEvent] } = await client.query<{ id:string | null }>(
          "select coalesce((select event_id from guardrail.active_event where singleton),$1::uuid) as id",
          [uuidPattern.test(process.env.GAME_EVENT_ID ?? "") ? process.env.GAME_EVENT_ID : null],
        );
        if (publicEvent.id === id) throw new GameError(409,"Switch the player page to another event first.");
        if (!deleting) {
          if (view.status !== "ended") throw new GameError(409,"End the event before archiving.");
          await update("update guardrail.events set archived_at=clock_timestamp() where id=$1");
          break;
        }
        const inactiveTest = event.kind === "test" && !["active","paused"].includes(view.status);
        if (!inactiveTest) {
          const teams = await update("select 1 from guardrail.teams where event_id=$1 limit 1");
          if (event.status !== "draft" || teams.rowCount) {
            throw new GameError(409,"Only inactive test events and drafts without teams can be deleted.");
          }
        }
        // The dispatch trigger permits removal only in draft. The event row is locked for this transaction.
        await update("update guardrail.events set status='draft' where id=$1");
        for (const table of ["playground","chat_attempts","recovery_codes","sessions","conversation","flag_attempts","solves","audit_log",
          "teams","announcements","model_activity","event_versions","organizer_audit","dispatches"]) {
          await update(`delete from guardrail.${table} where event_id=$1`);
        }
        await update("delete from guardrail.events where id=$1");
        await client.query("insert into guardrail.organizer_audit(action,detail) values('delete-event',$1)",[event.name+" ("+id+")"]);
        return {};
      }
      case "registration": {
        if (event.status !== "draft" || typeof body.open !== "boolean") throw new GameError(409,"Registration can only be changed before start.");
        await update("update guardrail.events set registration_open=$2 where id=$1",[body.open]);
        detail = body.open ? "opened" : "closed";
        break;
      }
      case "settings": {
        if (event.status !== "draft") throw new GameError(409,"Competition settings are locked.");
        const participation = choice(body.participation,["individual","teams"],"participation mode");
        const size = numberField(body.size,"Maximum team size",1,2);
        const larger = await update("select 1 from guardrail.teams where event_id=$1 and cardinality(member_aliases)>$2 limit 1",[participation === "individual" ? 1 : size]);
        if (larger.rowCount) throw new GameError(409,"Registered teams exceed the proposed team size.");
        if (typeof body.publicBoard !== "boolean" || typeof body.sequential !== "boolean") throw new GameError(400,"Choose progression and leaderboard settings.");
        await update(`update guardrail.events set name=$2,participation=$3,max_team_size=$4,duration_minutes=$5,
          solve_bonus=$6,public_board=$7,sequential=$8 where id=$1`, [
          textField(body.name,100,"event name"),participation,participation === "individual" ? 1 : size,
          numberField(body.duration,"Duration",1,480),numberField(body.bonus,"Fixed solve bonus",0,100000),
          body.publicBoard,body.sequential,
        ]);
        break;
      }
      case "extend": {
        if (!["active","paused"].includes(view.status)) throw new GameError(409,"Extend an active or paused event.");
        const minutes = numberField(body.minutes,"Extension",1,120);
        await update("update guardrail.events set closes_at=closes_at+$2*interval '1 minute' where id=$1",[minutes]);
        detail = `+${minutes} minutes`;
        break;
      }
      case "announce": {
        const message = textField(body.message,300,"announcement");
        await update("insert into guardrail.announcements(event_id,message) values($1,$2)",[message]);
        break;
      }
      case "reset-test": {
        if (event.kind !== "test" || ["active","paused"].includes(view.status) || body.confirm !== "RESET TEST") {
          throw new GameError(409,"End the test event and confirm the reset.");
        }
        for (const table of ["playground","chat_attempts","recovery_codes","sessions","conversation","flag_attempts","solves","audit_log","teams","announcements","model_activity"]) {
          await update(`delete from guardrail.${table} where event_id=$1`);
        }
        await update(`update guardrail.events set status='draft',opens_at=null,closes_at=null,paused_at=null,
          registration_open=false,clock_version=clock_version+1 where id=$1`);
        break;
      }
      case "delete-team": {
        if (body.confirm !== "DELETE TEAM") throw new GameError(400, "Confirm permanent team deletion.");
        const team = uuid(body.team);
        const locked = await update("select 1 from guardrail.teams where event_id=$1 and id=$2 for update", [team]);
        if (!locked.rowCount) throw new GameError(404, "Team unavailable.");
        for (const table of ["chat_attempts", "recovery_codes", "sessions", "conversation", "flag_attempts", "solves", "audit_log", "teams"]) {
          await update(`delete from guardrail.${table} where event_id=$1 and ${table === "teams" ? "id" : "team_id"}=$2`, [team]);
        }
        detail = team;
        break;
      }
      case "eligibility":
      case "recover-team": {
        const team = uuid(body.team);
        const { rows: [row] } = await update("select eligibility from guardrail.teams where event_id=$1 and id=$2 for update",[team]);
        if (!row) throw new GameError(404,"Team unavailable.");
        if (action === "eligibility") {
          if (body.confirm !== "CHANGE TEAM") throw new GameError(400,"Confirm team eligibility changes.");
          const value = choice(body.eligibility,["disabled","disqualified","active"],"eligibility");
          await update("update guardrail.teams set eligibility=$3 where event_id=$1 and id=$2",[team,value]);
          if (value !== "active") await update("delete from guardrail.sessions where event_id=$1 and team_id=$2",[team]);
          detail = team+" "+value;
        } else {
          if (row.eligibility !== "active" || body.confirm !== "ISSUE CODE") throw new GameError(409,"Confirm recovery for an eligible team.");
          const code = newSession();
          await update("delete from guardrail.recovery_codes where event_id=$1 and team_id=$2",[team]);
          await client.query("insert into guardrail.recovery_codes values($1,$2,$3,clock_timestamp()+interval '10 minutes')",[code.hash,id,team]);
          await audit(client,id,action,team);
          return { code:code.token };
        }
        break;
      }
      default:
        throw new GameError(400,"Unknown event action.");
    }
    await audit(client,id,action,detail);
    return {};
  }));
}
