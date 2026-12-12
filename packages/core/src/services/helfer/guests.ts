/**
 * Guests and "wrong address" recovery for the Helfer app (C3c), on top of identity.ts. No mail and no
 * HTTP here: mails are queued in the outbox (the worker mints the links); routes, Turnstile and cookies come with C5.
 *
 * Flow: an unknown address opens the guest form → `startGuest` stores the sign-up as a pending guest
 * (holds no capacity, 24 h) and answers with masked addresses of members with the same name, if any.
 * "Nein, ich bin Gast" → `sendGuestLink` (to the typed address) → `verifyGuest` creates the guest.
 * "Ja, Link an diese Adresse" → `requestRecovery` (to the member's stored address) → `recover`.
 * Afterwards `requestAddEmail`/`confirmAddEmail` can add the typed address to the member.
 *
 * Two secrets: the browser holds the pending handle, the mailbox gets the token; neither works for the other.
 * Redeeming creates the person and verifies the device in one transaction, then signs up in a second
 * (as signUpMember does): if the shift is full the person lands on the reserve list as usual; if it has
 * started or closed meanwhile, guest and device stay and the result says why the sign-up failed.
 */
import { personNameKey, type Language } from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ConflictError, ValidationError } from "../admin/errors.js";
import { lockPersonsShared } from "../admin/persons-admin.js";
import {
  countHit, DAY_MS, deviceKnows, hashOf, holdsAddress, LINK_MS, linkDevice, lockTokenPerson, newToken, normalEmail,
  plausibleEmail, redeem, rememberLanguage, shortName, signUpMember, TOO_MANY, type SignUpRequest,
} from "./identity.js";
import { mailLanguage } from "./mail-texts.js";
import { enqueueMail } from "./outbox.js";
import { lockPerson, type SignUpResult, type Trx } from "./registrations.js";

/** Daily caps; recovery has its own counters so burning them blocks no normal sign-up. */
export const GUEST_LIMITS = {
  startPerIp: 20, guestMailsPerEmail: 3, recoveryPerPerson: 3, recoveryPerIp: 10, recoveryGlobal: 50, addEmailPerPerson: 3,
} as const;
const GUEST_EMAIL_LOCK = 72_390_031;

/** Read-only event context for a valid guest_verify or recovery link (no typed user text). */
export interface PendingPreview {
  event: string;
  day: string;
  shift: { label: string; starts: string; ends: string } | null;
  availability: string | null;
}

const hhmm = (t: string): string => t.slice(0, 5);

/** Read-only preview of a pending guest or recovery link; null when unknown, used, expired or already completed. */
export async function inspectPendingToken(
  db: TcwDb, token: string, purpose: "guest_verify" | "recovery", now: Date,
): Promise<{ label: string | null; preview: PendingPreview | null } | null> {
  const row = await db.selectFrom("member_token")
    .innerJoin("pending_guest", "pending_guest.id", "member_token.pending_id")
    .leftJoin("person", "person.id", "member_token.person_id")
    .select(["pending_guest.signup", "person.name as personName", "person.active as personActive"])
    .where("member_token.token_hash", "=", hashOf(token))
    .where("member_token.purpose", "=", purpose)
    .where("member_token.used_at", "is", null)
    .where("member_token.expires_at", ">", now)
    .where("pending_guest.completed_at", "is", null)
    .where("pending_guest.expires_at", ">", now)
    .executeTakeFirst();
  if (!row) return null;
  if (purpose === "recovery" && (!row.personName || !row.personActive)) return null;
  const signup = JSON.parse(row.signup) as GuestSignup;
  let preview: PendingPreview | null = null;
  if (signup.mode === "direct") {
    const s = await db.selectFrom("shift")
      .innerJoin("event_day", "event_day.id", "shift.day_id")
      .innerJoin("event", "event.id", "event_day.event_id")
      .select(["event.name", sql<string>`to_char(event_day.day, 'YYYY-MM-DD')`.as("day"), "shift.label", "shift.starts", "shift.ends"])
      .where("shift.id", "=", signup.shiftId).executeTakeFirst();
    if (s) preview = { event: s.name, day: s.day, shift: { label: s.label, starts: hhmm(s.starts), ends: hhmm(s.ends) }, availability: null };
  } else {
    const d = await db.selectFrom("event_day")
      .innerJoin("event", "event.id", "event_day.event_id")
      .select(["event.name", sql<string>`to_char(event_day.day, 'YYYY-MM-DD')`.as("day")])
      .where("event_day.id", "=", signup.dayId).executeTakeFirst();
    if (d) {
      let availability = "Ganzer Tag";
      if (!signup.wholeDay && signup.windowIds.length > 0) {
        const ws = await db.selectFrom("availability_window").select("label").where("id", "in", signup.windowIds).orderBy("sort").orderBy("starts").execute();
        availability = ws.map((w) => w.label).join(", ");
      }
      preview = { event: d.name, day: d.day, shift: null, availability };
    }
  }
  return { label: purpose === "recovery" && row.personName ? shortName(row.personName) : null, preview };
}

