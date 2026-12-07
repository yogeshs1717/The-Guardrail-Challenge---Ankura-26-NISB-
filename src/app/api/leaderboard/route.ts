import { json } from "../../../server/admin/http";
import { currentEventId } from "../../../server/game/config";
import { gamePool } from "../../../server/game/db";
import { databaseNow, eventView, readEvent } from "../../../server/game/lifecycle";
import { eventResults } from "../../../server/game/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pool = gamePool();
    const id = await currentEventId();
    const event = await readEvent(pool,id);
    const view = eventView(event,await databaseNow(pool));
    const published = event.public_board ?? process.env.GAME_PUBLIC_LEADERBOARD === "1";
    const results = published && view.status !== "registration"
      ? (await eventResults(pool,id,true)).map(({rank,name,points,solves,lastSolve}) => ({rank,name,points,solves,lastSolve}))
      : [];
    return json({ event:view, published, results });
  } catch { return json({ error:"Leaderboard is temporarily unavailable." },503); }
}
