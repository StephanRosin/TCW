/**
 * Mail outbox (C4a): domain functions queue a mail in the transaction of their change; the worker
 * (mail-worker.ts) mints the links, renders and sends it later. Nothing secret is stored here.
 */
import type { TcwDb } from "../../db/kysely.js";
import type { Trx } from "./registrations.js";

/** "reminder" is queued by reminders.ts directly (one per person and day), not through enqueueMail. */
export type MailKind = "signup_confirmation" | "verify_device" | "guest_verify" | "recovery" | "add_email" | "promoted" | "cancelled" | "reminder"
  | "assignment" | "assignment_change";

/** Link mails are worth sending only while the link could still be used; the others for a few days. */
const SEND_BY_MS: Record<MailKind, number> = {
  verify_device: 3_600_000, guest_verify: 3_600_000, recovery: 3_600_000, add_email: 3_600_000,
  signup_confirmation: 3 * 86_400_000, promoted: 86_400_000, cancelled: 3 * 86_400_000, reminder: 86_400_000,
  // A plan mail that could not go out within two days (mail off, outage) is stale: the plan may have moved on.
  assignment: 2 * 86_400_000, assignment_change: 2 * 86_400_000,
};

export interface MailRequest {
  kind: MailKind;
  /** The link's address (link mails). Registration mails leave it out: the worker picks the address. */
  to?: string;
  personId?: number;
  registrationId?: number;
  pendingId?: number;
  now: Date;
}

export async function enqueueMail(db: TcwDb | Trx, mail: MailRequest): Promise<void> {
  await db.insertInto("mail_outbox").values({
    kind: mail.kind, to_email: mail.to ?? null, person_id: mail.personId ?? null, registration_id: mail.registrationId ?? null,
    pending_id: mail.pendingId ?? null, created_at: mail.now, next_attempt_at: mail.now,
    send_by: new Date(mail.now.getTime() + SEND_BY_MS[mail.kind]),
  }).execute();
}