/** The sign-up a guest wants, without person, verification and address (they follow from the flow). */
export type GuestSignup =
  | { mode: "direct"; shiftId: number; note?: string }
  | { mode: "collect"; dayId: number; wholeDay: boolean; windowIds: number[]; note?: string };

export interface Completed {
  /** Cookie value to set: this device now knows the person. */
  deviceToken: string;
  personId: number;
  /** The sign-up, or why it failed after the person was verified (started, closed, overlap). */
  signup: { result: SignUpResult } | { error: string };
}

/** Fixed-length mask: first character, `•••@•••`, top-level domain ("f•••@•••.ch"). */
export function maskEmail(email: string): string {
  const tld = email.slice(email.lastIndexOf(".") + 1);
  return `${[...email][0] ?? ""}•••@•••.${tld}`;
}

/** Addresses of active members whose name matches exactly after normalisation, sorted (choice = index). */
async function recoveryChoices(db: TcwDb | Trx, name: string): Promise<{ email: string; personId: number }[]> {
  const key = personNameKey(name);
  // shortcut: compares in JS over all active members (hundreds); move to an indexed key column past ~10 000 persons.
  const rows = await db.selectFrom("person").innerJoin("person_email", "person_email.person_id", "person.id")
    .select(["person.id", "person.name", "person_email.email"])
    .where("person.kind", "=", "member").where("person.active", "=", true)
    .orderBy("person_email.email").orderBy("person.id").execute();
  const seen = new Set<string>();
  const out: { email: string; personId: number }[] = [];
  for (const r of rows) {
    if (personNameKey(r.name) !== key || seen.has(r.email)) continue;
    seen.add(r.email);
    out.push({ email: r.email, personId: r.id });
  }
  return out;
}

/**
 * Guest form submitted: stores the pending sign-up and returns the browser's handle plus masked member
 * addresses with the same name (never how many persons). Without a match the guest link goes out at once.
 * A known address is refused: it belongs to the normal sign-up (lookupByEmail).
 */
