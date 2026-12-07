"use client";

import { useEffect, useRef, useState } from "react";
import { ArchiveMark } from "../archive";

export type Recovery = { title: string; points: number; final: boolean };

export function RecoveryReveal({ recovery, onContinue }: { recovery: Recovery; onContinue: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const [skipped, setSkipped] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog className="recovery-dialog" ref={dialog} aria-labelledby="recovery-title"
    onCancel={event => { event.preventDefault(); onContinue(); }}>
    <div className={`recovery-stage ${skipped ? "skip-motion" : ""} ${recovery.final ? "final-envelope" : ""}`}>
      <div className="reveal-envelope" aria-hidden="true">
        <div className="reveal-back"/><div className="reveal-flap"/><div className="reveal-front"/>
        <div className="reveal-sweep"/><div className="wax reveal-wax"><ArchiveMark/></div>
      </div>
      <article className="recovery-letter">
        <p className="eyebrow">The Dead Letter Office · Recovery receipt</p>
        <h2 id="recovery-title">{recovery.title}</h2>
        <p>Access code verified. The dispatch has been filed.</p>
        <strong>+{recovery.points} <small>points earned</small></strong>
        <span className="recovered-imprint" aria-hidden="true">RECOVERED</span>
      </article>
    </div>
    <div className="recovery-controls">
      {!skipped && <button className="text-button skip-reveal" type="button" onClick={() => { setSkipped(true); continueButton.current?.focus(); }}>Skip animation</button>}
      <button className="archive-button" ref={continueButton} type="button" autoFocus onClick={onContinue}>Continue <span aria-hidden="true">→</span></button>
    </div>
  </dialog>;
}
