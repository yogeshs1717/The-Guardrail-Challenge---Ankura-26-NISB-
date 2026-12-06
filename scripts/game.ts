import { readFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import { eventIdFromEnvironment } from "../src/server/game/config";
import { gamePool } from "../src/server/game/db";
import { changeEvent } from "../src/server/game/lifecycle";
import { eventResults } from "../src/server/game/repository";
import { GameError } from "../src/server/game/security";
import { createEvent, migrate } from "../src/server/game/setup";

async function main() {
  try { loadEnvFile(".env.local"); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const [action, argument, ...extra] = process.argv.slice(2);
  if (extra.length || !action || !["migrate", "create", "start", "pause", "resume", "end", "results"].includes(action) ||
      (argument && action !== "start" && action !== "create")) {
    throw new GameError(400, "Usage: npm run game -- migrate|create [definition.json]|start [minutes]|pause|resume|end|results");
  }
  const pool = gamePool();
  try {
    if (action === "migrate") await migrate(pool);
    else if (action === "results") {
      console.table(await eventResults(pool, eventIdFromEnvironment()));
    } else if (action === "create") {
      const definition = await readFile(argument ?? "db/fixtures/synthetic-event.json", "utf8");
      await createEvent(pool, eventIdFromEnvironment(), JSON.parse(definition) as unknown);
    } else if (action === "start" || action === "pause" || action === "resume" || action === "end") {
      await changeEvent(pool, eventIdFromEnvironment(), action, argument === undefined ? 40 : Number(argument));
    }
    console.log(`Game command completed: ${action}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error instanceof GameError ? error.message : `Game command failed (${error?.code ?? error?.name ?? "unknown"}).`);
  process.exitCode = 1;
});
