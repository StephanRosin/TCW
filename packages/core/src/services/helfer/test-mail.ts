// Test helpers: a throwaway database, synthetic persons, and the mail worker into a capture transport.
import type { TcwDb } from "../../db/kysely.js";
import { openTestDb } from "../../db/test-db.js";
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
  const pattern = new RegExp(`${TEST_ORIGIN}/link/${purpose}#([A-Za-z0-9_-]+)`);
  for (const mail of [...mails].reverse()) {
    const match = (to === undefined || mail.to === to) ? pattern.exec(mail.text) : null;
    if (match) return match[1]!;
  }
  throw new Error(`no ${purpose} link`);
}

export async function withDb(run: (db: TcwDb) => Promise<void>, max = 2): Promise<void> {
  const { db, close } = await openTestDb(max);
  try {
    await run(db);
  } finally {
    await close();
  }
}

/** A synthetic person with one address. */
export async function personWithEmail(db: TcwDb, name: string, email: string): Promise<number> {
  const { id } = await db.insertInto("person").values({ name }).returning("id").executeTakeFirstOrThrow();
  await db.insertInto("person_email").values({ person_id: id, email }).execute();
  return id;
}
