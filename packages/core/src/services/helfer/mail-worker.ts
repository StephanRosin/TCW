/**
 * Mail worker (C4a): sends what the outbox holds. Per row: a short transaction claims it, checks it is
 * still worth sending, mints the links and renders the mail; the send runs outside the transaction (a
 * minted token must not hold the person's row during an HTTP call). A failed send retries with backoff
 * and mints new links; the old ones stay valid until they expire (accepted: two working links).
 *
 * Recipients of registration mails: the address typed at sign-up if the person holds it, else the
 * person's confirmed address, else any address of the person (alphabetical). None: the row is dropped.
 * Logs carry the row id and kind only, never an address or content.
 */
import type { Language } from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { lockPersonsShared } from "../admin/persons-admin.js";
import { MailSendError, type MailTransport, type OutgoingMail } from "../../mail/transport.js";
import { issue, LINK_MS, manageExpiry, shortName, type TokenPurpose } from "./identity.js";
import * as texts from "./mail-texts.js";
import type { Trx } from "./registrations.js";

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000];
const KEEP_MS = 30 * 24 * 3_600_000;

/**
 * Link format, the contract with the member app (C5): one page per purpose; the token sits in the
 * fragment, so it never reaches a server or proxy log. The page posts it back with its button.
 */
export function linkFor(origin: string, purpose: TokenPurpose, token: string): string {
  return `${origin}/link/${purpose}#${token}`;
}

type Row = { id: number; kind: string; to_email: string | null; person_id: number | null; registration_id: number | null; pending_id: number | null; day: string | null; send_by: Date; attempts: number };
type Prepared = OutgoingMail | { drop: string };

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? "";

type Window = { label: string; starts: string; ends: string };

/** The reported windows: of a registration, or the chosen ids of a pending sign-up. */
function windowsOf(trx: Trx, target: { registrationId?: number; windowIds?: number[] }): Promise<Window[]> {
  if (target.registrationId !== undefined) {
    return trx.selectFrom("registration_window").innerJoin("availability_window", "availability_window.id", "registration_window.window_id")
      .select(["label", "starts", "ends"]).where("registration_window.registration_id", "=", target.registrationId).orderBy("availability_window.sort").execute();
  }
  if (!target.windowIds?.length) return Promise.resolve([]);
  return trx.selectFrom("availability_window").select(["label", "starts", "ends"]).where("id", "in", target.windowIds).orderBy("sort").execute();
}

/** What a registration (or a pending sign-up's target) is, as the mail shows it in its language. */
async function assignment(trx: Trx, lang: Language, target: { shiftId: number | null; taskId?: number | null; dayId: number; registrationId?: number; windowIds?: number[] }): Promise<texts.Assignment> {
  const day = await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id")
    .select(["event.name", "event_day.day"]).where("event_day.id", "=", target.dayId).executeTakeFirstOrThrow();
  let what: string;
  if (target.shiftId === null) {
    what = texts.reportedText(lang, await windowsOf(trx, target));
  } else {
    const shift = await trx.selectFrom("shift").select(["label", "starts", "ends"]).where("id", "=", target.shiftId).executeTakeFirstOrThrow();
    const task = target.taskId ? await trx.selectFrom("task").select("name").where("id", "=", target.taskId).executeTakeFirst() : undefined;
    what = texts.shiftText(lang, shift, task?.name);
  }
  return { event: day.name, date: texts.dateText(lang, day.day), what };
}

async function recipient(trx: Trx, personId: number, typed: string | null): Promise<string | null> {
  const rows = await trx.selectFrom("person_email").select(["email", "verified_at"]).where("person_id", "=", personId).orderBy("email").execute();
  if (typed && rows.some((r) => r.email === typed)) return typed;
  return (rows.find((r) => r.verified_at !== null) ?? rows[0])?.email ?? null;
}

