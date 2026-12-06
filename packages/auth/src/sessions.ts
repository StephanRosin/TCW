/** Admin sessions: the cookie holds a random token, the database its sha256. */
import { LIFETIMES, type AuthDb } from "./context.js";
import { MODULES, type Module, type Level, type Permissions } from "./permissions.js";
import { hashToken, newToken } from "./tokens.js";

export interface AdminIdentity {
  userId: number;
  email: string;
  displayName: string;
  permissions: Permissions;
}

export async function createSession(
  db: AuthDb,
  now: Date,
  userId: number,
  meta: { ip: string | null; userAgent: string | null },
): Promise<string> {
  const token = newToken();
  await db
    .insertInto("admin_session")
    .values({
      token_hash: hashToken(token),
      user_id: userId,
      created_at: now,
      last_seen_at: now,
      expires_at: new Date(now.getTime() + LIFETIMES.sessionMaxMs),
      ip: meta.ip,
      user_agent: meta.userAgent?.slice(0, 300) ?? null,
    })
    .execute();
  return token;
}

/**
 * The user behind a session token, read fresh on every request: a disabled user, a revoked
 * session or a removed permission takes effect immediately.
 */
export async function resolveSession(db: AuthDb, now: Date, token: string): Promise<AdminIdentity | null> {
  const tokenHash = hashToken(token);
  const row = await db
    .selectFrom("admin_session as s")
    .innerJoin("admin_user as u", "u.id", "s.user_id")
    .select(["u.id", "u.email", "u.display_name", "s.last_seen_at"])
    .where("s.token_hash", "=", tokenHash)
    .where("s.revoked_at", "is", null)
    .where("s.expires_at", ">", now)
    .where("s.last_seen_at", ">", new Date(now.getTime() - LIFETIMES.sessionIdleMs))
    .where("u.disabled_at", "is", null)
    .executeTakeFirst();
  if (!row) return null;
  // Touch at most once a minute: the idle timeout needs no finer grain.
  if (now.getTime() - row.last_seen_at.getTime() > 60_000) {
    await db.updateTable("admin_session").set({ last_seen_at: now }).where("token_hash", "=", tokenHash).execute();
  }
  return { userId: row.id, email: row.email, displayName: row.display_name, permissions: await permissionsOf(db, row.id) };
}

export async function permissionsOf(db: AuthDb, userId: number): Promise<Permissions> {
  const rows = await db.selectFrom("admin_permission").select(["module", "level"]).where("user_id", "=", userId).execute();
  const permissions: Permissions = {};
  for (const r of rows) {
    if ((MODULES as readonly string[]).includes(r.module)) permissions[r.module as Module] = r.level as Level;
  }
  return permissions;
}

export async function revokeSession(db: AuthDb, now: Date, token: string): Promise<void> {
  await db.updateTable("admin_session").set({ revoked_at: now }).where("token_hash", "=", hashToken(token)).where("revoked_at", "is", null).execute();
}

export async function revokeUserSessions(db: AuthDb, now: Date, userId: number): Promise<void> {
  await db.updateTable("admin_session").set({ revoked_at: now }).where("user_id", "=", userId).where("revoked_at", "is", null).execute();
}

/** Deletes what can never be used again: expired sessions, tokens, challenges and old counters. */
export async function purgeExpired(db: AuthDb, now: Date): Promise<number> {
  const day = new Date(now.getTime() - 24 * 3_600_000);
  const idle = new Date(now.getTime() - LIFETIMES.sessionIdleMs);
  const results = await Promise.all([
    db.deleteFrom("admin_session").where((eb) => eb.or([eb("expires_at", "<=", now), eb("last_seen_at", "<=", idle), eb("revoked_at", "is not", null)])).executeTakeFirst(),
    db.deleteFrom("admin_token").where((eb) => eb.or([eb("expires_at", "<=", now), eb("used_at", "<=", day)])).executeTakeFirst(),
    db.deleteFrom("webauthn_challenge").where("expires_at", "<=", now).executeTakeFirst(),
    db.deleteFrom("throttle").where("window_start", "<=", day).executeTakeFirst(),
  ]);
  return results.reduce((sum, r) => sum + Number(r.numDeletedRows), 0);
}
