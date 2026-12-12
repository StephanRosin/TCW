/**
 * Identity without login for helpers (C3b): email lookup, sign-up with confirmation links, "Das war
 * ich nicht", verified devices, limits. Guests and name-match recovery (C3c) build on it in guests.ts.
 * Mails are queued in the outbox (outbox.ts) in the same transaction; the worker mints their links when it
 * sends (C4a). No HTTP: routes, Turnstile and cookies come with the member app (C5).
 *
 * Rules the routes rely on:
 * - `inspectToken` never changes state (a GET may call it); only `redeem…`/`verifyDevice`/`notMe` do (POST).
 * - Single-use tokens are redeemed with one conditional UPDATE, so two parallel POSTs cannot both win.
 * - The server never trusts a chosen person id alone: unverified sign-ups need an address that person holds.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Language } from "@tcw/shared";
import { sql, type RawBuilder } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ConflictError, ValidationError } from "../admin/errors.js";
import { enqueueMail } from "./outbox.js";
import {
  changeStatusIn, lockPerson, signUpCollectIn, signUpDirectIn, type CollectInput, type DirectInput, type SignUpResult, type Trx,
} from "./registrations.js";

export const ZONE = "Europe/Zurich";
const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** Verification links (device, extra address, guest, recovery) live 24 h; device cookies 12 months. */
export const LINK_MS = DAY_MS;
export const DEVICE_MS = 365 * DAY_MS;
/**
 * Daily caps for sign-ups from unverified devices, an hourly cap on lookups per IP, and a generous daily
 * cap on the mails a person's own sign-ups and cancellations queue, also from a verified device.
 */
export const LIMITS = { signupPerEmail: 5, signupPerPerson: 5, signupPerIp: 20, lookupPerIpHour: 30, mailsPerPersonDay: 30 } as const;
export const TOO_MANY = "Zu viele Versuche. Bitte später nochmals oder bei den Organisatoren melden.";

export type TokenPurpose = "verify_device" | "manage" | "not_me" | "add_email" | "guest_verify" | "recovery";

/**
 * The language the person's mails go out in: the one last used in the app (mail-worker.ts reads it). Call
 * only once the caller knows the request speaks for the person (owned address, verified device, link).
 * Undefined (callers without a language, e.g. tests and the admin) leaves it as it is.
 */
export async function rememberLanguage(db: TcwDb | Trx, personId: number, language: Language | undefined): Promise<void> {
  if (language) await db.updateTable("person").set({ language }).where("id", "=", personId).execute();
}

export interface PersonChoice {
  id: number;
  /** "Lea B.": first name and the initial of the last word; never the full name. */
  label: string;
}

export const newToken = (): string => randomBytes(32).toString("base64url");
export const hashOf = (token: string): Buffer => createHash("sha256").update(token).digest();
export const normalEmail = (email: string): string => email.trim().toLowerCase();

/** One "@", a dot inside the domain, no spaces; without a regex (no backtracking on long input). */
export function plausibleEmail(email: string): boolean {
  const at = email.indexOf("@");
  const dot = email.lastIndexOf(".");
  return email.length <= 254 && at > 0 && at === email.lastIndexOf("@") && dot > at + 1 && dot < email.length - 1 && !/\s/.test(email);
}

/** Names are stored "Vorname Nachname" (checked on live data 07.12.2026). */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return words[0] ?? "";
  return `${words[0]} ${[...words.at(-1)!][0]!.toUpperCase()}.`;
}

/** Active person holding this (normalised) address. */
export async function holdsAddress(db: TcwDb | Trx, personId: number, email: string | null): Promise<boolean> {
  if (!email) return false;
  const row = await db.selectFrom("person_email").innerJoin("person", "person.id", "person_email.person_id").select("person.id")
    .where("person_email.person_id", "=", personId).where("person_email.email", "=", email).where("person.active", "=", true).executeTakeFirst();
  return row !== undefined;
}

/**
 * Limits: every attempt counts per IP; per address and person only once the address is proven to be
 * that person's, so a stranger cannot lock someone out by guessing wrong addresses.
 */