/** The person with the language their mails go out in (last used in the Helfer app). */
async function activePerson(trx: Trx, personId: number | null) {
  if (personId === null) return undefined;
  const person = await trx.selectFrom("person").select(["id", "name", "language"]).where("id", "=", personId).where("active", "=", true).executeTakeFirst();
  return person && { ...person, language: texts.mailLanguage(person.language) };
}

function openPending(trx: Trx, pendingId: number | null, now: Date) {
  if (pendingId === null) return Promise.resolve(undefined);
  return trx.selectFrom("pending_guest").select(["id", "signup", "expires_at", "language"]).where("id", "=", pendingId)
    .where("completed_at", "is", null).where("expires_at", ">", now).executeTakeFirst();
}

async function pendingAssignment(trx: Trx, lang: Language, signup: string): Promise<texts.Assignment | null> {
  const s = JSON.parse(signup) as { mode: string; shiftId?: number; dayId?: number; windowIds?: number[] };
  if (s.mode === "direct" && s.shiftId !== undefined) {
    const shift = await trx.selectFrom("shift").select("day_id").where("id", "=", s.shiftId).executeTakeFirst();
    return shift ? assignment(trx, lang, { shiftId: s.shiftId, dayId: shift.day_id }) : null;
  }
  if (s.dayId === undefined) return null;
  // The day deleted meanwhile: the mail goes without details, as for a deleted shift above (no retries).
  const day = await trx.selectFrom("event_day").select("id").where("id", "=", s.dayId).executeTakeFirst();
  return day ? assignment(trx, lang, { shiftId: null, dayId: s.dayId, windowIds: s.windowIds }) : null;
}

type Mint = (purpose: TokenPurpose, t: { personId: number | null; registrationId?: number; pendingId?: number; email?: string; expiresAt: Date | ReturnType<typeof manageExpiry> }) => Promise<string>;

/** Device and extra-address links: to the row's address, for an active person. */
async function preparePersonLink(trx: Trx, row: Row, mint: Mint, now: Date): Promise<Prepared> {
  const person = await activePerson(trx, row.person_id);
  if (!person || !row.to_email) return { drop: "person" };
  // A device link only to an address the person still holds (the extra address is new by design).
  const holds = await trx.selectFrom("person_email").select("email").where("person_id", "=", person.id).where("email", "=", row.to_email).executeTakeFirst();
  if (row.kind === "verify_device" && !holds) return { drop: "address" };
  const link = await mint(row.kind as TokenPurpose, { personId: person.id, email: row.to_email, expiresAt: new Date(now.getTime() + LINK_MS) });
  return row.kind === "verify_device" ? texts.verifyDevice(person.language, row.to_email, shortName(person.name), link) : texts.addEmail(person.language, row.to_email, link);
}

/** Guest and recovery links: only while the pending sign-up is open. */
async function preparePendingLink(trx: Trx, row: Row, mint: Mint, now: Date): Promise<Prepared> {
  const pending = await openPending(trx, row.pending_id, now);
  if (!pending || !row.to_email) return { drop: "pending" };
  const person = row.kind === "recovery" ? await activePerson(trx, row.person_id) : null;
  if (row.kind === "recovery" && !person) return { drop: "person" };
  const link = await mint(row.kind as TokenPurpose, { personId: person?.id ?? null, pendingId: pending.id, email: row.to_email, expiresAt: pending.expires_at });
  // The language of whoever filled in the guest form, also for a recovery mail to a member: a stranger's
  // request never changes the member's stored language, redeeming the link does.
  const lang = texts.mailLanguage(pending.language);
  const a = await pendingAssignment(trx, lang, pending.signup);
  return row.kind === "guest_verify" ? texts.guestVerify(lang, row.to_email, a, link) : texts.recovery(lang, row.to_email, a, link);
}

const WANTED_STATUS: Record<string, string[]> = {
  signup_confirmation: ["registered", "waitlisted"], promoted: ["registered"], cancelled: ["cancelled"],
  assignment: ["registered"], assignment_change: ["registered"],
};

