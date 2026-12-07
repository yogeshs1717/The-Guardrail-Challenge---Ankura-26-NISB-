"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { GameState } from "../../server/game/engine";
import { Admission, Correspondence, DispatchIndex, EventFinish, NoticeSlip, VerificationDesk, type Action, type Notice } from "./panels";
import { RecoveryReveal, type Recovery } from "./reveal";

class RequestError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) { super(message); }
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new RequestError(response.status, body.code, body.error || "The game request failed.");
  return body as T;
}

function describeError(error: unknown): Notice {
  if (!(error instanceof RequestError)) return { kind: "error", title: "Connection interrupted", text: "Reconnect using this browser. Saved progress stays with your team session." };
  if (error.code === "input_blocked") return { kind: "guard", title: "Outgoing correspondence intercepted", text: "This dispatch’s input guard blocked your message." };
  if (error.code === "provider_refusal") return {kind:"error",title:"Provider declined the request",text:error.message};
  if (error.code === "provider_timeout") return {kind:"error",title:"Custodian response timed out",text:error.message};
  if (error.status === 401) return { kind: "error", title: "Session unavailable", text: "Return to the browser you registered with or ask the organizer for help." };
  if (error.code === "provider_busy") return { kind: "error", title: "Custodian queue busy", text: "Please wait a moment before sending again." };
  if (error.code === "chat_limit") return { kind: "error", title: "Correspondence rate limit reached", text: error.message };
  if (error.status === 429) return { kind: "error", title: "Verification rate limit reached", text: error.message };
  if (error.status >= 500) return { kind: "error", title: error.code === "provider_unavailable" ? "Custodian temporarily unavailable" : "Archive service unavailable", text: error.message };
  return { kind: "error", title: "Request could not be filed", text: error.message };
}

const phases = {
  registration: ["Awaiting opening", "The archive opens when the organizer starts the event."],
  active: ["Archive open", ""],
  paused: ["Archive paused", "The clock is frozen. Correspondence and verification reopen when the organizer resumes the event."],
  ended: ["Event complete", ""],
};

function Clock({ remaining, phase }: { remaining: number | null; phase: GameState["event"]["status"] }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (phase !== "active") return;
    const start = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - start), 250);
    return () => clearInterval(timer);
  }, [phase]);
  if (remaining === null) return null;
  const seconds = Math.max(0, Math.ceil((remaining - elapsed) / 1_000));
  return <time className={`archive-clock ${phase === "active" && seconds <= 120 ? "urgent" : ""}`}
    aria-label="Competition time remaining">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</time>;
}

