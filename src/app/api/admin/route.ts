import { NextRequest, NextResponse } from "next/server";
import { adminCookie, adminSeconds, requireAdmin, signIn, signOut } from "../../../server/admin/auth";
import { challengeAction } from "../../../server/admin/challenges";
import { dashboard, exportResults } from "../../../server/admin/dashboard";
import { createOrganizerEvent, eventAction } from "../../../server/admin/events";
import { requireRequestOrigin } from "../../../server/http/origin";
import { failure, json, readJson } from "../../../server/admin/http";
import { playground } from "../../../server/admin/playground";
import { gamePool } from "../../../server/game/db";
import { GameError, uuid } from "../../../server/game/security";

export const runtime = "nodejs";
const eventActions = ["select-event","settings","registration","start","pause","resume","end","extend","announce","reset-test","eligibility","recover-team","delete-team","delete-event","archive-event","next-round"];
const challengeActions = ["save-challenge","add-template","copy-challenge","duplicate","delete-challenge","move","emergency-model"];

export async function GET(request: NextRequest) {
  try {
    const pool = gamePool();
    await requireAdmin(pool,request.cookies.get(adminCookie)?.value);
    const id = request.nextUrl.searchParams.get("event");
    if (request.nextUrl.searchParams.get("export") === "1") {
      const data = await exportResults(pool,uuid(id));
      return new NextResponse(data,{headers:{
        "Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=guardrail-results.csv","Cache-Control":"no-store",
      }});
    }
    return json(await dashboard(pool,id ? uuid(id) : undefined));
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  try {
    const origin = requireRequestOrigin(request);
    const body = await readJson(request);
    const pool = gamePool();
    const cookie = { httpOnly:true,secure:origin.startsWith("https:"),sameSite:"strict" as const,path:"/api/admin" };
    if (body.action === "login") {
      const token = await signIn(pool,body.password);
      const response = json({signedIn:true});
      response.cookies.set(adminCookie,token,{...cookie,maxAge:adminSeconds});
      return response;
    }
    const owner = await requireAdmin(pool,request.cookies.get(adminCookie)?.value);
    if (body.action === "logout") {
      await signOut(pool,owner);
      const response = json({signedOut:true});
      response.cookies.set(adminCookie,"",{...cookie,maxAge:0});
      return response;
    }
    if (body.action === "create-event") return json(await createOrganizerEvent(pool,body),201);
    if (typeof body.action !== "string") throw new GameError(400,"Unknown organizer action.");
    const event = uuid(body.event);
    if (eventActions.includes(body.action)) return json(await eventAction(pool,event,body.action,body));
    if (challengeActions.includes(body.action)) return json(await challengeAction(pool,event,body.action,body));
    if (body.action.startsWith("play-")) return json(await playground(pool,owner,event,body.action,body));
    throw new GameError(400,"Unknown organizer action.");
  } catch (error) { return failure(error); }
}