/**
 * Plan mails of one registration: only the newest one goes out (it renders the plan as it is then), the
 * older ones are superseded. Whether a plan mail went out before decides "Deine Einteilung" vs. the change text.
 */
async function planMail(trx: Trx, id: number, registrationId: number): Promise<{ superseded: boolean; toldBefore: boolean }> {
  const rows = await trx.selectFrom("mail_outbox").select(["id", "sent_at", "dropped_at"])
    .where("registration_id", "=", registrationId).where("kind", "in", ["assignment", "assignment_change"]).where("id", "<>", id).execute();
  return {
    superseded: rows.some((r) => r.id > id && r.dropped_at === null),
    toldBefore: rows.some((r) => r.sent_at !== null),
  };
}

/** Confirmation, promotion, cancellation: only while the status still fits; address per the recipient rule. */
async function prepareRegistrationMail(trx: Trx, row: Row, origin: string, mint: Mint): Promise<Prepared> {
  const reg = row.registration_id === null ? undefined : await trx.selectFrom("registration")
    .select(["id", "person_id", "status", "shift_id", "task_id", "day_id", "signup_email"]).where("id", "=", row.registration_id).executeTakeFirst();
  if (!reg) return { drop: "registration" };
  if (!(WANTED_STATUS[row.kind] ?? []).includes(reg.status)) return { drop: "status" };
  const person = await activePerson(trx, reg.person_id);
  const to = person ? await recipient(trx, person.id, reg.signup_email) : null;
  if (!person || !to) return { drop: "address" };
  const lang = person.language;
  const a = await assignment(trx, lang, { shiftId: reg.shift_id, taskId: reg.task_id, dayId: reg.day_id, registrationId: reg.id });
  const name = firstName(person.name);
  const label = shortName(person.name);
  const myUrl = `${origin}/einsaetze`;
  if (row.kind === "cancelled") return texts.cancelled(lang, to, name, a);
  const manage = await mint("manage", { personId: person.id, registrationId: reg.id, expiresAt: manageExpiry(reg.id) });
  if (row.kind === "promoted") return texts.promoted(lang, to, name, a, manage, myUrl);
  if (row.kind === "assignment" || row.kind === "assignment_change") return preparePlanMail(trx, row.id, reg, { lang, to, name, a, manage, myUrl });
  const notMe = await mint("not_me", { personId: person.id, registrationId: reg.id, expiresAt: manageExpiry(reg.id) });
  return texts.signupConfirmation(lang, to, name, a, reg.status === "waitlisted", manage, notMe, { label, myUrl });
}

/** The mail tells the plan as it is when sent. Taken back before anyone was told: nothing to say. */
async function preparePlanMail(
  trx: Trx, rowId: number, reg: { id: number; shift_id: number | null }, m: { lang: Language; to: string; name: string; a: texts.Assignment; manage: string; myUrl: string },
): Promise<Prepared> {
  const plan = await planMail(trx, rowId, reg.id);
  if (plan.superseded) return { drop: "superseded" };
  if (!plan.toldBefore) return reg.shift_id === null ? { drop: "status" } : texts.assignment(m.lang, m.to, m.name, m.a, m.manage, m.myUrl);
  return texts.assignmentChange(m.lang, m.to, m.name, m.a, reg.shift_id !== null, m.manage, m.myUrl);
}