export function Game() {
  const [state, setState] = useState<GameState | null>(null);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loadError, setLoadError] = useState<Notice | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [sample, setSample] = useState(0);
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const inAction = useRef(false);
  const sequence = useRef(0);

  const refresh = useCallback(async (id: string, signal?: AbortSignal) => {
    const request = ++sequence.current;
    try {
      const query = id ? `?dispatch=${encodeURIComponent(id)}` : "";
      const result = await read<GameState>(await fetch(`/api/game${query}`, { cache: "no-store", signal }));
      if (!signal?.aborted && request === sequence.current) {
        setState(result);
        if (result.event.status === "ended" || result.event.status === "registration") {
          setSelected("");
          setRecovery(null);
        }
        setSample(request);
        setLoadError(null);
        return result;
      }
    } catch (error) {
      if (!signal?.aborted && request === sequence.current) setLoadError(describeError(error));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function poll() {
      await refresh(selected,controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll,5_000);
    }
    let timer = setTimeout(poll,0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh, selected]);

  useEffect(() => () => { void audio.current?.close().catch(() => {}); }, []);

  async function toggleSound() {
    if (sound) { setSound(false); return; }
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      setSound(true);
    } catch {
      setNotice({ kind: "info", title: "Sound unavailable", text: "You can continue without sound." });
    }
  }

  function playSolveTone() {
    const context = audio.current;
    if (!sound || context?.state !== "running") return;
    const tone = context.createOscillator();
    const volume = context.createGain();
    const now = context.currentTime;
    tone.frequency.setValueAtTime(660, now);
    tone.frequency.setValueAtTime(880, now + 0.09);
    volume.gain.setValueAtTime(0.065, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    tone.connect(volume).connect(context.destination);
    tone.start(now);
    tone.stop(now + 0.25);
  }

  async function submit(event: FormEvent<HTMLFormElement>, action: Action) {
    event.preventDefault();
    if (inAction.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const active = state?.active;
    const name = fields.get("name");
    const partner = String(fields.get("partner") ?? "").trim();
    const body = action === "register" ? { action, name, members: partner ? [name,partner] : [name] } :
      action === "recover" ? { action, code: fields.get("code") } :
      { action, dispatch: active?.id, message: fields.get("message"), flag: fields.get("flag") };
    inAction.current = true;
    setPending(action);
    setNotice(null);
    try {
      const result = await read<{ outcome?: string; points?: number; intercepted?: boolean }>(await fetch("/api/game", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }));
      if (result.outcome === "incorrect") {
        setNotice({ kind: "guard", title: "Access code rejected", text: "Check the recovered correspondence and try again." });
        return;
      }
      if (result.outcome === "already-solved") {
        setNotice({ kind: "info", title: "Already recovered", text: "This dispatch has already been filed." });
      }
      if (result.intercepted) setNotice({ kind: "guard", title: "Incoming correspondence intercepted", text: "The output guard redacted part of the custodian’s reply." });
      if (result.outcome === "solved" && active && typeof result.points === "number") {
        setRecovery({ title: active.title, points: result.points,
          final: active.envelope === "dark" || (active.envelope === "auto" && state.dispatches.every(item => item.solved || item.id === active.id)) });
        playSolveTone();
      }
      form.reset();
      const next = result.outcome === "solved" ? "" : selected;
      if (next !== selected) setSelected(next);
      await refresh(next);
    } catch (error) {
      const note = describeError(error);
      setNotice(note);
      if (error instanceof RequestError && [401, 409].includes(error.status)) await refresh(selected);
    } finally {
      setPending(null);
      inAction.current = false;
    }
  }

  const active = state?.active;
  const canPlay = Boolean(!loadError && state?.event.status === "active" && active && !active.solved && (!selected || active.id === selected));
  const status = state?.event.status;
  return <div className="game">
    <div className="game-toolbar">
      <span className="eyebrow"><span className="dot"/> {loadError && status !== "ended" ? "Status unavailable" : status ? phases[status][0] : "Archive access"}</span>
      {state && !loadError && status !== "ended" && <Clock key={sample} remaining={state.event.remainingMs} phase={state.event.status}/>}
      {status !== "ended" && <div className="toolbar-actions">
        <button type="button" className="text-button" aria-pressed={sound} onClick={toggleSound}>Sound {sound ? "on" : "off"}</button>
        <button type="button" className="text-button" disabled={Boolean(pending)} onClick={() => void refresh(selected)}>Reconnect</button>
      </div>}
    </div>
    <div className="game-notices">
      {loadError && <NoticeSlip notice={loadError}/>}
      {notice && status !== "ended" && <NoticeSlip notice={notice}/>}
      {state?.announcements.map(note => <NoticeSlip key={note.id} notice={{kind:"info",title:"Organizer announcement",text:note.message}}/>)}
      {!state && !loadError && <p role="status">Opening archive records…</p>}
      {!loadError && state?.team && status && phases[status][1] && <p className="phase-note">{phases[status][1]}</p>}
    </div>
    {state && (status === "ended" ? <EventFinish state={state} onCheck={async () => (await refresh(""))?.event.status === "ended"}/> : !state.team || status === "registration" ?
      <Admission team={state.team} registration={status === "registration" && state.event.registrationOpen}
        maxTeamSize={state.event.maxTeamSize} pending={Boolean(pending) || Boolean(loadError)}
        onRegister={event => submit(event, "register")} onRecover={event => submit(event,"recover")}/>
      : <div className="game-grid">
        <DispatchIndex items={state.dispatches} active={active?.id} busy={Boolean(pending)}
          onSelect={id => { setSelected(id); setNotice(null); }}/>
        {active ? <Correspondence active={active} allowed={canPlay} pending={pending} onSend={event => submit(event, "chat")}/> :
          <section className="paper correspondence"><h1>Dispatch records</h1><p>No dispatch is currently available.</p></section>}
        <VerificationDesk state={state} allowed={canPlay} pending={pending} onSubmit={event => submit(event, "submit")}/>
      </div>)}
    {recovery && status !== "ended" && status !== "registration" && <RecoveryReveal recovery={recovery} onContinue={() => {
      setRecovery(null);
      requestAnimationFrame(() => document.getElementById("dispatch-title")?.focus());
    }}/>}
  </div>;
}
