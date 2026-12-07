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
import type { TcwDb } from "../../db/kysely.js";
import { lockPersonsShared } from "../admin/persons-admin.js";
import { MailSendError, type MailTransport, type OutgoingMail } from "../../mail/transport.js";
import { issue, LINK_MS, manageExpiry, type TokenPurpose } from "./identity.js";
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

type Row = { id: number; kind: string; to_email: string | null; person_id: number | null; registration_id: number | null; pending_id: number | null; send_by: Date; attempts: number };
type Prepared = OutgoingMail | { drop: string };

const DATE = new Intl.DateTimeFormat("de-CH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const hhmm = (time: string): string => time.slice(0, 5);
const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? "";

function dateText(day: string): string {
  return DATE.format(new Date(`${day}T00:00:00Z`));
}

/** What a registration (or a pending sign-up's target) is, as the mail shows it. */
async function assignment(trx: Trx, target: { shiftId: number | null; dayId: number; registrationId?: number; wholeDay?: boolean; windowIds?: number[] }): Promise<texts.Assignment> {
  const day = await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id")
    .select(["event.name", "event_day.day"]).where("event_day.id", "=", target.dayId).executeTakeFirstOrThrow();
  let what: string;
  if (target.shiftId !== null) {
    const shift = await trx.selectFrom("shift").select(["label", "starts", "ends"]).where("id", "=", target.shiftId).executeTakeFirstOrThrow();
    what = `${shift.label}, ${hhmm(shift.starts)}–${hhmm(shift.ends)}`;
  } else {
    const windows = target.registrationId !== undefined
      ? await trx.selectFrom("registration_window").innerJoin("availability_window", "availability_window.id", "registration_window.window_id")
        .select(["label", "starts", "ends"]).where("registration_window.registration_id", "=", target.registrationId).orderBy("availability_window.sort").execute()
      : target.windowIds?.length
        ? await trx.selectFrom("availability_window").select(["label", "starts", "ends"]).where("id", "in", target.windowIds).orderBy("sort").execute()
        : [];
    what = windows.length === 0
      ? "Ganzer Tag, die Einteilung folgt"
      : `${windows.map((w) => `${w.label} ${hhmm(w.starts)}–${hhmm(w.ends)}`).join(", ")}, die Einteilung folgt`;
  }
  return { event: day.name, date: dateText(day.day), what };
}

async function recipient(trx: Trx, personId: number, typed: string | null): Promise<string | null> {
  const rows = await trx.selectFrom("person_email").select(["email", "verified_at"]).where("person_id", "=", personId).orderBy("email").execute();
  if (typed && rows.some((r) => r.email === typed)) return typed;
  return (rows.find((r) => r.verified_at !== null) ?? rows[0])?.email ?? null;
}

async function activePerson(trx: Trx, personId: number | null) {
  if (personId === null) return undefined;
  return trx.selectFrom("person").select(["id", "name"]).where("id", "=", personId).where("active", "=", true).executeTakeFirst();
}

async function openPending(trx: Trx, pendingId: number | null, now: Date) {
  if (pendingId === null) return undefined;
  return trx.selectFrom("pending_guest").select(["id", "signup", "expires_at"]).where("id", "=", pendingId)
    .where("completed_at", "is", null).where("expires_at", ">", now).executeTakeFirst();
}

async function pendingAssignment(trx: Trx, signup: string): Promise<texts.Assignment | null> {
  const s = JSON.parse(signup) as { mode: string; shiftId?: number; dayId?: number; wholeDay?: boolean; windowIds?: number[] };
  if (s.mode === "direct" && s.shiftId !== undefined) {
    const shift = await trx.selectFrom("shift").select("day_id").where("id", "=", s.shiftId).executeTakeFirst();
    return shift ? assignment(trx, { shiftId: s.shiftId, dayId: shift.day_id }) : null;
  }
  return s.dayId === undefined ? null : assignment(trx, { shiftId: null, dayId: s.dayId, wholeDay: s.wholeDay, windowIds: s.windowIds });
}

async function prepare(trx: Trx, row: Row, origin: string, now: Date): Promise<Prepared> {
  const linkExpiry = new Date(now.getTime() + LINK_MS);
  const mint = async (purpose: TokenPurpose, t: { personId: number | null; registrationId?: number; pendingId?: number; email?: string; expiresAt: Date | ReturnType<typeof manageExpiry> }) =>
    linkFor(origin, purpose, await issue(trx, { purpose, now, ...t }));

  if (row.kind === "verify_device" || row.kind === "add_email") {
    const person = await activePerson(trx, row.person_id);
    if (!person || !row.to_email) return { drop: "person" };
    // A device link only to an address the person still holds (the extra address is new by design).
    const holds = await trx.selectFrom("person_email").select("email").where("person_id", "=", person.id).where("email", "=", row.to_email).executeTakeFirst();
    if (row.kind === "verify_device" && !holds) return { drop: "address" };
    const link = await mint(row.kind, { personId: person.id, email: row.to_email, expiresAt: linkExpiry });
    return row.kind === "verify_device" ? texts.verifyDevice(row.to_email, link) : texts.addEmail(row.to_email, link);
  }
  if (row.kind === "guest_verify" || row.kind === "recovery") {
    const pending = await openPending(trx, row.pending_id, now);
    if (!pending || !row.to_email) return { drop: "pending" };
    const person = row.kind === "recovery" ? await activePerson(trx, row.person_id) : null;
    if (row.kind === "recovery" && !person) return { drop: "person" };
    const link = await mint(row.kind, { personId: person?.id ?? null, pendingId: pending.id, email: row.to_email, expiresAt: pending.expires_at });
    const a = await pendingAssignment(trx, pending.signup);
    return row.kind === "guest_verify" ? texts.guestVerify(row.to_email, a, link) : texts.recovery(row.to_email, a, link);
  }

  // Registration mails.
  const reg = row.registration_id === null ? undefined : await trx.selectFrom("registration")
    .select(["id", "person_id", "status", "shift_id", "day_id", "signup_email"]).where("id", "=", row.registration_id).executeTakeFirst();
  if (!reg) return { drop: "registration" };
  const wanted = { signup_confirmation: ["registered", "waitlisted"], promoted: ["registered"], cancelled: ["cancelled"] }[row.kind] ?? [];
  if (!wanted.includes(reg.status)) return { drop: "status" };
  const person = await activePerson(trx, reg.person_id);
  const to = person ? await recipient(trx, person.id, reg.signup_email) : null;
  if (!person || !to) return { drop: "address" };
  const a = await assignment(trx, { shiftId: reg.shift_id, dayId: reg.day_id, registrationId: reg.id });
  const name = firstName(person.name);
  if (row.kind === "cancelled") return texts.cancelled(to, name, a);
  const manage = await mint("manage", { personId: person.id, registrationId: reg.id, expiresAt: manageExpiry(reg.id) });
  if (row.kind === "promoted") return texts.promoted(to, name, a, manage);
  const notMe = await mint("not_me", { personId: person.id, registrationId: reg.id, expiresAt: manageExpiry(reg.id) });
  return texts.signupConfirmation(to, name, a, reg.status === "waitlisted", manage, notMe);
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

/** Sends due mails (at most `limit`). Returns counts; never throws for a single bad row. */
export async function deliverDue(db: TcwDb, input: { transport: MailTransport; origin: string; now: Date; limit?: number; log?: (message: string) => void }): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, dropped: 0, failed: 0 };
  const due = await db.selectFrom("mail_outbox").select("id").where("sent_at", "is", null).where("dropped_at", "is", null)
    .where("next_attempt_at", "<=", input.now).orderBy("id").limit(input.limit ?? 50).execute();
  for (const { id } of due) {
    let claimed: { mail: OutgoingMail; attempts: number; kind: string } | null;
    try {
      claimed = await db.transaction().execute(async (trx) => {
        // Lock order (registrations.ts): persons first, as a merge does; the token insert below touches person rows.
        await lockPersonsShared(trx);
        const row = await trx.selectFrom("mail_outbox").select(["id", "kind", "to_email", "person_id", "registration_id", "pending_id", "send_by", "attempts"])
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
    } catch (error) {
      // Counts as an attempt with backoff, so a row that cannot be prepared never blocks the head of the queue.
      report.failed++;
      const reason = error instanceof Error ? error.name : "unbekannt";
      const final = await countFailure(db, id, "prepare", input.now);
      input.log?.(`Mail ${id}: Vorbereitung ${final ? "endgültig " : ""}fehlgeschlagen (${reason})`);
      continue;
    }
    if (!claimed) continue;
    try {
      await input.transport.send(claimed.mail);
      await db.updateTable("mail_outbox").set({ sent_at: input.now, last_status: "sent" }).where("id", "=", id).execute();
      report.sent++;
    } catch (error) {
      const status = error instanceof MailSendError ? error.status : "error";
      const final = claimed.attempts >= MAX_ATTEMPTS;
      await db.updateTable("mail_outbox").set({ last_status: status, ...(final ? { dropped_at: input.now } : {}) }).where("id", "=", id).execute();
      report.failed++;
      input.log?.(`Mail ${id} (${claimed.kind}): Versand ${final ? "endgültig " : ""}fehlgeschlagen (${status})`);
    }
  }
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