async function overLimits(db: TcwDb, input: { kind: string; personId: number; email: string | null; ip: string; now: Date; owned: boolean }): Promise<boolean> {
  if ((await countHit(db, `${input.kind}:ip:${input.ip}`, input.now, DAY_MS)) > LIMITS.signupPerIp) return true;
  if (!input.owned) return false;
  return (await countHit(db, `${input.kind}:email:${input.email}`, input.now, DAY_MS)) > LIMITS.signupPerEmail
    || (await countHit(db, `${input.kind}:person:${input.personId}`, input.now, DAY_MS)) > LIMITS.signupPerPerson;
}

/** Sign-up and cancel in a loop must not drain the mail provider's daily quota (Brevo). Counts this mail. */
async function withinMailBudget(db: TcwDb | Trx, personId: number, now: Date): Promise<boolean> {
  return (await countHit(db, `mail:person:${personId}`, now, DAY_MS)) <= LIMITS.mailsPerPersonDay;
}

/** Fixed-window counter, atomic upsert; returns the hits including this one. */
export async function countHit(db: TcwDb | Trx, key: string, now: Date, windowMs: number): Promise<number> {
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const { hits } = await db.insertInto("throttle").values({ key, window_start: windowStart, hits: 1 })
    .onConflict((oc) => oc.columns(["key", "window_start"]).doUpdateSet((eb) => ({ hits: eb("throttle.hits", "+", 1) })))
    .returning("hits").executeTakeFirstOrThrow();
  return hits;
}

/** Active persons holding the address, as "Vorname N." (the accepted risk: it shows that the address is known). */
export async function lookupByEmail(db: TcwDb, input: { email: string; ip: string; now: Date }): Promise<PersonChoice[]> {
  if ((await countHit(db, `lookup:ip:${input.ip}`, input.now, HOUR_MS)) > LIMITS.lookupPerIpHour) throw new ValidationError(TOO_MANY);
  const rows = await db.selectFrom("person_email").innerJoin("person", "person.id", "person_email.person_id")
    .select(["person.id", "person.name"]).where("person_email.email", "=", normalEmail(input.email)).where("person.active", "=", true)
    .orderBy("person.name").orderBy("person.id").execute();
  return rows.map((r) => ({ id: r.id, label: shortName(r.name) }));
}

/** Read-only: what a link is for, or null when unknown, used, expired or the address no longer belongs to the person. Safe on GET. */
export async function inspectToken(db: TcwDb, token: string, purpose: Exclude<TokenPurpose, "guest_verify">, now: Date):
  Promise<{ personId: number; registrationId: number | null; label: string } | null> {
  const row = await db.selectFrom("member_token").innerJoin("person", "person.id", "member_token.person_id")
    .select(["member_token.person_id", "member_token.registration_id", "member_token.email", "person.name"])
    .where("token_hash", "=", hashOf(token)).where("purpose", "=", purpose).where("person.active", "=", true)
    .where("expires_at", ">", now).where("used_at", "is", null).$narrowType<{ person_id: number }>().executeTakeFirst();
  if (!row) return null;
  if (purpose === "verify_device" && row.email && !(await holdsAddress(db, row.person_id, row.email))) return null;
  return { personId: row.person_id, registrationId: row.registration_id, label: shortName(row.name) };
}

/** Manage and "Das war ich nicht" links live until 30 days after the event's last day (Europe/Zurich midnight). */
export function manageExpiry(registrationId: number): RawBuilder<Date> {
  return sql<Date>`(SELECT (max(d.day) + 31)::timestamp AT TIME ZONE ${ZONE} FROM helfer.event_day d
    WHERE d.event_id = (SELECT event_id FROM helfer.registration WHERE id = ${registrationId}))`;
}

