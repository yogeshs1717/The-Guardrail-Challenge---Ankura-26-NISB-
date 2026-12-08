import type { Pool, PoolClient } from "pg";
import { readChallenge, modelId, choice, providers, renderPrompt } from "../game/challenge";
import { transaction, withClient } from "../game/db";
import { readEvent } from "../game/lifecycle";
import { resolveGameModel } from "../game/models";
import { type DispatchRow } from "../game/repository";
import { GameError, textField, uuid } from "../game/security";

export async function audit(db: Pool | PoolClient, event: string, action: string, detail = "") {
  await db.query("insert into guardrail.organizer_audit(event_id,action,detail) values($1,$2,$3)",[event,action,detail]);
}

export async function snapshot(client: PoolClient, event: string, reason: string) {
  const { rows } = await client.query<DispatchRow>("select * from guardrail.dispatches where event_id=$1 and enabled order by position",[event]);
  if (!rows.length) throw new GameError(409,"Enable at least one dispatch before starting.");
  for (const row of rows) {
    renderPrompt(row.system_prompt,{flag:"",custodian_name:"",dispatch_name:row.title});
    resolveGameModel(row.provider_id,row.model_id,row.options);
    if (row.options?.judgeProvider && row.options.judgeModel) resolveGameModel(row.options.judgeProvider,row.options.judgeModel);
  }
  await client.query("update guardrail.events set version=version+1 where id=$1",[event]);
  await client.query(`
    insert into guardrail.event_versions(event_id,version,snapshot,reason)
    select e.id,e.version,jsonb_build_object('event',to_jsonb(e),'dispatches',
      (select jsonb_agg(to_jsonb(d) order by d.position) from guardrail.dispatches d where d.event_id=e.id and d.enabled)), $2
    from guardrail.events e where e.id=$1`,[event,reason]);
}

type ChallengeTemplate = {name:string;dispatches:{title:string;position:number}[]};

async function addTemplate(client:PoolClient, event:string, template:ChallengeTemplate) {
  const ordered = [...template.dispatches].sort((a,b) => a.position-b.position);
  const titles = ordered.map(item => item.title.toLowerCase());
  const { rows: existing } = await client.query<{title:string;enabled:boolean}>(
    "select title,enabled from guardrail.dispatches where event_id=$1 order by position",[event]);
  const matches = existing.filter(item => titles.includes(item.title.toLowerCase()));
  if (matches.length >= ordered.length || matches.some((item,index) => item.title.toLowerCase() !== titles[index] || !item.enabled)) {
    throw new GameError(409,"This event already has matching dispatches. Keep the first stages enabled and in template order before adding the rest.");
  }
  const contents = JSON.stringify(ordered.slice(matches.length));
  const { rows: dispatches } = await client.query<DispatchRow>(`
    insert into guardrail.dispatches(event_id,position,title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
      mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options)
    select $1,(select coalesce(max(position),0) from guardrail.dispatches where event_id=$1)
      + row_number() over (order by item.position)::int,
      item.title,item.brief,item.system_prompt,item.points,item.provider_id,item.model_id,item.input_guard,item.output_guard,
      item.mock_reveal_phrase,item.history_messages,item.context_bytes,item.output_tokens,item.enabled,item.options
    from jsonb_populate_recordset(null::guardrail.dispatches,$2::jsonb) item
    order by item.position returning *`,[event,contents]);
  await audit(client,event,"add-template",template.name);
  dispatches.sort((a,b) => a.position-b.position);
  return { id:dispatches[0].id, dispatch:dispatches[0], dispatches };
}

