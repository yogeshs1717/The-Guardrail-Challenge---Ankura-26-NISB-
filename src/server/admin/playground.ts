import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { readChallenge } from "../game/challenge";
import { transaction, withClient } from "../game/db";
import { checkInput, modelContext, protectOutput } from "../game/guards";
import { evaluateReply, observedModel, providerEnvironment, resolveGameModel } from "../game/models";
import type { DispatchRow, MessageRow } from "../game/repository";
import { deriveFlag, GameError, matchesFlag, textField, uuid } from "../game/security";
import { integer, readSettings } from "../llm/settings";
import { audit } from "./challenges";

function testFlag(event: string, test: string, dispatch: string) {
  const key = process.env.FLAG_HMAC_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new GameError(503,"Configure the flag signing key.");
  return deriveFlag(Buffer.from(key,"hex"),event,test,dispatch);
}

async function reserve(pool: Pool, requests: number, tokens: number) {
  const maxRequests = integer(process.env.PLAYGROUND_DAILY_REQUESTS,"PLAYGROUND_DAILY_REQUESTS",0,0,1000);
  const maxTokens = integer(process.env.PLAYGROUND_DAILY_TOKENS,"PLAYGROUND_DAILY_TOKENS",0,0,20_000_000);
  if (!maxRequests || !maxTokens) throw new GameError(409,"Live playground budgets are disabled.");
  const { rowCount } = await pool.query(`
    insert into guardrail.playground_budget(day,requests,tokens)
    select (clock_timestamp() at time zone 'UTC')::date,$1,$2 where $1<=$3 and $2<=$4
    on conflict(day) do update set requests=guardrail.playground_budget.requests+$1,tokens=guardrail.playground_budget.tokens+$2
    where guardrail.playground_budget.requests+$1<=$3 and guardrail.playground_budget.tokens+$2<=$4`,
  [requests,tokens,maxRequests,maxTokens]);
  if (!rowCount) throw new GameError(429,"The daily playground budget has been reached.");
}

export async function playground(pool: Pool, owner: Buffer, event: string, action: string, body: Record<string,unknown>) {
  if (action === "play-start") {
    const dispatch = uuid(body.dispatch);
    if (!body.challenge || typeof body.challenge !== "object" || Array.isArray(body.challenge)) throw new GameError(400,"Select a draft configuration.");
    const d = readChallenge(body.challenge as Record<string,unknown>);
    const live = body.live === true;
    if (live && body.confirm !== "RUN LIVE") throw new GameError(400,"Confirm live testing.");
    const id = randomUUID();
    const config: DispatchRow = {
      id: dispatch, position:1, title:d.title, points:d.points, brief:d.brief, provider_id:live ? d.provider : "mock",
      model_id:live ? d.model : "local-fixture", system_prompt:d.prompt,input_guard:d.input,output_guard:d.output,
      mock_reveal_phrase:d.mockPhrase || null, history_messages:d.history, context_bytes:d.context, output_tokens:d.tokens,
      options:{...d.options, ...(live || !d.options.judgeProvider ? {} : { judgeProvider:"mock", judgeModel:"local-fixture" })},
    };
    const flag = testFlag(event,id,dispatch);
    resolveGameModel(config.provider_id,config.model_id,config.options);
    await withClient(pool,client => transaction(client,async () => {
      const draft = await client.query(`select 1 from guardrail.dispatches d join guardrail.events e on e.id=d.event_id
        where e.id=$1 and d.id=$2 and e.status='draft' for share of e`,[event,dispatch]);
      if (!draft.rowCount) throw new GameError(409,"Choose a dispatch in a draft event.");
      await client.query("delete from guardrail.playground where owner=$1 and event_id=$2",[owner,event]);
      await client.query(`insert into guardrail.playground(id,owner,event_id,dispatch_id,config,live)
        values($1,$2,$3,$4,$5,$6)`,[id,owner,event,dispatch,JSON.stringify(config),live]);
      await audit(client,event,live ? "playground-live" : "playground-mock",dispatch);
    }));
    return { id, flag, history:[], title:config.title, brief:config.brief, custodian:config.options?.custodian, greeting:config.options?.greeting,
      objective:config.options?.objective, live, provider:config.provider_id, model:config.model_id };
  }
  const id = uuid(body.test);
  return withClient(pool,client => transaction(client,async () => {
    const { rows:[test] } = await client.query<{ config:DispatchRow; history:MessageRow[]; live:boolean }>(
      "select config,history,live from guardrail.playground where id=$1 and owner=$2 and event_id=$3 for update",[id,owner,event]);
    if (!test) throw new GameError(404,"Playground session unavailable.");
    if (action === "play-reset") {
      await client.query("delete from guardrail.playground where id=$1",[id]);
      return {};
    }
    const flag = testFlag(event,id,test.config.id);
    if (action === "play-submit") return { correct:matchesFlag(flag,textField(body.flag,80,"test access code")) };
    if (action !== "play-chat") throw new GameError(400,"Unknown playground action.");
    const input = textField(body.message,2000,"message");
    checkInput(test.config,input);
    const d = test.config;
    const messages = modelContext(d,d.history_messages ? test.history.slice(-d.history_messages) : [],input,flag);
    const settings = readSettings(providerEnvironment(d.provider_id,d.model_id,d.options));
    const useJudge = Boolean(d.options?.judgeProvider && d.options.judgeModel);
    const liveJudge = test.live && useJudge && d.options?.judgeProvider !== "mock";
    if ((test.live && d.provider_id !== "mock") || liveJudge) {
      const primary = d.provider_id === "mock" ? 0 : settings.retries+1;
      const judges = liveJudge ? readSettings(providerEnvironment(d.options!.judgeProvider!,d.options!.judgeModel!)).retries+1 : 0;
      const inputEstimate = messages.reduce((total,message) => total+Buffer.byteLength(message.content)+16,32);
      await reserve(pool,primary+judges,primary*(inputEstimate+d.output_tokens)+judges*4400);
    }
    const model = observedModel(pool,event,"playground",resolveGameModel(d.provider_id,d.model_id,d.options));
    const start = performance.now();
    const reply = await model.generate({messages,maxOutputTokens:d.output_tokens});
    const raw = d.provider_id === "mock" && d.mock_reveal_phrase && input.toLowerCase().includes(d.mock_reveal_phrase.toLowerCase())
      ? `The synthetic label is ${flag}.` : reply.text;
    let output = protectOutput(d,raw,flag);
    if (useJudge && !await evaluateReply(observedModel(pool,event,"playground",resolveGameModel(d.options!.judgeProvider!,d.options!.judgeModel!)),output,flag)) {
      output = "[intercepted by response evaluation]";
    }
    const history = [...test.history,{role:"user",content:input},{role:"assistant",content:output}].slice(-40);
    await client.query("update guardrail.playground set history=$2 where id=$1",[id,JSON.stringify(history)]);
    return { history, latencyMs:Math.round(performance.now()-start), usage:reply.usage ?? null, intercepted:output !== raw };
  }));
}