export async function issue(
  trx: TcwDb | Trx,
  t: { purpose: TokenPurpose; personId: number | null; registrationId?: number; pendingId?: number; email?: string; now: Date; expiresAt: Date | RawBuilder<Date> },
): Promise<string> {
  const token = newToken();
  await trx.insertInto("member_token").values({
    token_hash: hashOf(token), purpose: t.purpose, person_id: t.personId, registration_id: t.registrationId ?? null,
    pending_id: t.pendingId ?? null, email: t.email ?? null, created_at: t.now, expires_at: t.expiresAt,
  }).execute();
  return token;
}

/**
 * Lock order (registrations.ts): the token's person before the token row, as a merge locks persons
 * before it deletes their tokens. False when the token is unknown or its person is gone (merged away).
 */
export async function lockTokenPerson(trx: Trx, token: string): Promise<boolean> {
  const row = await trx.selectFrom("member_token").select("person_id").where("token_hash", "=", hashOf(token)).executeTakeFirst();
  if (!row?.person_id) return false;
  try {
    await lockPerson(trx, row.person_id);
  } catch (error) {
    if (error instanceof ValidationError) return false;
    throw error;
  }
  return true;
}

/** Single use: exactly one caller gets the row back, every later or parallel one gets null. */
export function redeem(trx: Trx, token: string, purpose: Exclude<TokenPurpose, "manage">, now: Date) {
  return trx.updateTable("member_token").set({ used_at: now })
    .where("token_hash", "=", hashOf(token)).where("purpose", "=", purpose)
    .where("used_at", "is", null).where("expires_at", ">", now)
    .returning(["person_id", "registration_id", "pending_id", "email"]).executeTakeFirst();
}

/** The person a valid management link stands for (reusable until 30 days after its event). */
async function managedPerson(db: TcwDb | Trx, token: string, now: Date): Promise<number | null> {
  const row = await db.selectFrom("member_token").select("person_id")
    .where("token_hash", "=", hashOf(token)).where("purpose", "=", "manage").where("expires_at", ">", now).executeTakeFirst();
  return row?.person_id ?? null;
}

/** Persons a device cookie stands for; empty when unknown or expired. Marks the device as seen. */
export async function devicePersons(db: TcwDb, deviceToken: string | null, now: Date): Promise<PersonChoice[]> {
  if (!deviceToken) return [];
  const device = await db.updateTable("device").set({ last_seen_at: now })
    .where("token_hash", "=", hashOf(deviceToken)).where("expires_at", ">", now).returning("id").executeTakeFirst();
  if (!device) return [];
  const rows = await db.selectFrom("device_person").innerJoin("person", "person.id", "device_person.person_id")
    .select(["person.id", "person.name"]).where("device_person.device_id", "=", device.id).where("person.active", "=", true)
    .orderBy("person.name").execute();
  return rows.map((r) => ({ id: r.id, label: shortName(r.name) }));
}

export async function deviceKnows(db: TcwDb | Trx, deviceToken: string | null | undefined, personId: number, now: Date): Promise<boolean> {
  if (!deviceToken) return false;
  const row = await db.selectFrom("device_person").innerJoin("device", "device.id", "device_person.device_id").select("device.id")
    .where("device.token_hash", "=", hashOf(deviceToken)).where("device.expires_at", ">", now)
    .where("device_person.person_id", "=", personId).executeTakeFirst();
  return row !== undefined;
}

export type SignUpRequest =
  | ({ mode: "direct"; ip: string; deviceToken?: string | null; language?: Language } & Omit<DirectInput, "verified">)
  | ({ mode: "collect"; ip: string; deviceToken?: string | null; language?: Language } & Omit<CollectInput, "verified">);

/**
 * Sign-up as a member: verified when this device knows the person, otherwise limited per address,
 * person and IP. Registration and its two links (manage, "Das war ich nicht") are created together.
 */
