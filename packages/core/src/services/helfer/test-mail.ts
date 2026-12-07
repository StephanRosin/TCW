// Test helper: runs the mail worker into a capture transport and reads links out of the sent mails.
import type { TcwDb } from "../../db/kysely.js";
import { captureTransport, type OutgoingMail } from "../../mail/transport.js";
import type { TokenPurpose } from "./identity.js";
import { deliverDue } from "./mail-worker.js";

export const TEST_ORIGIN = "https://helfer.test";

/** Sends everything due at `now` and returns the mails. */
export async function deliver(db: TcwDb, now: Date): Promise<OutgoingMail[]> {
  const transport = captureTransport();
  await deliverDue(db, { transport, origin: TEST_ORIGIN, now });
  return transport.sent;
}

/** The token of the last link with this purpose (optionally in a mail to `to`). */
export function tokenIn(mails: OutgoingMail[], purpose: TokenPurpose, to?: string): string {
  const pattern = new RegExp(`${TEST_ORIGIN}/link/${purpose}/([A-Za-z0-9_-]+)`);
  for (const mail of [...mails].reverse()) {
    const match = (to === undefined || mail.to === to) ? pattern.exec(mail.text) : null;
    if (match) return match[1]!;
  }
  throw new Error(`no ${purpose} link`);
}
