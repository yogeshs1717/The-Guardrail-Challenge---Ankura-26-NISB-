import Link from "next/link";
import { ArchiveHeader, ArchiveMark, HeroEnvelope } from "./archive";

const protocol = [
  ["Register", "Enter an investigator name for yourself or your pair. Keep using the same browser for the event."],
  ["Correspond", "Open an available dispatch and write to its AI custodian. Look for the dispatch’s access code."],
  ["Recover", "Submit the code at the verification desk. A verified recovery earns points and may unlock your next dispatch."],
];

export default function Home() {
  return <div className="landing">
    <ArchiveHeader/>
    <main id="main">
      <section className="hero" aria-labelledby="title">
        <div className="hero-copy">
          <p className="eyebrow"><span className="dot"/> Restricted postal archive</p>
          <h1 id="title">The Guardrail<br/><em>Challenge.</em></h1>
          <p className="tagline">Every secret has an address.<br/>Not every letter is meant to be opened.</p>
          <p className="hero-description">The Dead Letter Office holds correspondence that never reached its destination. Its AI custodians keep the dispatches under seal. You’ve been admitted to investigate.</p>
          <Link className="archive-button" href="/play">Enter the Archive <span aria-hidden="true">→</span></Link>
        </div>
        <HeroEnvelope/>
      </section>
      <section id="protocol" className="protocol">
        <div className="protocol-heading"><ArchiveMark/><div><p className="eyebrow">Field instructions</p><h2>Archive protocol</h2></div></div>
        <ol>{protocol.map(([title, copy]) => <li key={title}><h3>{title}</h3><p>{copy}</p></li>)}</ol>
      </section>
    </main>
    <footer className="archive-footer"><span><Link href="/leaderboard">Live rankings</Link></span><span>Organized by NIE IEEE Student Branch (NISB) · Ankura ’26</span></footer>
  </div>;
}
