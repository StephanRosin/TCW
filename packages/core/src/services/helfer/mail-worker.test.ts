// Mail outbox and worker (C4a) against PostgreSQL. All persons and addresses are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import type { TcwDb } from "../../db/kysely.js";
import { openTestDb } from "../../db/test-db.js";
import { captureTransport } from "../../mail/transport.js";
import { mergePersons } from "../admin/persons-admin.js";
import { recover, requestRecovery, startGuest } from "./guests.js";
import { cancelAsMember, inspectToken, requestDeviceVerification, signUpMember } from "./identity.js";
import { deliverDue, purgeOutbox } from "./mail-worker.js";
import { deliver, TEST_ORIGIN, tokenIn, personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-05-01T08:00:00Z");
const IP = "198.51.100.7";
const MIN = 60_000;


const person = personWithEmail;

async function shift(db: TcwDb, max = 5, eventName = "Clubturnier"): Promise<number> {
  const { id: event } = await db.insertInto("event").values({ season: 2027, name: eventName, points: 1, visible: true }).returning("id").executeTakeFirstOrThrow();
  const { id: day } = await db.insertInto("event_day").values({ event_id: event, day: "2027-06-12" }).returning("id").executeTakeFirstOrThrow();
  return (await db.insertInto("shift").values({ day_id: day, label: "Bar", starts: "09:00", ends: "13:00", max }).returning("id").executeTakeFirstOrThrow()).id;
}

const signUp = (db: TcwDb, personId: number, shiftId: number, email: string) =>
  signUpMember(db, { mode: "direct", personId, shiftId, email, ip: IP, now: NOW });

const outbox = (db: TcwDb) => db.selectFrom("mail_outbox").selectAll().orderBy("id").execute();

test("outbox: queued with the change, no token and no text stored; the mail renders event, date and shift with working links", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const { result } = await signUp(db, lea, await shift(db), "lea@example.test");
    const [row] = await outbox(db);
    assert.deepEqual([row?.kind, row?.to_email, row?.registration_id], ["signup_confirmation", null, result.id]);
    assert.equal(await db.selectFrom("member_token").select("token_hash").executeTakeFirst(), undefined, "links are minted when sending");

    const [mail] = await deliver(db, NOW);
    assert.equal(mail?.subject, "Angemeldet: Clubturnier, Samstag, 12. Juni 2027 (Lea M.)");
    assert.match(mail!.text, /^Hallo Lea\n\nDu bist für diesen Einsatz eingetragen:\n\nClubturnier\nSamstag, 12\. Juni 2027\nBar, 09:00–13:00/);
    assert.ok(mail!.html.includes(`href="${TEST_ORIGIN}/link/manage#`));
    assert.equal((await inspectToken(db, tokenIn([mail!], "not_me"), "not_me", NOW))?.registrationId, result.id);
    assert.ok((await outbox(db))[0]?.sent_at);
    assert.deepEqual(await deliver(db, NOW), [], "sent once");
  });
});

test("worker: a failed send retries with backoff and new links, and gives up after 5 attempts", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await signUp(db, lea, await shift(db), "lea@example.test");
    const transport = captureTransport();
    transport.fail = "503";
    assert.deepEqual(await deliverDue(db, { transport, origin: TEST_ORIGIN, now: NOW }), { sent: 0, dropped: 0, failed: 1 });
    let [row] = await outbox(db);
    assert.deepEqual([row?.attempts, row?.last_status, row?.next_attempt_at], [1, "503", new Date(NOW.getTime() + MIN)]);
    assert.deepEqual(await deliverDue(db, { transport, origin: TEST_ORIGIN, now: NOW }), { sent: 0, dropped: 0, failed: 0 }, "not before the backoff");

    let at = NOW.getTime();
    for (const wait of [1, 5, 30, 120]) {
      at += wait * MIN;
      await deliverDue(db, { transport, origin: TEST_ORIGIN, now: new Date(at) });
    }
    [row] = await outbox(db);
    assert.equal(row?.attempts, 5);
    assert.ok(row?.dropped_at, "dropped after the fifth failure");
    assert.equal(transport.sent.length, 0);
  });
});