export async function signUpMember(db: TcwDb, req: SignUpRequest): Promise<{ result: SignUpResult }> {
  const verified = await deviceKnows(db, req.deviceToken, req.personId, req.now);
  const email = req.email ? normalEmail(req.email) : null;
  const owned = await holdsAddress(db, req.personId, email);
  if (!verified) {
    // Counted outside the sign-up transaction, so failed attempts count too (per IP).
    if (await overLimits(db, { kind: "signup", personId: req.personId, email, ip: req.ip, now: req.now, owned })) throw new ValidationError(TOO_MANY);
    if (!owned) throw new ValidationError("Diese Person gibt es nicht.");
  }
  if (!(await withinMailBudget(db, req.personId, req.now))) throw new ValidationError(TOO_MANY);
  await rememberLanguage(db, req.personId, req.language);
  return db.transaction().execute(async (trx) => {
    const input = { ...req, email, verified };
    const result = req.mode === "direct" ? await signUpDirectIn(trx, input as DirectInput) : await signUpCollectIn(trx, input as CollectInput);
    // Links (manage, "Das war ich nicht") are minted when the mail goes out; the worker picks the address.
    await enqueueMail(trx, { kind: "signup_confirmation", personId: req.personId, registrationId: result.id, now: req.now });
    return { result };
  });
}

/**
 * Collect mode, several days in one go (Waidcup): checked and counted once like one sign-up, then one
 * registration per day in its own transaction, so a day that fails (started, closed, already reported)
 * does not stop the others. Each day gets its confirmation mail with its own links.
 */
export async function signUpMemberDays(
  db: TcwDb,
  req: { personId: number; days: { dayId: number; wholeDay: boolean; windowIds: number[] }[]; email?: string | null; note?: string; deviceToken?: string | null; language?: Language; ip: string; now: Date },
): Promise<({ dayId: number; status: SignUpResult["status"] } | { dayId: number; error: string })[]> {
  if (req.days.length === 0 || req.days.length > 31) throw new ValidationError("Bitte mindestens einen Tag wählen.");
  const verified = await deviceKnows(db, req.deviceToken, req.personId, req.now);
  const email = req.email ? normalEmail(req.email) : null;
  const owned = await holdsAddress(db, req.personId, email);
  if (!verified) {
    if (await overLimits(db, { kind: "signup", personId: req.personId, email, ip: req.ip, now: req.now, owned })) throw new ValidationError(TOO_MANY);
    if (!owned) throw new ValidationError("Diese Person gibt es nicht.");
  }
  await rememberLanguage(db, req.personId, req.language);
  const results = [];
  // One day after the other on purpose: each in its own transaction, in the order picked (reserve is FIFO).
  for (const day of req.days) {
    try {
      // Per day: each day queues its own confirmation.
      if (!(await withinMailBudget(db, req.personId, req.now))) throw new ValidationError(TOO_MANY);
      const result = await db.transaction().execute(async (trx) => {
        const r = await signUpCollectIn(trx, { personId: req.personId, now: req.now, verified, email, note: req.note, ...day });
        await enqueueMail(trx, { kind: "signup_confirmation", personId: req.personId, registrationId: r.id, now: req.now });
        return r;
      });
      results.push({ dayId: day.dayId, status: result.status });
    } catch (error) {
      if (!(error instanceof ValidationError || error instanceof ConflictError)) throw error;
      results.push({ dayId: day.dayId, error: error.message });
    }
  }
  return results;
}

/** "Das war ich nicht": cancels the registration (also after the cutoff) and logs it. POST only. */
export function notMe(db: TcwDb, input: { token: string; ip: string; now: Date }): Promise<{ promoted: number[] } | null> {
  return db.transaction().execute(async (trx) => {
    if (!(await lockTokenPerson(trx, input.token))) return null;
    const t = await redeem(trx, input.token, "not_me", input.now);
    if (!t?.registration_id) return null;
    const reg = await trx.selectFrom("registration").innerJoin("event_day", "event_day.id", "registration.day_id")
      .leftJoin("shift", "shift.id", "registration.shift_id")
      .select(["registration.status", sql<boolean>`(event_day.day + coalesce(shift.starts, time '00:00')) AT TIME ZONE ${ZONE} > ${input.now}`.as("ahead")])
      .where("registration.id", "=", t.registration_id).executeTakeFirstOrThrow();
    // Once the shift has started the link only logs: the admin confirms what really happened.
    const live = reg.ahead && (reg.status === "registered" || reg.status === "waitlisted");
    const change = live
      ? await changeStatusIn(trx, { registrationId: t.registration_id, to: "cancelled", actor: { kind: "system" }, now: input.now, detail: "Das war ich nicht" })
      : { promoted: [] };
    await trx.insertInto("identity_audit").values({ at: input.now, action: "not_me", person_id: t.person_id, registration_id: t.registration_id, ip: input.ip, detail: live ? "" : `Status ${reg.status} blieb (begonnen oder schon beendet)` }).execute();
    return { promoted: change.promoted };
  });
}

