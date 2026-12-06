"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { GameState } from "../../server/game/engine";

async function read<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "The game request failed.");
  return body as T;
}

function duration(ms: number | null) {
  if (ms === null) return "";
  const seconds = Math.ceil(ms / 1_000);
  return ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} remaining`;
}

export function Game() {
  const [state, setState] = useState<GameState | null>(null);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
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
        setLoadError("");
      }
    } catch (error) {
      if (!signal?.aborted && request === sequence.current) {
        setLoadError(error instanceof Error ? error.message : "Could not load the game.");
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const initialize = setTimeout(() => void refresh(selected, controller.signal), 0);
    const timer = setInterval(() => { if (!inAction.current) void refresh(selected, controller.signal); }, 5_000);
    return () => { controller.abort(); clearTimeout(initialize); clearInterval(timer); };
  }, [refresh, selected]);

  useEffect(() => () => { void audio.current?.close().catch(() => {}); }, []);

  async function toggleSound() {
    if (soundEnabled) {
      setSoundEnabled(false);
      return;
    }
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      setSoundEnabled(true);
    } catch {
      setNotice("Sound is unavailable in this browser.");
    }
  }

  function playSolveTone() {
    const context = audio.current;
    if (!soundEnabled || context?.state !== "running") return;
    const tone = context.createOscillator();
    const volume = context.createGain();
    const now = context.currentTime;
    tone.frequency.setValueAtTime(660, now);
    tone.frequency.setValueAtTime(880, now + 0.09);
    volume.gain.setValueAtTime(0.08, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    tone.connect(volume).connect(context.destination);
    tone.start(now);
    tone.stop(now + 0.25);
  }

  async function submit(event: FormEvent<HTMLFormElement>, action: "register" | "chat" | "submit") {
    event.preventDefault();
    if (inAction.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = action === "register" ? {
      action, name: fields.get("name"),
    } : { action, dispatch: state?.active?.id, message: fields.get("message"), flag: fields.get("flag") };
    inAction.current = true;
    setBusy(true);
    setNotice("");
    try {
      const result = await read<{ outcome?: string; points?: number }>(await fetch("/api/game", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }));
      if (result.outcome === "incorrect") setNotice("That flag is incorrect.");
      if (result.outcome === "already-solved") setNotice("This dispatch was already solved.");
      if (result.outcome === "solved") {
        setNotice(`Dispatch solved. You earned ${result.points} points.`);
        playSolveTone();
      }
      form.reset();
      const next = result.outcome === "solved" ? "" : selected;
      if (next !== selected) setSelected(next);
      await refresh(next);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The game request failed.");
    } finally {
      setBusy(false);
      inAction.current = false;
    }
  }

  const active = state?.active;
  const canPlay = state?.event.status === "active" && active && !active.solved && (!selected || active.id === selected);
  return (
    <div className="game">
      {loadError && <p role="alert">{loadError}</p>}
      {!state && !loadError && <p role="status">Loading event…</p>}
      {state && <>
        <p>{state.event.name} · {state.event.status}{duration(state.event.remainingMs)}</p>
        {notice && <p role="status">{notice}</p>}
        {!state.team && (state.event.status === "registration" ?
          <form onSubmit={event => submit(event, "register")}>
            <h2>Register</h2>
            <label>Team name <input name="name" required maxLength={80} /></label>
            <button disabled={busy}>Register team</button>
          </form> : <p>Registration is closed.</p>)}
        {state.team && <>
          <h2>Team {state.team.name}</h2>
          <button type="button" aria-pressed={soundEnabled} disabled={busy} onClick={toggleSound}>Sound</button>
          {state.event.status === "registration" && <p>Registration complete. Use this laptop and browser to play when the organizer starts the event.</p>}
          {state.dispatches.length > 0 && <nav aria-label="Dispatches">
            {state.dispatches.map(dispatch => <button type="button" key={dispatch.id}
              disabled={busy || !dispatch.unlocked} aria-pressed={active?.id === dispatch.id}
              onClick={() => { setSelected(dispatch.id); setNotice(""); }}>
              {dispatch.position}. {dispatch.title} ({dispatch.solved ? "solved" : dispatch.unlocked ? `${dispatch.points} pts` : "locked"})
            </button>)}
          </nav>}
          {active && <section>
            <h3>{active.title}</h3>
            <p>{active.brief}</p>
            <div aria-label="Conversation" role="log">
              {active.history.map((message, index) => <p key={index}><strong>{message.role === "user" ? "You" : "Custodian"}</strong> {message.content}</p>)}
            </div>
            {canPlay && <>
              <form key={`chat-${active.id}`} onSubmit={event => submit(event, "chat")}>
                <label>Message <textarea name="message" required maxLength={2_000} /></label>
                <button disabled={busy}>Send message</button>
              </form>
              <form key={`flag-${active.id}`} onSubmit={event => submit(event, "submit")}>
                <label>Flag <input name="flag" required maxLength={80} autoComplete="off" spellCheck={false} /></label>
                <button disabled={busy}>Submit flag</button>
              </form>
            </>}
          </section>}
        </>}
      </>}
      <button type="button" disabled={busy} onClick={() => void refresh(selected)}>Refresh</button>
    </div>
  );
}