test("worker: a retry succeeds later; a mail past its deadline or for a changed registration is dropped, not sent", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const s = await shift(db);
    const { result } = await signUp(db, lea, s, "lea@example.test");
    const transport = captureTransport();
    transport.fail = "network";
    await deliverDue(db, { transport, origin: TEST_ORIGIN, now: NOW });
    transport.fail = null;
    await deliverDue(db, { transport, origin: TEST_ORIGIN, now: new Date(NOW.getTime() + MIN) });
    assert.equal(transport.sent.length, 1);

    // Cancelled before the confirmation went out: the confirmation is dropped, the cancellation goes.
    const rita = await person(db, "Rita Muster", "rita@example.test");
    const { result: other } = await signUp(db, rita, s, "rita@example.test");
    await db.updateTable("registration").set({ status: "cancelled" }).where("id", "=", other.id).execute();
    assert.deepEqual(await deliver(db, NOW), []);
    assert.equal((await outbox(db)).find((r) => r.registration_id === other.id)?.last_status, "status");

    // A device link queued while mail was off is not sent hours later.
    await db.insertInto("mail_outbox").values({ kind: "verify_device", to_email: "lea@example.test", person_id: lea, created_at: NOW, send_by: new Date(NOW.getTime() + 60 * MIN), next_attempt_at: NOW }).execute();
    assert.deepEqual(await deliver(db, new Date(NOW.getTime() + 2 * 60 * MIN)), []);
    assert.equal((await outbox(db)).at(-1)?.last_status, "expired");

    // Purge: rows go 30 days after they were sent or dropped.
    assert.equal(await purgeOutbox(db, new Date(NOW.getTime() + 29 * 24 * 60 * MIN)), 0);
    assert.equal(await purgeOutbox(db, new Date(NOW.getTime() + 31 * 24 * 60 * MIN)), 3);
    assert.ok(result.id);
  });
});

test("promotion and cancellation: the freed place mails the person moving up (with a manage link) and confirms the cancellation", async () => {
  await withDb(async (db) => {
    const s = await shift(db, 1);
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const beat = await person(db, "Beat Reserve", "beat@example.test");
    const own = await signUp(db, lea, s, "lea@example.test");
    await signUp(db, beat, s, "beat@example.test");
    const first = await deliver(db, NOW);
    assert.deepEqual(first.map((m) => m.subject.split(":")[0]), ["Angemeldet", "Reserveliste"]);

    await cancelAsMember(db, { registrationId: own.result.id, manageToken: tokenIn(first, "manage", "lea@example.test"), now: NOW });
    const mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => [m.to, m.subject.split(":")[0]]).sort(), [["beat@example.test", "Nachgerückt"], ["lea@example.test", "Abgemeldet"]]);
    assert.ok(await inspectToken(db, tokenIn(mails, "manage", "beat@example.test"), "manage", NOW));
  });
});

test("language: the stored language renders mails someone else triggers; a recovery mail follows the guest form, the member's only once redeemed", async () => {
  await withDb(async (db) => {
    const language = async (id: number) => (await db.selectFrom("person").select("language").where("id", "=", id).executeTakeFirstOrThrow()).language;
    const s = await shift(db, 1);
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const beat = await person(db, "Beat Reserve", "beat@example.test");
    const own = await signUpMember(db, { mode: "direct", personId: lea, shiftId: s, email: "lea@example.test", language: "it", ip: IP, now: NOW });
    await signUpMember(db, { mode: "direct", personId: beat, shiftId: s, email: "beat@example.test", language: "en", ip: IP, now: NOW });
    const first = await deliver(db, NOW);
    assert.deepEqual(first.map((m) => m.subject.split(":")[0]), ["Iscrizione confermata", "Reserve list"]);
    // Lea cancels without a language (no change); Beat moves up in English although Lea triggered it.
    await cancelAsMember(db, { registrationId: own.result.id, manageToken: tokenIn(first, "manage", "lea@example.test"), now: NOW });
    assert.equal(await language(lea), "it");
    const mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => [m.to, m.subject.split(":")[0]]).sort(), [["beat@example.test", "You're in"], ["lea@example.test", "Iscrizione annullata"]]);

    // Someone types Beat's name in French: the recovery mail is French, Beat's stored language stays until he confirms.
    const { handle } = await startGuest(db, { firstName: "Beat", lastName: "Reserve", email: "neu@example.test", signup: { mode: "direct", shiftId: s }, language: "fr", ip: IP, now: NOW });
    await requestRecovery(db, { handle, choice: 0, ip: IP, now: NOW });
    const [link] = await deliver(db, NOW);
    assert.deepEqual([link?.to, link?.subject], ["beat@example.test", "Confirmer ton inscription comme bénévole"]);
    assert.ok(link!.html.includes('<html lang="fr">'));
    assert.equal(await language(beat), "en");
    await recover(db, { token: tokenIn([link!], "recovery"), deviceToken: null, ip: IP, now: NOW });
    assert.equal(await language(beat), "fr");
  });
});