/** Reminder: the person's registered places that day (visible events), in time order; none left drops it. */
async function prepareReminder(trx: Trx, row: Row, mint: Mint): Promise<Prepared> {
  const person = await activePerson(trx, row.person_id);
  if (!person || row.day === null) return { drop: "person" };
  const regs = await trx.selectFrom("registration").innerJoin("event_day", "event_day.id", "registration.day_id")
    .innerJoin("event", "event.id", "event_day.event_id").leftJoin("shift", "shift.id", "registration.shift_id")
    .select(["registration.id", "registration.shift_id", "registration.task_id", "registration.day_id", "registration.signup_email"])
    .where("registration.person_id", "=", person.id).where("registration.status", "=", "registered")
    .where("event.visible", "=", true).where("event_day.day", "=", row.day)
    .orderBy(sql`shift.starts NULLS FIRST`).orderBy("registration.id").execute();
  if (regs.length === 0) return { drop: "status" };
  const to = await recipient(trx, person.id, regs[0]!.signup_email);
  if (!to) return { drop: "address" };
  // One connection: pg runs these queries one after the other; Promise.all keeps the time order of `regs`.
  const items = await Promise.all(regs.map(async (reg) => ({
    assignment: await assignment(trx, person.language, { shiftId: reg.shift_id, taskId: reg.task_id, dayId: reg.day_id, registrationId: reg.id }),
    manage: await mint("manage", { personId: person.id, registrationId: reg.id, expiresAt: manageExpiry(reg.id) }),
  })));
  return texts.reminder(person.language, to, firstName(person.name), items);
}

function prepare(trx: Trx, row: Row, origin: string, now: Date): Promise<Prepared> {
  const mint: Mint = async (purpose, t) => linkFor(origin, purpose, await issue(trx, { purpose, now, ...t }));
  if (row.kind === "reminder") return prepareReminder(trx, row, mint);
  if (row.kind === "verify_device" || row.kind === "add_email") return preparePersonLink(trx, row, mint, now);
  if (row.kind === "guest_verify" || row.kind === "recovery") return preparePendingLink(trx, row, mint, now);
  return prepareRegistrationMail(trx, row, origin, mint);
}

export interface DeliveryReport { sent: number; dropped: number; failed: number }

/** One failed attempt outside a claim: backoff, or drop after the last. Returns true when dropped. */
async function countFailure(db: TcwDb, id: number, status: string, now: Date): Promise<boolean> {
  const row = await db.selectFrom("mail_outbox").select("attempts").where("id", "=", id).executeTakeFirst();
  if (!row) return false;
  const attempts = row.attempts + 1;
  const final = attempts >= MAX_ATTEMPTS;
  const wait = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]!;
  await db.updateTable("mail_outbox").set({
    attempts, last_status: status, next_attempt_at: new Date(now.getTime() + wait), ...(final ? { dropped_at: now } : {}),
  }).where("id", "=", id).execute();
  return final;
}

type DeliverInput = { transport: MailTransport; origin: string; now: Date; limit?: number; log?: (message: string) => void };
type Claimed = { mail: OutgoingMail; attempts: number; kind: string };

/** Short transaction: lock, check, mint and render; or drop. Null when there is nothing to send. */
function claim(db: TcwDb, id: number, input: DeliverInput, report: DeliveryReport): Promise<Claimed | null> {
  return db.transaction().execute(async (trx) => {
    // Lock order (registrations.ts): persons first, as a merge does; the token insert below touches person rows.
    await lockPersonsShared(trx);
    const row = await trx.selectFrom("mail_outbox").select(["id", "kind", "to_email", "person_id", "registration_id", "pending_id", "day", "send_by", "attempts"])
      .where("id", "=", id).where("sent_at", "is", null).where("dropped_at", "is", null).where("next_attempt_at", "<=", input.now)
      .forUpdate().skipLocked().executeTakeFirst();
    if (!row) return null;
    const prepared: Prepared = row.send_by <= input.now ? { drop: "expired" } : await prepare(trx, row, input.origin, input.now);
    if ("drop" in prepared) {
      await trx.updateTable("mail_outbox").set({ dropped_at: input.now, last_status: prepared.drop }).where("id", "=", id).execute();
      report.dropped++;
      return null;
    }
    const attempts = row.attempts + 1;
    const wait = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]!;
    await trx.updateTable("mail_outbox").set({ attempts, next_attempt_at: new Date(input.now.getTime() + wait) }).where("id", "=", id).execute();
    return { mail: prepared, attempts, kind: row.kind };
  });
}

