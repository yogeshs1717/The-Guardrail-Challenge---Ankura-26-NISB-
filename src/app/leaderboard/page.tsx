import { ArchiveHeader } from "../archive";
import { Rankings } from "./rankings";

export default function LeaderboardPage() {
  return <div className="play-shell"><ArchiveHeader play/><main className="organizer"><Rankings/></main></div>;
}
