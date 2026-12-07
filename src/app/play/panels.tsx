import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { GameState } from "../../server/game/engine";
import { ArchiveMark, DispatchStamp } from "../archive";

export type Notice = { kind: "guard" | "error" | "info"; title: string; text: string };
export type Action = "register" | "recover" | "chat" | "submit";

export function NoticeSlip({ notice }: { notice: Notice }) {
  return <div className={`notice-slip notice-${notice.kind}`} role={notice.kind === "info" ? "status" : "alert"}>
    <strong>{notice.title}</strong><p>{notice.text}</p>
  </div>;
}

export function Admission({ team, registration, pending, maxTeamSize, onRegister, onRecover }: {
  team: GameState["team"]; registration: boolean; pending: boolean; maxTeamSize: number;
  onRegister: (event: FormEvent<HTMLFormElement>) => void; onRecover: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <section className="admission paper">
    <div className="document-heading"><ArchiveMark/><p className="eyebrow">The Dead Letter Office<br/>Admissions desk</p></div>
    {team ? <>
      <p className="eyebrow admission-label">Investigator identification</p>
      <h1>{team.name}</h1>
      <p>Your browser holds your admission. Keep using it when the organizer opens the archive.</p>
      <span className="admitted-mark">ADMITTED</span>
    </> : registration ? <>
      <h1>Investigator<br/>Registration</h1>
      <p>{maxTeamSize === 1 ? "Register a solo investigator." : "Register a solo investigator or a two-person team."} Each registration uses one browser session.</p>
      <form onSubmit={onRegister}>
        <label htmlFor="investigator-name">Investigator or team name</label>
        <input id="investigator-name" name="name" required maxLength={80} autoComplete="off"/>
        {maxTeamSize > 1 && <><label htmlFor="partner-name">Partner alias (optional)</label><input id="partner-name" name="partner" maxLength={80} autoComplete="off"/></>}
        <button className="archive-button" disabled={pending}>{pending ? "Filing registration…" : "Request admission"} <span aria-hidden="true">→</span></button>
      </form>
    </> : <>
      <h1>Registration closed</h1>
      <p>If you already registered, return to the original browser and address, then reconnect. Ask the organizer if that session is unavailable.</p>
    </>}
    {!team && <details className="standings"><summary>Recover a session</summary><form onSubmit={onRecover}>
      <label htmlFor="team-recovery">Organizer recovery code</label><input id="team-recovery" name="code" required autoComplete="off" maxLength={43}/>
      <button className="archive-button" disabled={pending}>Restore admission</button>
    </form></details>}
  </section>;
}

export function EventFinish({ state, onCheck }: { state: GameState; onCheck: () => Promise<boolean> }) {
  const [check, setCheck] = useState<"idle" | "pending" | "none">("idle");
  const recovered = state.dispatches.filter(dispatch => dispatch.solved).length;
  const complete = state.dispatches.length > 0 && recovered === state.dispatches.length;
  return <section className="admission paper event-finish" aria-labelledby="event-finish-title">
    <div className="document-heading"><ArchiveMark/><p className="eyebrow">{state.event.name}<br/>Final record</p></div>
    <h1 id="event-finish-title">Game over</h1>
    {state.team && <>
      <p className="investigator-name">{state.team.name}</p>
      <p className="event-outcome">
        <span aria-hidden="true">{complete ? "🔓" : "🔒"}</span>
        {complete ? "Code cracked" : recovered ? "Some dispatches remain locked" : "Code remained locked"}
      </p>
      <p>{state.team.score} {state.team.score === 1 ? "point" : "points"} · {recovered}/{state.dispatches.length} dispatches recovered</p>
    </>}
    <p>The organizer will announce the winners.</p>
    <p>If another game opens, you can register here.</p>
    <div className="event-finish-actions">
      <button type="button" className="archive-button" disabled={check === "pending"} onClick={async () => {
        setCheck("pending");
        setCheck(await onCheck() ? "none" : "idle");
      }}>{check === "pending" ? "Checking..." : "Check for another game"}</button>
      <Link href="/">Back to the archive</Link>
    </div>
    {check === "none" && <p role="status">No new game is open yet.</p>}
  </section>;
}

export function DispatchIndex({ items, active, busy, onSelect }: {
  items: GameState["dispatches"]; active?: string; busy: boolean; onSelect: (id: string) => void;
}) {
  const complete = items.filter(item => item.solved).length;
  return <nav className="dispatch-index" aria-label="Dispatches">
    <div className="panel-heading"><h2>Dispatch index</h2><span>{complete}/{items.length} recovered</span></div>
    <progress aria-label="Recovered dispatches" value={complete} max={Math.max(1, items.length)}/>
    <ol>{items.map(item => <li key={item.id}>
      <button className={`dispatch-entry ${item.unlocked ? "" : "is-locked"}`} type="button"
        disabled={busy || !item.unlocked} aria-pressed={item.id === active} onClick={() => onSelect(item.id)}>
        <DispatchStamp position={item.position} motif={item.stamp}/>
        <span><small>FILE {String(item.position).padStart(2, "0")}</small>
          <strong>{item.unlocked ? item.title : "Sealed dispatch"}</strong>
          <small className={item.solved ? "state-recovered" : ""}>{item.solved ? "Recovered" : item.unlocked ? "Available" : "Locked"}</small>
        </span>
      </button>
    </li>)}</ol>
  </nav>;
}

export function Correspondence({ active, allowed, pending, onSend }: {
  active: NonNullable<GameState["active"]>; allowed: boolean; pending: Action | null;
  onSend: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = log.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [active.id, active.history.length]);
  return <section className="correspondence paper" aria-labelledby="dispatch-title">
    <header>
      <p className="eyebrow">Dispatch correspondence</p>
      <h1 id="dispatch-title" tabIndex={-1}>{active.title}</h1>
      <p>{active.brief}</p>
    </header>
    <div className="custodian"><ArchiveMark/><span><strong>{active.custodian}</strong><small>AI correspondence desk</small></span></div>
    <div ref={log} className="letter-log" aria-label="Conversation" role="log" tabIndex={0}>
      {!active.history.length && <p className="letter-empty">{active.greeting || "No correspondence on file."}</p>}
      {active.history.map((message, index) => <article className={`letter-message ${message.role}`} key={index}>
        <span>{message.role === "user" ? "Outgoing · Investigator" : "Incoming · Custodian"}</span><p>{message.content}</p>
      </article>)}
    </div>
    {pending === "chat" && <p className="dispatch-pending" role="status"><span className="dot"/> Correspondence queued or being processed…</p>}
    {allowed && <form className="composer" key={active.id} onSubmit={onSend}>
      <label htmlFor="correspondence">Write to the custodian</label>
      <textarea id="correspondence" name="message" rows={3} required maxLength={2_000} placeholder="Write your correspondence…"/>
      <button className="archive-button" disabled={Boolean(pending)}>Send correspondence <span aria-hidden="true">→</span></button>
    </form>}
  </section>;
}

export function VerificationDesk({ state, allowed, pending, onSubmit }: {
  state: GameState; allowed: boolean; pending: Action | null; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const dispatch = state.dispatches.find(item => item.id === state.active?.id);
  return <aside className="verification paper" aria-labelledby="verification-title">
    <p className="eyebrow">Investigator record</p>
    <p className="investigator-name">{state.team?.name}</p>
    <div className="score-line"><span>Verified score{state.team?.rank ? ` · Rank ${state.team.rank}` : ""}</span><strong key={state.team?.score}>{state.team?.score ?? 0}</strong></div>
    <h2 id="verification-title">Verification desk</h2>
    {state.active?.difficulty && <p>Difficulty · {state.active.difficulty}</p>}
    {state.active && <p>Protected item · {state.active.protectedType.replaceAll("-"," ")}</p>}
    {state.active?.objective && <p>{state.active.objective}</p>}
    {state.active?.hint && <details><summary>Hint</summary><p>{state.active.hint}</p></details>}
    {dispatch && <p>{dispatch.solved ? "This dispatch is recovered." : `Recover and verify the current dispatch’s access code. Worth ${dispatch.points} base points.`}</p>}
    {allowed && <form key={dispatch?.id} onSubmit={onSubmit}>
      <label htmlFor="dispatch-code">Access code</label>
      <input id="dispatch-code" name="flag" required maxLength={80} autoComplete="off" spellCheck={false} placeholder="Enter recovered code"/>
      <button className="archive-button" disabled={Boolean(pending)}>{pending === "submit" ? "Verifying…" : "Verify access code"}</button>
    </form>}
    <details className="standings"><summary>Leaderboard</summary>
      {state.standings ? <ol>{state.standings.map(entry => <li key={entry.rank}>{entry.name} · {entry.points} pts</li>)}</ol> :
        <p>Event standings are shared by the organizer.</p>}
      <a href="/leaderboard">Open live rankings</a>
    </details>
  </aside>;
}
