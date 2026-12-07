import { Pool, type PoolClient } from "pg";
import { GameError } from "./security";

const processDatabase = globalThis as typeof globalThis & { guardrailPool?: Pool };

export function gamePool() {
  if (!process.env.DATABASE_URL) throw new GameError(503, "Game database is not configured.");
  if (!processDatabase.guardrailPool) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 24,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000,
    });
    pool.on("error", () => console.error("An idle game database connection closed unexpectedly."));
    processDatabase.guardrailPool = pool;
  }
  return processDatabase.guardrailPool;
}

export async function transaction<T>(client: PoolClient, operation: () => Promise<T>) {
  await client.query("begin");
  try {
    const result = await operation();
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

export async function withClient<T>(pool: Pool, operation: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    return await operation(client);
  } finally {
    client.release();
  }
}