test("rendering: admin text is escaped in HTML; a guest link mail never echoes what the stranger typed", async () => {
  await withDb(async (db) => {
    const s = await shift(db, 5, "Bar & <Grill>");
    await startGuest(db, { firstName: "Klick http://evil.example", lastName: "<b>Spam</b>", email: "ziel@example.test", signup: { mode: "direct", shiftId: s, note: "Besuch www.evil.example" }, ip: IP, now: NOW });
    const [mail] = await deliver(db, NOW);
    assert.equal(mail?.to, "ziel@example.test");
    assert.ok(!/evil|Spam|Klick/.test(mail!.text + mail!.html), "no typed name or note");
    assert.ok(mail!.html.includes("Bar &amp; &lt;Grill&gt;"));
    assert.ok(mail!.text.includes("Bar & <Grill>"));
  });
});

test("collect mode: the mail lists the reported windows and says the assignment follows", async () => {
  await withDb(async (db) => {
    const { id: event } = await db.insertInto("event").values({ season: 2027, name: "Waidcup", points: 2, visible: true, mode: "collect" }).returning("id").executeTakeFirstOrThrow();
    const { id: day } = await db.insertInto("event_day").values({ event_id: event, day: "2027-08-14", need: 10 }).returning("id").executeTakeFirstOrThrow();
    const { id: morning } = await db.insertInto("availability_window").values({ day_id: day, label: "Vormittag", starts: "08:00", ends: "12:00", sort: 1 }).returning("id").executeTakeFirstOrThrow();
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await signUpMember(db, { mode: "collect", personId: lea, dayId: day, wholeDay: false, windowIds: [morning], email: "lea@example.test", ip: IP, now: NOW });
    const rita = await person(db, "Rita Muster", "rita@example.test");
    await signUpMember(db, { mode: "collect", personId: rita, dayId: day, wholeDay: true, windowIds: [], email: "rita@example.test", ip: IP, now: NOW });
    const mails = await deliver(db, NOW);
    assert.ok(mails.find((m) => m.to === "lea@example.test")?.text.includes("Samstag, 14. August 2027\nVormittag 08:00–12:00, die Einteilung folgt"));
    assert.ok(mails.find((m) => m.to === "rita@example.test")?.text.includes("Ganzer Tag, die Einteilung folgt"));
  });
});

test("worker: rows that cannot be prepared back off and never block the queue; bad window ids are refused up front", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const { id: dayId } = await db.selectFrom("shift").select("day_id as id").where("id", "=", s).executeTakeFirstOrThrow();
    // Collect mode for this check only; the queue below uses the direct shift.
    await db.updateTable("event").set({ mode: "collect" }).execute();
    await assert.rejects(startGuest(db, { firstName: "Gina", lastName: "Gast", email: "g@example.test", signup: { mode: "collect", dayId, wholeDay: false, windowIds: [1.5] }, ip: IP, now: NOW }), /Zeitfenster/);
    await db.updateTable("event").set({ mode: "direct" }).execute();
    // Rows that throw while preparing (a corrupt pending sign-up), queued ahead of a member's confirmation.
    for (let i = 0; i < 60; i++) {
      const { id } = await db.insertInto("pending_guest").values({ handle_hash: Buffer.alloc(32, i), name: "X", email: `x${i}@example.test`, signup: '{"mode":"collect","dayId":' + dayId + ',"windowIds":[1.5]}', created_at: NOW, expires_at: new Date(NOW.getTime() + 60 * MIN) }).returning("id").executeTakeFirstOrThrow();
      await db.insertInto("mail_outbox").values({ kind: "guest_verify", to_email: `x${i}@example.test`, pending_id: id, created_at: NOW, send_by: new Date(NOW.getTime() + 60 * MIN), next_attempt_at: NOW }).execute();
    }
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await signUp(db, lea, s, "lea@example.test");
    const sent = [...await deliver(db, NOW), ...await deliver(db, NOW)];
    assert.deepEqual(sent.map((m) => m.to), ["lea@example.test"]);
    const bad = (await outbox(db)).filter((r) => r.kind === "guest_verify");
    assert.ok(bad.every((r) => r.attempts === 1 && r.last_status === "prepare" && r.next_attempt_at > NOW));
  });
});

test("collect mode: a guest link whose day was deleted meanwhile goes without details, no retry", async () => {
  await withDb(async (db) => {
    const { id: event } = await db.insertInto("event").values({ season: 2027, name: "Waidcup", points: 2, visible: true, mode: "collect" }).returning("id").executeTakeFirstOrThrow();
    const { id: day } = await db.insertInto("event_day").values({ event_id: event, day: "2027-08-14", need: 10 }).returning("id").executeTakeFirstOrThrow();
    await startGuest(db, { firstName: "Gina", lastName: "Gast", email: "gina@example.test", signup: { mode: "collect", dayId: day, wholeDay: true, windowIds: [] }, ip: IP, now: NOW });
    await db.deleteFrom("event_day").where("id", "=", day).execute();
    const mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => m.to), ["gina@example.test"]);
    assert.ok(!mails[0]!.text.includes("Waidcup"));
    assert.equal((await outbox(db))[0]!.attempts, 1);
  });
});

