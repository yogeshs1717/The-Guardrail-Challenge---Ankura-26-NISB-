import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Pool } from "pg";
import { transaction, withClient } from "../game/db";
import { GameError, newSession, sessionDigest } from "../game/security";

const derive = promisify(scrypt);
export const adminCookie = "guardrail_admin";
export const adminSeconds = 8 * 60 * 60;

export async function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  if (password.length < 16 || Buffer.byteLength(password) > 512) throw new Error("Use a password of at least 16 characters.");
  return salt + ":" + (await derive(password, salt, 64) as Buffer).toString("hex");
}

function credential() {
  const value = process.env.ADMIN_PASSWORD_HASH;
  if (!value || !/^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(value)) throw new GameError(503, "Set up the organizer account on the server.");
  return { value, fingerprint: createHash("sha256").update(value).digest() };
}

export async function signIn(pool: Pool, password: unknown) {
  const { value, fingerprint } = credential();
  const allowed = await withClient(pool, client => transaction(client, async () => {
    await client.query("select pg_advisory_xact_lock(83910731)");
    await client.query("delete from guardrail.admin_login_attempts where attempted_at < clock_timestamp()-interval '10 minutes'");
    const { rows: [entry] } = await client.query<{ count: number }>("select count(*)::int as count from guardrail.admin_login_attempts");
    if (entry.count >= 12) return false;
    await client.query("insert into guardrail.admin_login_attempts default values");
    return true;
  }));
  if (!allowed) throw new GameError(429, "Too many login attempts. Try later.");
  const [salt, expected] = value.split(":");
  if (typeof password !== "string" || password.length < 16 || Buffer.byteLength(password) > 512 ||
      !timingSafeEqual(Buffer.from(expected,"hex"), Buffer.from((await hashPassword(password,salt)).split(":")[1],"hex"))) {
    throw new GameError(401, "Incorrect organizer password.");
  }
  const { token, hash } = newSession();
  await withClient(pool, client => transaction(client, async () => {
    await client.query("delete from guardrail.admin_sessions where expires_at <= clock_timestamp()");
    await client.query("insert into guardrail.admin_sessions values ($1,$2,clock_timestamp()+$3*interval '1 second')", [hash,fingerprint,adminSeconds]);
    await client.query("insert into guardrail.organizer_audit(action) values ('login')");
  }));
  return token;
}

export async function requireAdmin(pool: Pool, token?: string) {
  const hash = sessionDigest(token);
  if (!hash) throw new GameError(401, "Organizer sign-in required.");
  const result = await pool.query("select 1 from guardrail.admin_sessions where token_hash=$1 and credential=$2 and expires_at>clock_timestamp()", [hash,credential().fingerprint]);
  if (!result.rowCount) throw new GameError(401, "Organizer session expired. Sign in again.");
  return hash;
}

export async function signOut(pool: Pool, hash: Buffer) {
  await pool.query("delete from guardrail.admin_sessions where token_hash=$1", [hash]);
}