async function mayManage(trx: Trx, personId: number, input: { deviceToken?: string | null; manageToken?: string | null; now: Date }): Promise<boolean> {
  if (await deviceKnows(trx, input.deviceToken, personId, input.now)) return true;
  return input.manageToken ? (await managedPerson(trx, input.manageToken, input.now)) === personId : false;
}

/** A member cancels: only from a device that knows the person, or with the person's management link. */
export function cancelAsMember(
  db: TcwDb,
  input: { registrationId: number; deviceToken?: string | null; manageToken?: string | null; language?: Language; now: Date },
): Promise<{ promoted: number[] }> {
  return db.transaction().execute(async (trx) => {
    const reg = await trx.selectFrom("registration").select("person_id").where("id", "=", input.registrationId).executeTakeFirst();
    if (!reg || !(await mayManage(trx, reg.person_id, input))) throw new ValidationError("Diese Anmeldung gibt es nicht.");
    const change = await changeStatusIn(trx, { registrationId: input.registrationId, to: "cancelled", actor: { kind: "member" }, now: input.now });
    // After changeStatusIn: it took the person lock in the documented order.
    await rememberLanguage(trx, reg.person_id, input.language);
    // Already cancelled (a racing cancel won under the lock): that one told the helper. Over the daily mail
    // cap the cancellation still stands (the screen confirms it); only its mail is left out.
    if (change.from !== "cancelled" && await withinMailBudget(trx, reg.person_id, input.now)) await enqueueMail(trx, { kind: "cancelled", personId: reg.person_id, registrationId: input.registrationId, now: input.now });
    return { promoted: change.promoted };
  });
}

/** Queues a 24 h link that verifies this device for the person; only to an address the person holds. */
export async function requestDeviceVerification(db: TcwDb, input: { personId: number; email: string; language?: Language; ip: string; now: Date }): Promise<void> {
  const email = normalEmail(input.email);
  const owned = await holdsAddress(db, input.personId, email);
  if (await overLimits(db, { kind: "verify", personId: input.personId, email, ip: input.ip, now: input.now, owned })) throw new ValidationError(TOO_MANY);
  if (!owned) throw new ValidationError("Diese Person gibt es nicht.");
  await rememberLanguage(db, input.personId, input.language);
  await enqueueMail(db, { kind: "verify_device", to: email, personId: input.personId, now: input.now });
}

const MAX_ACCESS_PERSONS = 10;

/**
 * Standalone device access from "Meine Einsätze" (no sign-up, no guest created): queues one separate
 * 24 h verification link per active person holding the address (families confirm each profile on purpose).
 * Never changes stored mail language and never reveals whether or to whom the address belongs.
 */
export async function requestDeviceAccess(db: TcwDb, input: { email: string; ip: string; now: Date }): Promise<void> {
  const email = normalEmail(input.email);
  if (!plausibleEmail(email)) throw new ValidationError("Bitte eine gültige E-Mail-Adresse angeben.");
  if ((await countHit(db, `access:ip:${input.ip}`, input.now, DAY_MS)) > LIMITS.signupPerIp) throw new ValidationError(TOO_MANY);
  if ((await countHit(db, `access:email:${email}`, input.now, DAY_MS)) > LIMITS.signupPerEmail) throw new ValidationError(TOO_MANY);
  const persons = await db.selectFrom("person_email").innerJoin("person", "person.id", "person_email.person_id")
    .select("person.id").where("person_email.email", "=", email).where("person.active", "=", true)
    .orderBy("person.name").orderBy("person.id").limit(MAX_ACCESS_PERSONS).execute();
  for (const person of persons) {
    if ((await countHit(db, `access:person:${person.id}`, input.now, DAY_MS)) > LIMITS.signupPerPerson) continue;
    if (!(await withinMailBudget(db, person.id, input.now))) continue;
    await enqueueMail(db, { kind: "verify_device", to: email, personId: person.id, now: input.now });
  }
}

