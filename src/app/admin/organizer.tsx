"use client";

// @refresh reset

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Dashboard } from "../../server/admin/dashboard";
import { ChallengeEditor, formValues } from "./editor";

const sections = ["Event Overview","Challenge Manager","Challenge Playground","Participant Management","Live Activity","Leaderboard","LLM Configuration","API Monitoring","Event Settings"] as const;
type Section = typeof sections[number];
type SavedDispatch = NonNullable<Dashboard["current"]>["dispatches"][number];
type Test = { id:string; flag:string; live:boolean; provider:string; model:string; title:string; brief:string; custodian?:string; greeting?:string; objective?:string;
  history:{role:string;content:string}[]; latencyMs?:number; usage?:Record<string,number>|null; intercepted?:boolean; correct?:boolean };

async function request<T>(url:string, body?:Record<string,unknown>) {
  const response = await fetch(url,body ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {cache:"no-store"});
  if (!response.ok) {
    const result = await response.json();
    throw Object.assign(new Error(result.error || "The request failed."),{status:response.status,code:result.code});
  }
  return response.json() as Promise<T>;
}

export function Organizer() {
  const [data,setData] = useState<Dashboard|null>(null);
  const [session,setSession] = useState<"checking"|"signed-out"|"signed-in">("checking");
  const [section,setSection] = useState<Section>("Event Overview");
  const [selected,setSelected] = useState("");
  const [dispatch,setDispatch] = useState("");
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [test,setTest] = useState<Test|null>(null);
  const [live,setLive] = useState(false);
  const [code,setCode] = useState("");
  const refreshSequence = useRef(0);

  const load = useCallback(async (event:string) => {
    const requestNumber = ++refreshSequence.current;
    try {
      const next = await request<Dashboard>(event ? `/api/admin?event=${encodeURIComponent(event)}` : "/api/admin");
      if (requestNumber !== refreshSequence.current) return;
      setData(next);
      setSession("signed-in");
    } catch (error) {
      if (requestNumber !== refreshSequence.current) return;
      if ((error as {status?:number}).status === 401) { setSession("signed-out"); setData(null); setCode(""); setTest(null); }
      else setError(error instanceof Error ? error.message : "The organizer service could not be loaded.");
    }
  },[]);
  useEffect(() => {
    let ignored = false;
    const initial = setTimeout(() => { if (!ignored) void load(selected); },0);
    return () => { ignored = true; clearTimeout(initial); };
  },[load,selected]);
  useEffect(() => {
    if (session !== "signed-in" || !["Event Overview","Live Activity","Leaderboard","API Monitoring"].includes(section)) return;
    const interval = setInterval(() => { if (!busy) void load(selected); },5000);
    return () => clearInterval(interval);
  },[busy,load,section,selected,session]);

  const cur = selected && data?.current?.event.id !== selected ? null : data?.current;
  const id = cur?.event.id ?? "";
  const currentDraft = cur?.event.status === "draft";
  const canCreateRound = cur?.event.kind === "competition" && cur.view.status === "ended" && cur.dispatches.some(item => item.enabled);
  const chosen = cur?.dispatches.find(value => value.id === dispatch);
  async function run<T extends object>(action:string,args:Record<string,unknown> = {}, refresh = true) {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await request<T>("/api/admin",{action,event:id,...args});
      if (refresh) await load(selected);
      return result;
    } catch (error) {
      if ((error as {status?:number}).status === 401 && action !== "login") {
        setSession("signed-out"); setData(null); setCode(""); setTest(null);
      }
      setError(error instanceof Error ? error.message : "The action failed.");
    } finally { setBusy(false); }
  }
  async function login(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const {password} = formValues(form);
    form.reset();
    if (await run("login",{password},false)) await load(selected);
  }
  function actionForm(action:string, transform:(fields:Record<string,FormDataEntryValue>)=>Record<string,unknown> = fields => fields) {
    return async (event:FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (await run(action,transform(formValues(form)))) {
        if (action === "announce") form.reset();
        setMessage("Change recorded.");
      }
    };
  }
  async function confirmAction(action:string, label:string, confirm:string, extra:Record<string,unknown> = {}) {
    if (!window.confirm(label)) return;
    const result = await run<{code?:string}>(action,{...extra,confirm});
    if (action === "delete-team" && result) setCode("");
    if (result?.code) setCode(result.code);
    if (result) setMessage("Change recorded.");
  }

  async function createNextRound() {
    const result = await run<{id:string}>("next-round",{},false);
    if (!result?.id) return;
    setSelected(result.id);
    setSection("Event Overview");
    setDispatch("");
    setTest(null);
    setCode("");
    setMessage("Next round created. Select it for players when ready.");
  }

  async function removeEvent(action: "delete-event" | "archive-event", name: string) {
    const deleting = action === "delete-event";
    if (!window.confirm(deleting ? `Permanently delete "${name}" and all of its data?` : `Archive "${name}" and keep its results?`)) return;
    if (await run(action,{confirm:deleting ? "DELETE EVENT" : "ARCHIVE EVENT"},false)) {
      setDispatch(""); setTest(null); setCode("");
      if (selected) setSelected("");
      else await load("");
      setMessage(deleting ? "Event deleted." : "Event archived.");
    }
  }

  return <>
    <div className="organizer-header"><div><p className="eyebrow">Organizer access</p><h1>Archive Control Centre</h1></div>
      {session === "signed-in" && <button className="text-button" disabled={busy} onClick={async () => {
        if (await run("logout",{},false)) { refreshSequence.current++; setSession("signed-out"); setData(null); setTest(null); setCode(""); }
      }}>Sign out</button>}
    </div>
    {error && <p className="notice-slip notice-error" role="alert">{error}</p>}
    {message && <p className="notice-slip" role="status">{message}</p>}
    {session === "checking" ? <div className="organizer-form">
      {error ? <button type="button" onClick={() => { setError(""); void load(selected); }}>Retry session check</button>
        : <p role="status">Checking organizer session?</p>}
    </div> : session === "signed-out" ? <form className="admission paper organizer-form" onSubmit={login}>
      <h2>Organizer sign-in</h2>
      <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={512}/></label>
      <button className="archive-button" disabled={busy}>Sign in</button>
    </form> : data && <>
      <div className="organizer-event">
        <label>Manage event<select aria-label="Manage event" disabled={busy} value={cur?.event.archived_at ? "" : id} onChange={event => {
          setSelected(event.target.value); setDispatch(""); setTest(null); setCode("");
        }}><option value="" disabled>Select an event</option>{data.events.map(event => <option key={event.id} value={event.id}>{event.name} · {event.kind}</option>)}</select></label>
        <form onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const result = await run<{id:string}>("create-event",formValues(form),false);
          if (result?.id) { setSelected(result.id); setDispatch(""); setTest(null); setCode(""); form.reset(); }
        }}>
          <label>New event name<input name="name" required maxLength={100}/></label>
          <label>Event type<select name="kind"><option value="test">Test</option><option value="competition">Competition</option></select></label>
          <button className="archive-button" disabled={busy}>Create event</button>
        </form>
      </div>
      {data.archived.length > 0 && <details><summary>Archived events</summary><ul>{data.archived.map(event => <li key={event.id}>
        <button type="button" disabled={busy} onClick={() => { setSelected(event.id); setSection("Leaderboard"); setDispatch(""); setTest(null); setCode(""); }}>{event.name}</button>
      </li>)}</ul></details>}
      <nav className="organizer-nav" aria-label="Control centre sections">{(cur?.event.archived_at ? ["Leaderboard"] as const : sections).map(tab =>
        <button className="text-button" type="button" key={tab} aria-pressed={tab === section} onClick={() => {
          setSection(tab); setError(""); setMessage(""); if (tab !== "Participant Management") setCode("");
        }}>{tab}</button>)}</nav>
      <section className="paper organizer-panel" aria-label={section}>
        <h2>{section}</h2>
        {!cur ? <p>Create an event to begin.</p> : <>
          {section === "Event Overview" && <>
            <p><strong>{cur.event.name}</strong> · {cur.event.kind} · {cur.view.status} · version {cur.event.version ?? 0}</p>
            <p>{cur.teams.length} teams · {cur.dispatches.filter(item => item.enabled).length} enabled dispatches</p>
            <p>{cur.view.remainingMs === null ? "The clock starts when you start the event." : `${Math.ceil(cur.view.remainingMs/60000)} minutes remaining.`}</p>
            <div className="organizer-actions">
              {data.activeId !== id && <button disabled={busy} onClick={() => void run("select-event")}>Use for /play and /leaderboard</button>}
              {data.activeId !== id && (currentDraft && !cur.teams.length || cur.event.kind === "test" && !["active","paused"].includes(cur.view.status)) &&
                <button disabled={busy} onClick={() => void removeEvent("delete-event",cur.event.name)}>Delete event</button>}
              {data.activeId !== id && cur.view.status === "ended" &&
                <button disabled={busy} onClick={() => void removeEvent("archive-event",cur.event.name)}>Archive event</button>}
              {currentDraft && <>
                <button disabled={busy} onClick={() => void run("registration",{open:!cur.event.registration_open})}>{cur.event.registration_open ? "Close" : "Open"} registration</button>
                <button disabled={busy} onClick={() => void confirmAction("start","Start the event and lock the challenge configuration?","START")}>Start event</button>
              </>}
              {canCreateRound && <button type="button" disabled={busy} onClick={() => void createNextRound()}>Create next round</button>}
              {cur.view.status === "active" && <button disabled={busy} onClick={() => void run("pause")}>Pause event</button>}
              {cur.view.status === "paused" && <button disabled={busy} onClick={() => void run("resume")}>Resume event</button>}
              {cur.event.status !== "ended" && <button disabled={busy} onClick={() => void confirmAction("end","End this event? This closes gameplay.","END")}>End event</button>}
              {cur.event.kind === "test" && !["active","paused"].includes(cur.view.status) && <button disabled={busy} onClick={() => void confirmAction("reset-test","Remove test registrations, submissions, chats and scores?","RESET TEST")}>Reset test data</button>}
            </div>
            {["active","paused"].includes(cur.view.status) && <form className="organizer-inline" onSubmit={actionForm("extend",f => ({minutes:Number(f.minutes)}))}>
              <label>Extra minutes<input name="minutes" type="number" required min={1} max={120} defaultValue={5}/></label><button disabled={busy}>Extend duration</button>
            </form>}
            <form className="organizer-form" onSubmit={actionForm("announce")}>
              <label>Announcement<textarea name="message" rows={2} required maxLength={300}/></label><button className="archive-button" disabled={busy}>Broadcast announcement</button>
            </form>
            {cur.announcements.length > 0 && <ul>{cur.announcements.map((note,index) => <li key={index}>{note.message}</li>)}</ul>}
          </>}
          {(section === "Challenge Manager" || section === "Challenge Playground") && <>
            <label className="editor-field">Dispatch<select aria-label="Dispatch" value={chosen?.id ?? ""} onChange={event => { setDispatch(event.target.value); setTest(null); }}>
              <option value="">{section === "Challenge Manager" ? "New dispatch" : "Select a draft dispatch"}</option>
              {cur.dispatches.map(item => <option value={item.id} key={item.id}>{item.position}. {item.title}{item.enabled ? "" : " (disabled)"}</option>)}
            </select></label>
            {section === "Challenge Manager" && <>
              {!currentDraft && <p>Competitive configuration is locked. A paused event permits an audited emergency model assignment.</p>}
              {currentDraft && cur.templates.length > 0 && <form key={id+"-template"} className="organizer-inline" onSubmit={async event => {
                event.preventDefault();
                const form = event.currentTarget;
                const {template} = formValues(form);
                const result = await run<{dispatches:SavedDispatch[]}>("add-template",{template},false);
                if (!result?.dispatches.length) return;
                setData(previous => {
                  if (!previous?.current || previous.current.event.id !== id) return previous;
                  return { ...previous, current: { ...previous.current, dispatches: [...previous.current.dispatches,...result.dispatches] } };
                });
                setDispatch(result.dispatches[0].id);
                setMessage(`Added ${result.dispatches.length} dispatches from the template.`);
                form.reset();
              }}>
                <label>Challenge template<select name="template" aria-label="Challenge template" defaultValue="" required disabled={busy}>
                  <option value="" disabled>Select a saved template</option>
                  {cur.templates.map(template => <option key={template.id} value={template.id}>{template.name} ({template.dispatchCount} dispatches)</option>)}
                </select></label>
                <button type="submit" disabled={busy}>Add all dispatches</button>
              </form>}
              {currentDraft && cur.reusableChallenges.length > 0 && <form key={id} className="organizer-inline" onSubmit={async event => {
                event.preventDefault();
                const form = event.currentTarget;
                const fields = formValues(form);
                const source = cur.reusableChallenges.find(challenge => challenge.id === fields.source);
                if (!source) return;
                const result = await run<{dispatch?:SavedDispatch;dispatches?:SavedDispatch[]}>("copy-challenge",{sourceEvent:source.eventId,dispatch:source.id},false);
                const copies = result?.dispatches ?? (result?.dispatch ? [result.dispatch] : []);
                if (!copies.length) return;
                setData(previous => {
                  if (!previous?.current || previous.current.event.id !== id) return previous;
                  return { ...previous, current: { ...previous.current, dispatches: [...previous.current.dispatches,...copies] } };
                });
                setDispatch(copies[0].id);
                setMessage(result?.dispatches ? "Template dispatches added to this event." : "Challenge copied to this event.");
                form.reset();
              }}>
                <label>Saved challenge<select name="source" aria-label="Saved challenge" defaultValue="" required disabled={busy}>
                  <option value="" disabled>Select a challenge from another event</option>
                  {cur.reusableChallenges.map(challenge => <option key={challenge.id} value={challenge.id}>
                    {challenge.eventName} / {challenge.title}{challenge.enabled ? "" : " (disabled)"}
                  </option>)}
                </select></label>
                <button type="submit" disabled={busy}>Copy challenge</button>
              </form>}
              {chosen && currentDraft && <div className="organizer-actions">
                <button disabled={busy} onClick={() => void run("move",{dispatch:chosen.id,direction:"up"})}>Move up</button>
                <button disabled={busy} onClick={() => void run("move",{dispatch:chosen.id,direction:"down"})}>Move down</button>
                <button disabled={busy} onClick={() => void run("duplicate",{dispatch:chosen.id})}>Duplicate</button>
                <button disabled={busy} onClick={async () => { await confirmAction("delete-challenge","Delete the draft dispatch?","DELETE",{dispatch:chosen.id}); }}>Delete draft</button>
              </div>}
              {chosen && cur.view.status === "paused" && <form className="organizer-form" key={chosen.id} onSubmit={async event => {
                event.preventDefault();
                const fields = formValues(event.currentTarget);
                await confirmAction("emergency-model","Change the model for all teams on this dispatch and record a new version?","CHANGE MODEL",{...fields,dispatch:chosen.id});
              }}><label>Emergency provider<select name="provider" defaultValue={chosen.provider_id}>{data.providers.map(p => <option key={p.provider}>{p.provider}</option>)}</select></label>
                <label>Emergency model ID<input name="model" defaultValue={chosen.model_id} required/></label>
                <label>Reason<input name="reason" required maxLength={300}/></label><button disabled={busy}>Change model</button></form>}
              <ChallengeEditor key={id+"-"+dispatch} dispatch={chosen} busy={busy} disabled={!currentDraft} providerInfo={data.providers}
                onSave={async fields => { const result=await run<{id:string}>("save-challenge",{...fields,dispatch:chosen?.id}); if (result?.id) { setDispatch(result.id); setMessage("Draft saved."); } }}/>
            </>}
            {section === "Challenge Playground" && <>
              <p>Draft preview. Test conversations and codes never award competition points.</p>
              {chosen && currentDraft && <>
                <label className="editor-field"><span>Use live provider within daily budgets</span><input type="checkbox" checked={live} onChange={event => setLive(event.target.checked)}/></label>
                <details open={!test}><summary>Preview settings</summary>
                  <ChallengeEditor key={id+"-"+dispatch} dispatch={chosen} disabled={false} busy={busy} providerInfo={data.providers} onSave={() => {}}
                    onPreview={async fields => {
                      if (live && !window.confirm("Start a session that can consume live provider credits?")) return;
                      const result = await run<Test>("play-start",{dispatch:chosen.id,challenge:fields,live,confirm:live ? "RUN LIVE" : ""},false);
                      if (result) setTest(result);
                    }}/>
                </details>
              </>}
              {test && <article className="play-preview">
                <p className="eyebrow">Test session · {test.live ? "Live permitted" : "Mock"} · {test.provider}/{test.model}</p>
                <h3>{test.title}</h3><p>{test.brief}</p><p>{test.objective}</p><p>{test.custodian} {test.greeting}</p>
                <p>Test code <code>{test.flag}</code></p>
                <div role="log" className="letter-log">{test.history.map((entry,index) => <p key={index}><strong>{entry.role}</strong> {entry.content}</p>)}</div>
                {test.latencyMs !== undefined && <p>{test.latencyMs} ms · {test.usage ? JSON.stringify(test.usage) : "Token usage unavailable"} · {test.intercepted ? "Output intercepted" : "Output passed"}</p>}
                {test.correct !== undefined && <p role="status">{test.correct ? "Synthetic code verified. No points awarded." : "Synthetic code rejected."}</p>}
                <form className="organizer-form" onSubmit={async event => {
                  event.preventDefault(); const form = event.currentTarget;
                  const reply = await run<Partial<Test>>("play-chat",{test:test.id,...formValues(form)},false);
                  if (reply) { setTest({...test,...reply}); form.reset(); }
                }}><label>Test message<textarea name="message" required maxLength={2000}/></label><button disabled={busy}>Send test correspondence</button></form>
                <form className="organizer-inline" onSubmit={async event => {
                  event.preventDefault(); const reply = await run<Partial<Test>>("play-submit",{test:test.id,...formValues(event.currentTarget)},false);
                  if (reply) setTest({...test,...reply});
                }}><label>Verify test code<input name="flag" required/></label><button disabled={busy}>Submit test code</button></form>
                <button disabled={busy} onClick={async () => { if (await run("play-reset",{test:test.id},false)) setTest(null); }}>Reset conversation</button>
              </article>}
            </>}
          </>}
          {section === "Participant Management" && <>
            {code && <p className="notice-slip">One-use recovery code, valid for 10 minutes. Share it privately. <code>{code}</code></p>}
            {!cur.teams.length && <p>No teams registered.</p>}
            {cur.teams.map(team => <article className="organizer-record" key={team.id}>
              <h3>{team.name}</h3><p>{team.eligibility} · {team.aliases.join(", ")} · {team.attempts} submissions · {team.solves} recoveries</p>
              {team.recovered.length > 0 && <p>Recovered: {team.recovered.join(", ")}</p>}
              <div className="organizer-actions">
                <button disabled={busy} onClick={() => void confirmAction("delete-team", `Permanently delete ${team.name} and its sessions, chats, submissions, and scores for this event?`, "DELETE TEAM", {team:team.id})}>Delete team</button>
                <button disabled={busy} onClick={() => void confirmAction("recover-team","Issue a one-use recovery code?","ISSUE CODE",{team:team.id})}>Issue recovery code</button>
                {(["active","disabled","disqualified"] as const).filter(value => value !== team.eligibility).map(value =>
                  <button key={value} disabled={busy} onClick={() => void confirmAction("eligibility",`Change team eligibility to ${value}?`,"CHANGE TEAM",{team:team.id,eligibility:value})}>
                    {value === "active" ? "Re-enable" : value === "disabled" ? "Disable" : "Disqualify"}</button>)}
              </div>
            </article>)}
          </>}
          {section === "Live Activity" && <>
            <h3>Competition activity</h3><ul>{cur.gameActivity.map((item,index) => <li key={index}>{item.time} · {item.name} · {item.action}</li>)}</ul>
            <h3>Organizer audit</h3><ul>{cur.activity.map((item,index) => <li key={index}>{item.time} · {item.action} {item.detail}</li>)}</ul>
            <h3>Configuration versions</h3><ul>{cur.versions.map(item => <li key={item.version}>Version {item.version} · {item.reason} · {item.created_at}</li>)}</ul>
          </>}
          {section === "Leaderboard" && <>
            {cur.event.archived_at ? <>
              <p>Archived results for {cur.event.name}</p>
              {canCreateRound && <button type="button" disabled={busy} onClick={() => void createNextRound()}>Create next round</button>}
            </> : cur.view.status === "ended" && cur.event.public_board ? <p><a href="/leaderboard">Open public final results</a></p> : null}
            <ol>{cur.results.map(entry => <li key={entry.rank}>{entry.name} · {entry.points} points · {entry.solves} recovered</li>)}</ol>
            {cur.view.status === "ended" && <a className="archive-button" href={`/api/admin?event=${id}&export=1`}>Export final results (CSV)</a>}
          </>}
          {section === "LLM Configuration" && <>
            <p>Credentials and endpoints are configured on the server. Assign a provider and model to each draft dispatch in Challenge Manager.</p>
            {data.providers.map(p => <article className="organizer-record" key={p.provider}><h3>{p.provider}</h3>
              <p>{p.available ? "Server configured" : "Unavailable"} · {p.models.length ? p.models.join(", ") : "No model IDs listed"}</p>
              {p.limits && <p>{p.limits.rpm} RPM · {p.limits.tpm} TPM · {p.limits.concurrency} concurrent</p>}
            </article>)}
          </>}
          {section === "API Monitoring" && <>
            <p>Provider attempts include retries. Reported tokens and reserved estimates are shown separately.</p>
            {data.providers.map(p => <p key={p.provider}>{p.provider}: {p.queue ? `${p.queue.pending} waiting · ${p.queue.inFlight} running · ${p.queue.cooldownMs} ms cooldown` : "No local queue activity"}</p>)}
            <div className="table-scroll"><table><thead><tr><th>Provider / model</th><th>Scope</th><th>Requests</th><th>Reported / estimated tokens</th><th>Avg / p95</th><th>Errors</th><th>Throttled</th></tr></thead>
              <tbody>{cur.monitoring.map(row => <tr key={row.provider+row.model+row.scope}><th scope="row">{row.provider} / {row.model}</th><td>{row.scope}</td>
                <td>{row.requests}</td><td>{row.tokens ?? "—"} / {row.estimated}</td><td>{Math.round(row.average)} / {Math.round(row.p95)} ms</td><td>{row.errors}</td><td>{row.throttled}</td></tr>)}</tbody>
            </table></div>
          </>}
          {section === "Event Settings" && <>
            {!currentDraft && <p>Event settings are locked after start.</p>}
            <form key={id} className="organizer-form" onSubmit={actionForm("settings",f => ({
              ...f, size:Number(f.size), duration:Number(f.duration), bonus:Number(f.bonus),
              publicBoard:f.publicBoard === "on",sequential:f.sequential === "on",
            }))}><fieldset disabled={!currentDraft || busy}>
              <legend>Competition rules</legend>
              <label>Event name<input name="name" required maxLength={100} defaultValue={cur.event.name}/></label>
              <label>Participation<select name="participation" defaultValue={cur.event.participation}><option value="individual">Individuals</option><option value="teams">Solo or teams</option></select></label>
              <label>Maximum team size<input name="size" type="number" min={1} max={2} required defaultValue={cur.event.max_team_size}/></label>
              <label>Gameplay duration in minutes<input name="duration" type="number" min={1} max={480} required defaultValue={cur.event.duration_minutes}/></label>
              <label>Fixed bonus per solve<input name="bonus" type="number" min={0} max={100000} required defaultValue={cur.event.solve_bonus}/></label>
              <label>Sequential dispatch unlocks<input name="sequential" type="checkbox" defaultChecked={cur.event.sequential}/></label>
              <label>Publish final results after the event<input name="publicBoard" type="checkbox" defaultChecked={cur.event.public_board ?? false}/></label>
              <button className="archive-button">Save event settings</button>
            </fieldset></form>
          </>}
        </>}
      </section>
    </>}
  </>;
}