/**
 * Mails the provider took but whose "sent" could not be written (database error right after the hand-over).
 * The next run only writes the acknowledgement and never sends them again. In memory, per database: after a
 * process restart such a row is sent once more (shortcut: no provider-side idempotency key yet; add one when
 * the provider supports deduplication).
 */
const handedOver = new WeakMap<TcwDb, Map<number, Date>>();
const handedOverIn = (db: TcwDb): Map<number, Date> => {
  const known = handedOver.get(db);
  if (known) return known;
  const ids = new Map<number, Date>();
  handedOver.set(db, ids);
  return ids;
};

const markSent = (db: TcwDb, id: number, at: Date) =>
  db.updateTable("mail_outbox").set({ sent_at: at, last_status: "sent" }).where("id", "=", id).execute();

/** Outside any transaction: send, then mark sent, or record the failure. */
async function send(db: TcwDb, id: number, claimed: Claimed, input: DeliverInput, report: DeliveryReport): Promise<void> {
  try {
    await input.transport.send(claimed.mail);
  } catch (error) {
    const status = error instanceof MailSendError ? error.status : "error";
    const final = claimed.attempts >= MAX_ATTEMPTS;
    await db.updateTable("mail_outbox").set({ last_status: status, ...(final ? { dropped_at: input.now } : {}) }).where("id", "=", id).execute();
    report.failed++;
    input.log?.(`Mail ${id} (${claimed.kind}): Versand ${final ? "endgültig " : ""}fehlgeschlagen (${status})`);
    return;
  }
  // Handed over: from here on a failure is ours, not the provider's, and must not lead to a second send.
  report.sent++;
  try {
    await markSent(db, id, input.now);
  } catch (error) {
    handedOverIn(db).set(id, input.now);
    input.log?.(`Mail ${id} (${claimed.kind}): übergeben, Quittung fehlgeschlagen (${error instanceof Error ? error.name : "unbekannt"}); wird nur nachgetragen`);
  }
}

/** One row: claim, then send. A failure while preparing counts as an attempt with backoff. */
async function deliverOne(db: TcwDb, id: number, input: DeliverInput, report: DeliveryReport): Promise<void> {
  let claimed: Claimed | null;
  try {
    claimed = await claim(db, id, input, report);
  } catch (error) {
    report.failed++;
    const reason = error instanceof Error ? error.name : "unbekannt";
    const final = await countFailure(db, id, "prepare", input.now);
    input.log?.(`Mail ${id}: Vorbereitung ${final ? "endgültig " : ""}fehlgeschlagen (${reason})`);
    return;
  }
  if (claimed) await send(db, id, claimed, input, report);
}

/** Sends due mails (at most `limit`), one after the other. Returns counts; never throws for a single bad row. */
export async function deliverDue(db: TcwDb, input: DeliverInput): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, dropped: 0, failed: 0 };
  const pending = handedOverIn(db);
  await Promise.all([...pending].map(async ([id, at]) => {
    await markSent(db, id, at);
    pending.delete(id);
  }));
  const due = await db.selectFrom("mail_outbox").select("id").where("sent_at", "is", null).where("dropped_at", "is", null)
    .where("next_attempt_at", "<=", input.now).orderBy("id").limit(input.limit ?? 50).execute();
  // Sequential on purpose: one provider call at a time, and a row's claim must not wait on another's send.
  for (const { id } of due) await deliverOne(db, id, input, report);
  return report;
}

/** Daily: drops unsent rows past their deadline (also when mail is off) and removes rows older than 30 days. */
export async function purgeOutbox(db: TcwDb, now: Date): Promise<number> {
  await db.updateTable("mail_outbox").set({ dropped_at: now, last_status: "expired" })
    .where("sent_at", "is", null).where("dropped_at", "is", null).where("send_by", "<=", now).execute();
  const old = new Date(now.getTime() - KEEP_MS);
  const gone = await db.deleteFrom("mail_outbox").where((eb) => eb.or([eb("sent_at", "<", old), eb("dropped_at", "<", old)])).executeTakeFirst();
  return Number(gone.numDeletedRows);
}
