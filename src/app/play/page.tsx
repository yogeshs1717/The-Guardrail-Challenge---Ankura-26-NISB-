import { ArchiveHeader } from "../archive";
import { Game } from "./game";

export default function PlayPage() {
  return <div className="play-shell"><ArchiveHeader play/><main id="main"><Game/></main></div>;
}
