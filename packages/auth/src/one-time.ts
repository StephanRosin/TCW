/** Invite and magic-link tokens: random, stored as sha256, single use, short-lived. */
import type { AuthDb } from "./context.js";
import { hashToken, newToken } from "./tokens.js";

export type TokenPurpose = "invite" | "magic_link";

export async function issueToken(db: AuthDb, now: Date, userId: number, purpose: TokenPurpose, ttlMs: number): Promise<string> {
  const token = newToken();
  await db
    .insertInto("admin_token")
    .values({ token_hash: hashToken(token), user_id: userId, purpose, created_at: now, expires_at: new Date(now.getTime() + ttlMs) })
    .execute();
  return token;
}

/** The active user a still valid token belongs to, without using it up. */
export async function peekToken(db: AuthDb, now: Date, token: string, purpose: TokenPurpose): Promise<number | null> {
  const row = await db
    .selectFrom("admin_token as t")
    .innerJoin("admin_user as u", "u.id", "t.user_id")
    .select("t.user_id")
    .where("t.token_hash", "=", hashToken(token))
    .where("t.purpose", "=", purpose)
    .where("t.used_at", "is", null)
    .where("t.expires_at", ">", now)
    .where("u.disabled_at", "is", null)
    .executeTakeFirst();
  return row?.user_id ?? null;
}

/** Uses the token up (one atomic UPDATE: of two parallel calls exactly one wins) and returns its active user. */
export async function consumeToken(db: AuthDb, now: Date, token: string, purpose: TokenPurpose): Promise<number | null> {
  const row = await db
    .updateTable("admin_token")
    .set({ used_at: now })
    .where("token_hash", "=", hashToken(token))
    .where("purpose", "=", purpose)
    .where("used_at", "is", null)
    .where("expires_at", ">", now)
    .where("user_id", "in", (eb) => eb.selectFrom("admin_user").select("id").where("disabled_at", "is", null))
    .returning("user_id")
    .executeTakeFirst();
  return row?.user_id ?? null;
}