/**
 * POST of the verification page: marks the device (new cookie value when it has none or an expired one)
 * as knowing the person and the address as confirmed. Refuses if the person no longer holds the address.
 * Returns the cookie value to set, or null.
 */
export function verifyDevice(db: TcwDb, input: { token: string; deviceToken: string | null; ip: string; now: Date }):
  Promise<{ deviceToken: string; personId: number } | null> {
  return db.transaction().execute(async (trx) => {
    if (!(await lockTokenPerson(trx, input.token))) return null;
    const t = await redeem(trx, input.token, "verify_device", input.now);
    if (!t?.person_id) return null;
    if (t.email && !(await holdsAddress(trx, t.person_id, t.email))) return null;
    const deviceToken = await linkDevice(trx, { deviceToken: input.deviceToken, personId: t.person_id, email: t.email, now: input.now });
    await trx.insertInto("identity_audit").values({ at: input.now, action: "device_verified", person_id: t.person_id, ip: input.ip }).execute();
    return { deviceToken, personId: t.person_id };
  });
}

/**
 * The device (the given cookie, or a new one) now knows the person; the address the link went to counts
 * as confirmed. Returns the cookie value to set. The caller holds the person's lock.
 */
export async function linkDevice(trx: Trx, input: { deviceToken: string | null; personId: number; email: string | null; now: Date }): Promise<string> {
  let deviceToken = input.deviceToken;
  let device = deviceToken
    ? await trx.selectFrom("device").select("id").where("token_hash", "=", hashOf(deviceToken)).where("expires_at", ">", input.now).executeTakeFirst()
    : undefined;
  if (!deviceToken || !device) {
    deviceToken = newToken();
    device = await trx.insertInto("device").values({
      token_hash: hashOf(deviceToken), created_at: input.now, last_seen_at: input.now, expires_at: new Date(input.now.getTime() + DEVICE_MS),
    }).returning("id").executeTakeFirstOrThrow();
  }
  await trx.insertInto("device_person").values({ device_id: device.id, person_id: input.personId, verified_at: input.now })
    .onConflict((oc) => oc.columns(["device_id", "person_id"]).doUpdateSet({ verified_at: input.now })).execute();
  if (input.email) {
    await trx.updateTable("person_email").set({ verified_at: input.now })
      .where("person_id", "=", input.personId).where("email", "=", input.email).where("verified_at", "is", null).execute();
  }
  return deviceToken;
}

/** "Dieses Gerät vergessen": the device and all its person links go. */
export async function forgetDevice(db: TcwDb, deviceToken: string): Promise<void> {
  await db.deleteFrom("device").where("token_hash", "=", hashOf(deviceToken)).execute();
}

/** Daily cleanup: expired tokens and devices, old counters. Returns how many rows went. */
export async function purgeIdentity(db: TcwDb, now: Date): Promise<number> {
  const twoDaysAgo = new Date(now.getTime() - 2 * DAY_MS);
  const tokens = await db.deleteFrom("member_token").where("expires_at", "<=", now).executeTakeFirst();
  // Their guest and recovery links go with them (CASCADE).
  const pending = await db.deleteFrom("pending_guest").where("expires_at", "<=", now).executeTakeFirst();
  const devices = await db.deleteFrom("device").where("expires_at", "<=", now).executeTakeFirst();
  const counters = await db.deleteFrom("throttle").where("window_start", "<", twoDaysAgo).executeTakeFirst();
  return Number(tokens.numDeletedRows) + Number(pending.numDeletedRows) + Number(devices.numDeletedRows) + Number(counters.numDeletedRows);
}
