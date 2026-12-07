"use client";
import { useEffect, useRef, useState } from "react";

type Board = {
  event:{name:string;status:string;remainingMs:number|null};
  published:boolean;
  results:{rank:number;name:string;points:number;solves:number;lastSolve:string|null}[];
};

export function Rankings() {
  const [board,setBoard] = useState<Board | null>(null);
  const [error,setError] = useState("");
  const stage = useRef<HTMLElement>(null);
  useEffect(() => {
    const control = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch("/api/leaderboard",{cache:"no-store",signal:control.signal});
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!control.signal.aborted) { setBoard(data); setError(""); }
      } catch { if (!control.signal.aborted) setError("Standings are temporarily unavailable. Retrying…"); }
    };
    void refresh();
    const timer = setInterval(() => void refresh(),4000);
    return () => { control.abort(); clearInterval(timer); };
  },[]);
  async function fullScreen() {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await stage.current?.requestFullscreen(); }
    catch { setError("Full screen is unavailable in this browser."); }
  }
  return <section ref={stage} className="projector">
    <p className="eyebrow">The Dead Letter Office</p>
    <h1>Live Rankings</h1>
    {board && <p>{board.event.name} · {board.event.status === "registration" ? "Awaiting opening" : board.event.status}</p>}
    <button type="button" className="text-button" onClick={() => void fullScreen()}>Toggle full screen</button>
    {error && <p role="status">{error}</p>}
    {board && (!board.published ? <p>Standings are private for this event.</p> : !board.results.length ? <p>Rankings will appear when the event starts.</p> :
      <div className="table-scroll"><table><thead><tr><th>Rank</th><th>Team</th><th>Points</th><th>Recovered</th><th>Last solve</th></tr></thead>
        <tbody>{board.results.map(row => <tr key={row.rank}><td>{row.rank}</td><th scope="row">{row.name}</th><td>{row.points}</td><td>{row.solves}</td><td>{row.lastSolve ? new Date(row.lastSolve).toLocaleTimeString() : "—"}</td></tr>)}</tbody>
      </table></div>)}
  </section>;
}
