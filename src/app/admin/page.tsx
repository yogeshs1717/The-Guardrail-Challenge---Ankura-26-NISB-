import { ArchiveHeader } from "../archive";
import { Organizer } from "./organizer";

export default function AdminPage() {
  return <div className="play-shell"><ArchiveHeader play/><main className="organizer"><Organizer/></main></div>;
}
