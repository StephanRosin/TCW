/** Admin users and their permissions; used by the API (module "users") and the break-glass CLI. */
import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { audit } from "./audit.js";
import { LIFETIMES, type Actor, type AuthDb } from "./context.js";
import { issueToken } from "./one-time.js";
import { MODULES, type Permissions } from "./permissions.js";
import { permissionsOf, revokeUserSessions } from "./sessions.js";
import { hashToken } from "./tokens.js";

export class AuthInputError extends Error {
  override readonly name = "AuthInputError";
}

/** Serialises user-management writes, so two admins cannot remove each other's last rights at once. */
const USERS_LOCK = 72_390_020;

export interface ManageOptions {
  /** Only the CLI: allow leaving nobody who can manage users. */
  force?: boolean;
}

export interface AdminUserRow {
  id: number;
  email: string;
  displayName: string;
  disabled: boolean;
  passkeys: number;
  permissions: Permissions;
}

function normaliseEmail(email: string): string {
  const value = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(value)) throw new AuthInputError("Ungültige E-Mail-Adresse.");
  return value;
}

function inUserTransaction<T>(db: AuthDb, run: (trx: AuthDb) => Promise<T>, options: ManageOptions): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(${USERS_LOCK})`.execute(trx);
    const result = await run(trx);
    if (!options.force) {
      const { n } = await trx
        .selectFrom("admin_permission as p")
        .innerJoin("admin_user as u", "u.id", "p.user_id")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("p.module", "=", "users").where("p.level", "=", "write").where("u.disabled_at", "is", null)
        // Only someone who can actually log in counts: an unredeemed invite is no manager yet.
        .where(({ exists, selectFrom }) => exists(selectFrom("admin_passkey as k").select("k.user_id").whereRef("k.user_id", "=", "u.id")))
        .executeTakeFirstOrThrow();
      if (Number(n) === 0) {
        throw new AuthInputError("Mindestens eine aktive Person mit Passkey muss Benutzer verwalten können.");
      }
    }
    return result;
  });
}

export async function findUserByEmail(db: AuthDb, email: string): Promise<{ id: number; disabled: boolean } | null> {
  const row = await db.selectFrom("admin_user").select(["id", "disabled_at"]).where("email", "=", normaliseEmail(email)).executeTakeFirst();
  return row ? { id: row.id, disabled: row.disabled_at !== null } : null;
}

export async function listUsers(db: AuthDb): Promise<AdminUserRow[]> {
  const rows = await db
    .selectFrom("admin_user as u")
    .select((eb) => [
      "u.id", "u.email", "u.display_name", "u.disabled_at",
      eb.selectFrom("admin_passkey as k").select((e) => e.fn.countAll<number>().as("n")).whereRef("k.user_id", "=", "u.id").as("passkeys"),
    ])
    .orderBy("u.email")
    .execute();
  return Promise.all(rows.map(async (r) => ({
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    disabled: r.disabled_at !== null,
    passkeys: Number(r.passkeys ?? 0),
    permissions: await permissionsOf(db, r.id),
  })));
}

/** Creates a user with permissions and returns the id and a first invite token. */
export async function createUser(
  db: AuthDb,
  now: Date,
  actor: Actor,
  input: { email: string; displayName: string; permissions: Permissions },
  options: ManageOptions = {},
): Promise<{ id: number; inviteToken: string }> {
  const email = normaliseEmail(input.email);
  const displayName = input.displayName.trim();
  if (displayName === "") throw new AuthInputError("Name fehlt.");
  return inUserTransaction(db, async (trx) => {
    const exists = await trx.selectFrom("admin_user").select("id").where("email", "=", email).executeTakeFirst();
    if (exists) throw new AuthInputError("Diese E-Mail-Adresse hat schon ein Konto.");
    const { id } = await trx
      .insertInto("admin_user")
      .values({ email, display_name: displayName, webauthn_user_id: randomBytes(32), created_at: now })
      .returning("id")
      .executeTakeFirstOrThrow();
    await writePermissions(trx, id, input.permissions);
    await audit(trx, now, actor, "user.create", email, describe(input.permissions));
    const inviteToken = await issueToken(trx, now, id, "invite", LIFETIMES.inviteMs);
    await audit(trx, now, actor, "user.invite", email);
    return { id, inviteToken };
  }, options);
}

/** Replaces all permissions of a user. */
export async function replacePermissions(
  db: AuthDb, now: Date, actor: Actor, userId: number, permissions: Permissions, options: ManageOptions = {},
): Promise<void> {
  await inUserTransaction(db, async (trx) => {
    const email = await emailOf(trx, userId);
    await writePermissions(trx, userId, permissions);
    await audit(trx, now, actor, "user.permissions", email, describe(permissions));
  }, options);
}

/** Disables or re-enables a user; disabling also ends all sessions and open invites/magic links. Passkeys stay. */
export async function setDisabled(
  db: AuthDb, now: Date, actor: Actor, userId: number, disabled: boolean, options: ManageOptions = {},
): Promise<void> {
  await inUserTransaction(db, async (trx) => {
    const email = await emailOf(trx, userId);
    await trx.updateTable("admin_user").set({ disabled_at: disabled ? now : null }).where("id", "=", userId).execute();
    if (disabled) {
      await revokeUserSessions(trx, now, userId);
      await trx.updateTable("admin_token").set({ used_at: now }).where("user_id", "=", userId).where("used_at", "is", null).execute();
    }
    await audit(trx, now, actor, disabled ? "user.disable" : "user.enable", email);
  }, options);
}

/**
 * Open invites and device links of a user: cancelled whenever the user's access is reset or cleaned
 * up, so a link minted from a stolen session dies with that session.
 */
async function cancelOpenInvites(trx: AuthDb, now: Date, userId: number): Promise<void> {
  await trx.updateTable("admin_token").set({ used_at: now })
    .where("user_id", "=", userId).where("purpose", "=", "invite").where("used_at", "is", null).execute();
}

/**
 * Starts over for a user who lost a device: removes all passkeys, ends all sessions, cancels open
 * invites and device links and returns a new invite. Further devices of a working account use
 * `deviceLink` or "Mein Konto" instead.
 */
export function reinvite(db: AuthDb, now: Date, actor: Actor, userId: number, options: ManageOptions = {}): Promise<string> {
  return inUserTransaction(db, async (trx) => {
    const email = await emailOf(trx, userId);
    const removed = await trx.deleteFrom("admin_passkey").where("user_id", "=", userId).executeTakeFirst();
    await revokeUserSessions(trx, now, userId);
    await cancelOpenInvites(trx, now, userId);
    const token = await issueToken(trx, now, userId, "invite", LIFETIMES.inviteMs);
    await audit(trx, now, actor, "user.invite", email, `passkeys_removed=${Number(removed.numDeletedRows)}`);
    return token;
  }, options);
}

/**
 * A one-time link for the user's own further device: opened there, it adds a passkey like an invite,
 * but keeps the existing ones (unlike `reinvite`). Replaces any earlier open link: at most one exists.
 */
export function deviceLink(db: AuthDb, now: Date, actor: Actor, userId: number): Promise<string> {
  return db.transaction().execute(async (trx) => {
    await cancelOpenInvites(trx, now, userId);
    const token = await issueToken(trx, now, userId, "invite", LIFETIMES.deviceLinkMs);
    await audit(trx, now, actor, "passkey.link", await emailOf(trx, userId));
    return token;
  });
}

export async function endSessions(db: AuthDb, now: Date, actor: Actor, userId: number): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const email = await emailOf(trx, userId);
    await revokeUserSessions(trx, now, userId);
    await cancelOpenInvites(trx, now, userId);
    await audit(trx, now, actor, "user.sessions.revoke", email);
  });
}

export interface PasskeyRow {
  id: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  /** "multiDevice" = synced (e.g. iCloud Keychain, Google Password Manager), "singleDevice" = bound to one device. */
  deviceType: string;
  backedUp: boolean;
}

export async function listPasskeys(db: AuthDb, userId: number): Promise<PasskeyRow[]> {
  const rows = await db.selectFrom("admin_passkey")
    .select(["credential_id", "created_at", "last_used_at", "device_type", "backed_up"])
    .where("user_id", "=", userId).orderBy("created_at").execute();
  return rows.map((r) => ({ id: r.credential_id, createdAt: r.created_at, lastUsedAt: r.last_used_at, deviceType: r.device_type, backedUp: r.backed_up }));
}

/**
 * Removes one of the user's own passkeys; the last one stays, or the account could no longer log in.
 * Also ends the user's other sessions (one may have come from that device); `keepSession` stays.
 */
export async function removePasskey(
  db: AuthDb, now: Date, actor: Actor, userId: number, credentialId: string, keepSession: string,
): Promise<void> {
  await inUserTransaction(db, async (trx) => {
    const own = await trx.selectFrom("admin_passkey").select("credential_id").where("user_id", "=", userId).execute();
    if (!own.some((k) => k.credential_id === credentialId)) throw new AuthInputError("Diesen Passkey gibt es nicht.");
    if (own.length === 1) throw new AuthInputError("Der letzte Passkey kann nicht entfernt werden.");
    await trx.deleteFrom("admin_passkey").where("credential_id", "=", credentialId).where("user_id", "=", userId).execute();
    await cancelOpenInvites(trx, now, userId);
    await trx.updateTable("admin_session").set({ revoked_at: now })
      .where("user_id", "=", userId).where("revoked_at", "is", null).where("token_hash", "!=", hashToken(keepSession)).execute();
    await audit(trx, now, actor, "passkey.remove", await emailOf(trx, userId));
  }, {});
}

async function emailOf(db: AuthDb, userId: number): Promise<string> {
  const row = await db.selectFrom("admin_user").select("email").where("id", "=", userId).executeTakeFirst();
  if (!row) throw new AuthInputError("Dieses Konto gibt es nicht.");
  return row.email;
}

async function writePermissions(db: AuthDb, userId: number, permissions: Permissions): Promise<void> {
  await db.deleteFrom("admin_permission").where("user_id", "=", userId).execute();
  const rows = MODULES.filter((m) => permissions[m]).map((m) => ({ user_id: userId, module: m, level: permissions[m]! }));
  if (rows.length > 0) await db.insertInto("admin_permission").values(rows).execute();
}

function describe(permissions: Permissions): string {
  return MODULES.filter((m) => permissions[m]).map((m) => `${m}=${permissions[m]}`).join(",");
}