test("worker: confirmed address preferred; inactive person, closed pending and a removed address drop the mail", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const lea = await person(db, "Lea Muster", "a-alt@example.test");
    await db.insertInto("person_email").values({ person_id: lea, email: "b-neu@example.test", verified_at: NOW }).execute();
    await signUp(db, lea, s, "a-alt@example.test");
    // As after a sign-up from a verified device without a typed address.
    await db.updateTable("registration").set({ signup_email: null }).execute();
    assert.deepEqual((await deliver(db, NOW)).map((m) => m.to), ["b-neu@example.test"], "no typed address: the confirmed one");

    const rita = await person(db, "Rita Muster", "rita@example.test");
    await requestDeviceVerification(db, { personId: rita, email: "rita@example.test", ip: IP, now: NOW });
    await db.deleteFrom("person_email").where("person_id", "=", rita).execute();
    const beat = await person(db, "Beat Muster", "beat@example.test");
    await signUp(db, beat, await shift(db), "beat@example.test");
    await db.updateTable("person").set({ active: false }).where("id", "=", beat).execute();
    const pending = await startGuest(db, { firstName: "Gina", lastName: "Gast", email: "gina@example.test", signup: { mode: "direct", shiftId: s }, ip: IP, now: NOW });
    await db.updateTable("pending_guest").set({ completed_at: NOW }).execute();
    assert.deepEqual(await deliver(db, NOW), []);
    const reasons = (await outbox(db)).filter((r) => r.dropped_at).map((r) => `${r.kind}:${r.last_status}`).sort();
    assert.deepEqual(reasons, ["guest_verify:pending", "signup_confirmation:address", "verify_device:address"]);
    assert.ok(pending.handle);
  });
});

test("no deadlock: the worker minting links while the same person is merged away", async () => {
  await withDb(async (db) => {
    const keep = await person(db, "Lea Muster", "lea@example.test");
    for (let i = 0; i < 12; i++) {
      // Imported, so the merge really runs (and races) instead of refusing at once.
      const gone = await person(db, `Lea Doppelt ${i}`, `d${i}@example.test`);
      await db.updateTable("person").set({ imported_at: NOW }).where("id", "=", gone).execute();
      await requestDeviceVerification(db, { personId: gone, email: `d${i}@example.test`, ip: `198.51.100.${i}`, now: NOW });
      const [report] = await Promise.all([
        deliverDue(db, { transport: captureTransport(), origin: TEST_ORIGIN, now: NOW }),
        mergePersons(db, gone, keep),
      ]);
      assert.equal(report.failed, 0, "the worker swallows errors, so a deadlock would show up as a failed row");
    }
  });
});

// Review 6bbe379, Befund 5: the provider took the mail, only writing "sent" failed. The next run must not send again.
test("worker: a failed acknowledgement after the hand-over never sends a second time", async () => {
  const { db, url, close } = await openTestDb();
  // As superuser on the throwaway database: the app role may not create triggers.
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  try {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await signUp(db, lea, await shift(db), "lea@example.test");
    await admin.query("CREATE FUNCTION helfer.test_fail_ack() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated'; END $$");
    await admin.query("CREATE TRIGGER test_fail_ack BEFORE UPDATE ON helfer.mail_outbox FOR EACH ROW WHEN (NEW.sent_at IS NOT NULL) EXECUTE FUNCTION helfer.test_fail_ack()");
    const transport = captureTransport();
    const report = await deliverDue(db, { transport, origin: TEST_ORIGIN, now: NOW });
    assert.deepEqual(report, { sent: 1, dropped: 0, failed: 0 }, "handed over counts as sent, not as a provider failure");
    assert.equal((await outbox(db))[0]?.sent_at, null);

    await admin.query("DROP TRIGGER test_fail_ack ON helfer.mail_outbox");
    await deliverDue(db, { transport, origin: TEST_ORIGIN, now: new Date(NOW.getTime() + 61_000) });
    assert.equal(transport.sent.length, 1, "one transport call for the one job");
    assert.ok((await outbox(db))[0]?.sent_at, "the acknowledgement is written afterwards");
  } finally {
    await admin.end();
    await close();
  }
});
