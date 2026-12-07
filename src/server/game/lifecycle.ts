import type { Pool, PoolClient } from "pg";
import { transaction, withClient } from "./db";
import { snapshot } from "../admin/challenges";
import { GameError } from "./security";

export type EventRow = {
  id: string;
  name: string;
  status: "draft" | "running" | "paused" | "ended";
  opens_at: Date | null;
  closes_at: Date | null;
  paused_at: Date | null;
  clock_version: number;
  sequential: boolean;
  kind?: "test" | "competition";
  registration_open?: boolean;
  participation?: "individual" | "teams";
  max_team_size?: number;
  duration_minutes?: number;
  solve_bonus?: number;
  public_board?: boolean | null;
  version?: number;
  archived_at?: Date | null;
};

export function eventView(event: EventRow, now: Date): {
  name: string; status: "registration" | "active" | "paused" | "ended"; remainingMs: number | null;
} {
  const remaining = event.closes_at
    ? Math.max(0, event.closes_at.getTime() - (event.status === "paused" ? event.paused_at ?? now : now).getTime())
    : null;
  const status = event.status === "draft" ? "registration"
    : event.status === "running" && remaining !== null && remaining > 0 ? "active"
    : event.status === "paused" ? "paused" : "ended";
  return { name: event.name, status, remainingMs: status === "ended" ? 0 : remaining };
}

export async function readEvent(db: Pool | PoolClient, eventId: string, lock?: "share" | "update") {
  const locking = lock === "update" ? "for update" : lock === "share" ? "for share" : "";
  const { rows: [event] } = await db.query<EventRow>(`
    select *
    from guardrail.events where id = $1 ${locking}`, [eventId]);
  if (!event) throw new GameError(503, "Event is not configured.");
  return event;
}

export async function databaseNow(db: Pool | PoolClient): Promise<Date> {
  const { rows: [row] } = await db.query<{ now: Date }>("select clock_timestamp() as now");
  return row.now;
}

export function requireActive(event: EventRow, now: Date) {
  if (eventView(event, now).status !== "active") throw new GameError(409, "The competition is not active.");
}

export async function changeEvent(
  db: Pool, eventId: string, action: "start" | "pause" | "resume" | "end", durationMinutes?: number,
) {
  if (action === "start" && durationMinutes !== undefined && (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480)) {
    throw new GameError(400, "Duration must be 1 to 480 minutes.");
  }
  return withClient(db, client => transaction(client, async () => {
    const event = await readEvent(client, eventId, "update");
    if (event.archived_at) throw new GameError(409, "Archived events are read-only.");
    const now = await databaseNow(client);
    const { status } = eventView(event, now);
    let next: EventRow["status"];
    let opens = event.opens_at;
    let closes = event.closes_at;
    let paused = event.paused_at;
    switch (action) {
      case "start": {
        if (status !== "registration") throw new GameError(409, "Registration has already closed.");
        await snapshot(client,eventId,"Initial competition configuration");
        next = "running";
        opens = now;
        closes = new Date(now.getTime() + (durationMinutes ?? event.duration_minutes ?? 40) * 60_000);
        break;
      }
      case "pause":
        requireActive(event, now);
        next = "paused";
        paused = now;
        break;
      case "resume":
        if (status !== "paused" || !paused || !closes) throw new GameError(409, "The competition is not paused.");
        next = "running";
        closes = new Date(closes.getTime() + Math.max(0, now.getTime() - paused.getTime()));
        paused = null;
        break;
      case "end":
        if (event.status === "ended") return;
        next = "ended";
        paused = null;
        break;
      default:
        throw new GameError(400, "Unknown lifecycle action.");
    }
    await client.query(`
      update guardrail.events set status = $2, opens_at = $3, closes_at = $4, paused_at = $5,
        clock_version = clock_version + 1, registration_open = false where id = $1`, [eventId, next, opens, closes, paused]);
    await client.query("insert into guardrail.audit_log (event_id, action) values ($1, $2)", [eventId, action]);
  }));
}