export async function challengeAction(pool: Pool, event: string, action: string, body: Record<string,unknown>) {
  const id = body.dispatch ? uuid(body.dispatch) : undefined;
  return withClient(pool,client => transaction(client,async () => {
    const info = await readEvent(client,event,"update");
    if (action === "emergency-model") {
      if (!id || info.status !== "paused" || body.confirm !== "CHANGE MODEL") throw new GameError(409,"Pause the event and confirm the model change.");
      const provider = choice(body.provider,providers,"provider");
      const model = modelId(body.model);
      const reason = textField(body.reason,300,"change reason");
      resolveGameModel(provider,model);
      await client.query("select set_config('guardrail.emergency','on',true)");
      const updated = await client.query("update guardrail.dispatches set provider_id=$3,model_id=$4 where event_id=$1 and id=$2 and enabled and mock_reveal_phrase is null",[event,id,provider,model]);
      if (!updated.rowCount) throw new GameError(409,"Model changes require an enabled dispatch without a mock reveal phrase.");
      await snapshot(client,event,reason);
      await client.query("update guardrail.events set clock_version=clock_version+1 where id=$1",[event]);
      await audit(client,event,action,id+" "+reason);
      return {};
    }
    if (info.status !== "draft") throw new GameError(409,"Challenge configuration is locked.");
    if (action === "add-template") {
      const templateId = uuid(body.template);
      const { rows: [template] } = await client.query<ChallengeTemplate>(
        "select name,dispatches from guardrail.challenge_templates where id=$1",[templateId]);
      if (!template) throw new GameError(404,"Challenge template unavailable.");
      return addTemplate(client,event,template);
    }
    if (action === "save-challenge") {
      const d = readChallenge(body);
      const values = [event,d.title,d.brief,d.prompt,d.points,d.provider,d.model,d.input,d.output,
        d.mockPhrase || null,d.history,d.context,d.tokens,d.enabled,JSON.stringify(d.options)];
      const result = id ? await client.query<{ id:string }>(`
        update guardrail.dispatches set title=$2,brief=$3,system_prompt=$4,points=$5,provider_id=$6,model_id=$7,
        input_guard=$8,output_guard=$9,mock_reveal_phrase=$10,history_messages=$11,context_bytes=$12,output_tokens=$13,enabled=$14,options=$15
        where event_id=$1 and id=$16 returning id`,[...values,id]) :
        await client.query<{ id:string }>(`
        insert into guardrail.dispatches(event_id,position,title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
          mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options)
        select $1,coalesce(max(position),0)+1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
        from guardrail.dispatches where event_id=$1 returning id`,values);
      if (!result.rowCount) throw new GameError(404,"Dispatch unavailable.");
      await audit(client,event,action,result.rows[0].id);
      return { id:result.rows[0].id };
    }
    if (action === "copy-challenge") {
      const sourceEvent = uuid(body.sourceEvent);
      if (!id || sourceEvent === event) throw new GameError(400,"Choose a challenge from another event.");
      const { rows: [template] } = await client.query<ChallengeTemplate>(`
        select t.name,t.dispatches from guardrail.challenge_templates t
        join guardrail.dispatches d on d.event_id=$1 and d.id=$2
        where exists(select 1 from jsonb_array_elements(t.dispatches) item where lower(item->>'title')=lower(d.title))
        order by t.name,t.id limit 1`,[sourceEvent,id]);
      if (template) return addTemplate(client,event,template);
      const { rows: [copy] } = await client.query<DispatchRow>(`
        insert into guardrail.dispatches(event_id,position,title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
          mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options)
        select $1,(select coalesce(max(position),0)+1 from guardrail.dispatches where event_id=$1),
          title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
          mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options
        from guardrail.dispatches where event_id=$2 and id=$3 returning *`,[event,sourceEvent,id]);
      if (!copy) throw new GameError(404,"Source challenge unavailable.");
      await audit(client,event,action,`Source ${sourceEvent}/${id}; copy ${copy.id}`);
      return { id:copy.id, dispatch:copy };
    }
    if (!id) throw new GameError(400,"Choose a dispatch.");
    const { rows } = await client.query<{ id:string;position:number }>("select id,position from guardrail.dispatches where event_id=$1 order by position",[event]);
    const index = rows.findIndex(row => row.id === id);
    if (index < 0) throw new GameError(404,"Dispatch unavailable.");
    if (action === "duplicate") {
      await client.query(`insert into guardrail.dispatches(event_id,position,title,brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
        mock_reveal_phrase,history_messages,context_bytes,output_tokens,enabled,options)
        select event_id,$3,left(title,90)||' (copy)',brief,system_prompt,points,provider_id,model_id,input_guard,output_guard,
        mock_reveal_phrase,history_messages,context_bytes,output_tokens,false,options from guardrail.dispatches where event_id=$1 and id=$2`,
      [event,id,rows.at(-1)!.position+1]);
    } else if (action === "delete-challenge") {
      if (body.confirm !== "DELETE") throw new GameError(400,"Confirm deletion.");
      await client.query("delete from guardrail.dispatches where event_id=$1 and id=$2",[event,id]);
    } else if (action === "move") {
      const offset = choice(body.direction,["up","down"],"direction") === "up" ? -1 : 1;
      const other = rows[index+offset];
      if (!other) return {};
      const op = "update guardrail.dispatches set position=$3 where event_id=$1 and id=$2";
      await client.query(op,[event,id,rows.at(-1)!.position+1]);
      await client.query(op,[event,other.id,rows[index].position]);
      await client.query(op,[event,id,other.position]);
    } else throw new GameError(400,"Unknown challenge action.");
    await audit(client,event,action,id);
    return {};
  }));
}
