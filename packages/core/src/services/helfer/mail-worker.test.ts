// Mail outbox and worker (C4a) against PostgreSQL. All persons and addresses are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openTestDb } from "../../db/test-db.js";
import type { TcwDb } from "../../db/kysely.js";
import { captureTransport } from "../../mail/transport.js";
import { startGuest } from "./guests.js";
import { cancelAsMember, inspectToken, signUpMember } from "./identity.js";
import { deliverDue, purgeOutbox } from "./mail-worker.js";
import { deliver, TEST_ORIGIN, tokenIn } from "./test-mail.js";

const NOW = new Date("2027-05-01T08:00:00Z");
const IP = "198.51.100.7";
const MIN = 60_000;

async function withDb(run: (db: TcwDb) => Promise<void>): Promise<void> {
  const { db, close } = await openTestDb(2);
  try {
    await run(db);
  } finally {
    await close();
  }
}

async function person(db: TcwDb, name: string, email: string): Promise<number> {
  const { id } = await db.insertInto("person").values({ name }).returning("id").executeTakeFirstOrThrow();
  await db.insertInto("person_email").values({ person_id: id, email }).execute();
  return id;
}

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
    assert.equal(mail?.subject, "Angemeldet: Clubturnier, Samstag, 12. Juni 2027");
    assert.match(mail!.text, /^Hallo Lea\n\nDu bist für diesen Einsatz eingetragen:\n\nClubturnier\nSamstag, 12\. Juni 2027\nBar, 09:00–13:00/);
    assert.ok(mail!.html.includes(`href="${TEST_ORIGIN}/link/manage/`));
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
