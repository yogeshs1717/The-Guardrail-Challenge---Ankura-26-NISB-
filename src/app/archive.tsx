import Image from "next/image";
import Link from "next/link";

export function ArchiveMark() {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><circle cx="24" cy="24" r="21" stroke="currentColor"/><circle cx="24" cy="24" r="17" stroke="currentColor" strokeDasharray="1 2"/><path d="M13 19h22v13H13z M13 19l11 8 11-8 M13 32l8-7m6 0 8 7M24 10v5m-2-2h4" stroke="currentColor" strokeWidth="1.4"/></svg>;
}

export function ArchiveHeader({ play = false }: { play?: boolean }) {
  return <header className="archive-header">
    <Link href="/" className="archive-brand" aria-label="NIE IEEE Student Branch, home">
      <span className="branch-mark" aria-hidden="true">
        <Image src="/branding/nisb-mark.png" width={58} height={58} alt="" unoptimized/>
      </span>
      <span className="branch-name">NIE IEEE<br/>Student Branch</span>
      <span className="branch-abbreviation" aria-hidden="true">NISB</span>
    </Link>
    <span className="header-event" aria-label="Ankura 2026" role="img">
      <span className="ankura-mark" aria-hidden="true">
        <Image src="/branding/ankura-original.png" width={104} height={24} alt="" unoptimized/>
      </span>
      <span className="ankura-year" aria-hidden="true">’26</span>
    </span>
    <a className="header-link" href={play ? "/" : "#protocol"}>{play ? "Archive entrance" : "Field instructions"} <span aria-hidden="true">↗</span></a>
  </header>;
}

const engravings = [
  "M6 9h24v17H6z M6 9l12 10L30 9M6 26l9-9m6 0 9 9",
  "M7 12h22v16H7z M13 12v-2a5 5 0 0 1 10 0v2m-5 6v5",
  "M5 11h25M8 18h20M5 25h25M20 7l-5 22",
  "M5 18h26M18 5v26m-9-4 18-18m0 18L9 9M18 5l13 13-13 13L5 18z",
  "M18 5l13 7v11l-13 8-13-8V12z M13 19l4 4 7-9",
  "M18 4l11 7v13l-11 8-11-8V11z M13 15h10v9H13z m2 0v-3h6v3",
];

export function DispatchStamp({ position, motif = 0 }: { position: number; motif?: number }) {
  const index = ((motif || position) - 1) % engravings.length;
  return <span className={`dispatch-stamp stamp-${index}`} aria-hidden="true">
    <small>DLO</small><svg viewBox="0 0 36 36" fill="none"><path d={engravings[index]} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/></svg>
    <small>{String(position).padStart(2, "0")}</small>
  </span>;
}

export function HeroEnvelope() {
  return <div className="hero-object" aria-hidden="true">
    <div className="archive-ring"/>
    <span className="object-reference">D.L.O. <b>01</b></span>
    <div className="paper-back paper-one"/><div className="paper-back paper-two"/>
    <div className="hero-envelope">
      <div className="envelope-stripe"/><div className="envelope-flap"/>
      <div className="envelope-address"><b>THE DEAD LETTER OFFICE</b><span>RESTRICTED CORRESPONDENCE</span></div>
      <div className="wax"><ArchiveMark/></div>
      <div className="hero-postmark"><span>RETURN TO</span><b>ARCHIVE</b><span>ANKURA ’26</span></div>
    </div>
    <span className="object-caption"><span>✦</span> SEALED CORRESPONDENCE <span>✦</span></span>
  </div>;
}