export async function startGuest(db: TcwDb, input: { firstName: string; lastName: string; email: string; signup: GuestSignup; language?: Language; ip: string; now: Date }):
  Promise<{ handle: string; choices: string[] }> {
  if ((await countHit(db, `guest:ip:${input.ip}`, input.now, DAY_MS)) > GUEST_LIMITS.startPerIp) throw new ValidationError(TOO_MANY);
  const name = `${input.firstName.trim()} ${input.lastName.trim()}`.replace(/\s+/g, " ");
  const email = normalEmail(input.email);
  if (!input.firstName.trim() || !input.lastName.trim() || name.length > 120) throw new ValidationError("Bitte Vor- und Nachname angeben.");
  if (!plausibleEmail(email)) throw new ValidationError("Bitte eine gültige E-Mail-Adresse angeben.");
  const known = await db.selectFrom("person_email").innerJoin("person", "person.id", "person_email.person_id").select("person.id")
    .where("person_email.email", "=", email).where("person.active", "=", true).executeTakeFirst();
  if (known) throw new ValidationError("Diese Adresse kennen wir schon. Bitte damit anmelden.");
  const target = input.signup.mode === "direct"
    ? await db.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id").innerJoin("event", "event.id", "event_day.event_id")
      .select("shift.id").where("shift.id", "=", input.signup.shiftId).where("event.visible", "=", true).where("event.mode", "=", "direct").executeTakeFirst()
    : await db.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id")
      .select("event_day.id").where("event_day.id", "=", input.signup.dayId).where("event.visible", "=", true).where("event.mode", "=", "collect").executeTakeFirst();
  if (!target) throw new ValidationError("Diesen Einsatz gibt es nicht.");
  if (input.signup.mode === "collect") {
    const ids = input.signup.windowIds;
    // Same rule as the sign-up itself, here already, not only after the guest confirmed the link.
    if (input.signup.wholeDay === ids.length > 0) throw new ValidationError("Bitte „Ganzer Tag“ oder mindestens ein Zeitfenster wählen, nicht beides.");
    const known = ids.length === 0 || !ids.every((id) => Number.isSafeInteger(id)) ? [] : await db.selectFrom("availability_window")
      .select("id").where("day_id", "=", input.signup.dayId).where("id", "in", ids).execute();
    if (ids.length > 0 && known.length !== new Set(ids).size) throw new ValidationError("Diese Zeitfenster gibt es nicht.");
  }
  const handle = newToken();
  const pending = await db.insertInto("pending_guest").values({
    handle_hash: hashOf(handle), name, email, signup: JSON.stringify(input.signup), language: input.language,
    created_at: input.now, expires_at: new Date(input.now.getTime() + LINK_MS),
  }).returning("id").executeTakeFirstOrThrow();
  const choices = (await recoveryChoices(db, name)).map((c) => maskEmail(c.email));
  if (choices.length === 0) await guestLink(db, pending.id, email, input.now);
  return { handle, choices };
}

async function openPending(db: TcwDb | Trx, handle: string, now: Date) {
  const row = await db.selectFrom("pending_guest").selectAll().where("handle_hash", "=", hashOf(handle))
    .where("expires_at", ">", now).where("completed_at", "is", null).executeTakeFirst();
  if (!row) throw new ValidationError("Diese Anmeldung ist abgelaufen. Bitte nochmals ausfüllen.");
  return row;
}

async function guestLink(db: TcwDb, pendingId: number, email: string, now: Date): Promise<void> {
  if ((await countHit(db, `guestmail:email:${email}`, now, DAY_MS)) > GUEST_LIMITS.guestMailsPerEmail) throw new ValidationError(TOO_MANY);
  await enqueueMail(db, { kind: "guest_verify", to: email, pendingId, now });
}

/**
 * The language of the guest and recovery mails: the one the browser holding the handle uses now. Only on
 * the pending sign-up; the person gets it when the link is redeemed (a stranger never sets a member's).
 */
async function rememberPendingLanguage(db: TcwDb, pendingId: number, language: Language | undefined): Promise<void> {
  if (language) await db.updateTable("pending_guest").set({ language }).where("id", "=", pendingId).execute();
}

/** "Nein, ich bin Gast" (or "nochmals senden"): verification link to the typed address. */
export async function sendGuestLink(db: TcwDb, input: { handle: string; language?: Language; now: Date }): Promise<void> {
  const pending = await openPending(db, input.handle, input.now);
  await rememberPendingLanguage(db, pending.id, input.language);
  return guestLink(db, pending.id, pending.email, input.now);
}

/** "Ja, Link an diese Adresse": recovery link to the chosen member address, never to the typed one. */
export async function requestRecovery(db: TcwDb, input: { handle: string; choice: number; language?: Language; ip: string; now: Date }): Promise<void> {
  const pending = await openPending(db, input.handle, input.now);
  await rememberPendingLanguage(db, pending.id, input.language);
  const target = (await recoveryChoices(db, pending.name))[input.choice];
  if (!target) throw new ValidationError("Bitte eine der angezeigten Adressen wählen.");
  const over = (await countHit(db, `recovery:ip:${input.ip}`, input.now, DAY_MS)) > GUEST_LIMITS.recoveryPerIp
    || (await countHit(db, `recovery:person:${target.personId}`, input.now, DAY_MS)) > GUEST_LIMITS.recoveryPerPerson
    || (await countHit(db, "recovery:global", input.now, DAY_MS)) > GUEST_LIMITS.recoveryGlobal;
  if (over) throw new ValidationError(TOO_MANY);
  await enqueueMail(db, { kind: "recovery", to: target.email, personId: target.personId, pendingId: pending.id, now: input.now });
  await db.insertInto("identity_audit").values({ at: input.now, action: "recovery_requested", person_id: target.personId, ip: input.ip, detail: `pending ${pending.id}` }).execute();
}

/** Locks the pending sign-up behind a token (lock order: person, pending, token) and checks it is still open. */
async function lockOpenPending(trx: Trx, pendingId: number | null, now: Date) {
  if (pendingId === null) return null;
  const row = await trx.selectFrom("pending_guest").selectAll().where("id", "=", pendingId).forUpdate().executeTakeFirst();
  return row?.completed_at === null && row.expires_at > now ? row : null;
}

/** Second transaction: the pending sign-up as the now verified person; a refusal is returned, not thrown. */
async function completeSignup(db: TcwDb, pending: { signup: string }, personId: number, email: string, deviceToken: string, ip: string, now: Date): Promise<Completed["signup"]> {
  const signup = JSON.parse(pending.signup) as GuestSignup;
  try {
    return await signUpMember(db, { ...signup, personId, email, deviceToken, ip, now } as SignUpRequest);
  } catch (error) {
    if (error instanceof ValidationError || error instanceof ConflictError) return { error: error.message };
    throw error;
  }
}

/**
 * Guest link opened and confirmed (POST): creates the guest with the confirmed address, verifies the
 * device and completes the sign-up. Null when the link is unknown, used, expired or its sign-up is done.
 * Two pending sign-ups with the same name and address make one guest; an active person with both is reused.
 */
export async function verifyGuest(db: TcwDb, input: { token: string; deviceToken: string | null; ip: string; now: Date }): Promise<Completed | null> {
  const first = await db.transaction().execute(async (trx) => {
    const tokenRow = await trx.selectFrom("member_token").select(["pending_id", "email"]).where("token_hash", "=", hashOf(input.token))
      .where("purpose", "=", "guest_verify").executeTakeFirst();
    if (!tokenRow?.email) return null;
    // Persons (shared, waits for an import), then one guest per address, then pending, then token.
    await lockPersonsShared(trx);
    await sql`SELECT pg_advisory_xact_lock(${GUEST_EMAIL_LOCK}, hashtext(${tokenRow.email}))`.execute(trx);
    const pending = await lockOpenPending(trx, tokenRow.pending_id, input.now);
    if (!pending || !(await redeem(trx, input.token, "guest_verify", input.now))) return null;
    // Any active person with this name and address, also a member the import created meanwhile: no duplicate.
    const existing = await trx.selectFrom("person").innerJoin("person_email", "person_email.person_id", "person.id")
      .select(["person.id", "person.name"]).where("person.active", "=", true)
      .where("person_email.email", "=", pending.email).execute();
    let personId = existing.find((p) => personNameKey(p.name) === personNameKey(pending.name))?.id;
    if (personId === undefined) {
      ({ id: personId } = await trx.insertInto("person").values({ name: pending.name, kind: "guest" }).returning("id").executeTakeFirstOrThrow());
      await trx.insertInto("person_email").values({ person_id: personId, email: pending.email, source: "guest", verified_at: input.now }).execute();
    }
    await lockPerson(trx, personId);
    await rememberLanguage(trx, personId, mailLanguage(pending.language));
    const deviceToken = await linkDevice(trx, { deviceToken: input.deviceToken, personId, email: pending.email, now: input.now });
    await trx.updateTable("pending_guest").set({ completed_at: input.now }).where("id", "=", pending.id).execute();
    await trx.insertInto("identity_audit").values({ at: input.now, action: "guest_verified", person_id: personId, ip: input.ip }).execute();
    return { pending, personId, deviceToken };
  });
  if (!first) return null;
  const signup = await completeSignup(db, first.pending, first.personId, first.pending.email, first.deviceToken, input.ip, input.now);
  return { deviceToken: first.deviceToken, personId: first.personId, signup };
}

/**
 * Recovery link opened and confirmed (POST): the device now knows the member, the stored address counts as
 * confirmed, and the pending sign-up completes for the member. `typedEmail` is the address from the guest
 * form, for "Diese Adresse künftig auch erkennen?" (null when the member holds it already).
 */
export async function recover(db: TcwDb, input: { token: string; deviceToken: string | null; ip: string; now: Date }):
  Promise<(Completed & { typedEmail: string | null }) | null> {
  const first = await db.transaction().execute(async (trx) => {
    if (!(await lockTokenPerson(trx, input.token))) return null;
    // Gone while we waited for the person lock (anonymised, identity purged): like an unknown link.
    const tokenRow = await trx.selectFrom("member_token").select("pending_id").where("token_hash", "=", hashOf(input.token)).executeTakeFirst();
    if (!tokenRow) return null;
    const pending = await lockOpenPending(trx, tokenRow.pending_id, input.now);
    const t = pending ? await redeem(trx, input.token, "recovery", input.now) : undefined;
    if (!pending || !t?.person_id || !t.email) return null;
    // The member confirmed it was them: from now on their mails follow the language of the guest form.
    await rememberLanguage(trx, t.person_id, mailLanguage(pending.language));
    const deviceToken = await linkDevice(trx, { deviceToken: input.deviceToken, personId: t.person_id, email: t.email, now: input.now });
    await trx.updateTable("pending_guest").set({ completed_at: input.now }).where("id", "=", pending.id).execute();
    await trx.insertInto("identity_audit").values({ at: input.now, action: "recovery", person_id: t.person_id, ip: input.ip, detail: `pending ${pending.id}` }).execute();
    return { pending, personId: t.person_id, email: t.email, deviceToken };
  });
  if (!first) return null;
  const signup = await completeSignup(db, first.pending, first.personId, first.email, first.deviceToken, input.ip, input.now);
  const typedEmail = (await holdsAddress(db, first.personId, first.pending.email)) ? null : first.pending.email;
  return { deviceToken: first.deviceToken, personId: first.personId, signup, typedEmail };
}

/** "Diese Adresse künftig auch erkennen?": only from a device verified for the person; link to that address. */
export async function requestAddEmail(db: TcwDb, input: { personId: number; email: string; deviceToken: string | null; language?: Language; now: Date }): Promise<void> {
  if (!(await deviceKnows(db, input.deviceToken, input.personId, input.now))) throw new ValidationError("Diese Person gibt es nicht.");
  await rememberLanguage(db, input.personId, input.language);
  const email = normalEmail(input.email);
  if (!plausibleEmail(email)) throw new ValidationError("Bitte eine gültige E-Mail-Adresse angeben.");
  if ((await countHit(db, `addemail:person:${input.personId}`, input.now, DAY_MS)) > GUEST_LIMITS.addEmailPerPerson) throw new ValidationError(TOO_MANY);
  await enqueueMail(db, { kind: "add_email", to: email, personId: input.personId, now: input.now });
}

/** Extra address confirmed (POST): stored as `user_added` and confirmed. Null when the link is not valid. */
export function confirmAddEmail(db: TcwDb, input: { token: string; ip: string; now: Date }): Promise<{ personId: number } | null> {
  return db.transaction().execute(async (trx) => {
    if (!(await lockTokenPerson(trx, input.token))) return null;
    const t = await redeem(trx, input.token, "add_email", input.now);
    if (!t?.person_id || !t.email) return null;
    await trx.insertInto("person_email").values({ person_id: t.person_id, email: t.email, source: "user_added", verified_at: input.now })
      .onConflict((oc) => oc.columns(["person_id", "email"]).doUpdateSet({ verified_at: input.now })).execute();
    await trx.insertInto("identity_audit").values({ at: input.now, action: "email_added", person_id: t.person_id, ip: input.ip }).execute();
    return { personId: t.person_id };
  });
}
