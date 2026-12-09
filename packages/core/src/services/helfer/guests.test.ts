// Guests and name-match recovery (C3c) against PostgreSQL. All persons and addresses are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openTestDb } from "../../db/test-db.js";
import type { TcwDb } from "../../db/kysely.js";
import {
  confirmAddEmail, GUEST_LIMITS, maskEmail, recover, requestAddEmail as queueAddEmail, requestRecovery as queueRecovery,
  sendGuestLink as queueGuestLink, startGuest, verifyGuest,
  type GuestSignup,
} from "./guests.js";
import { mergePersons } from "../admin/persons-admin.js";
import { devicePersons, lookupByEmail, purgeIdentity, requestDeviceVerification, signUpMember, type TokenPurpose } from "./identity.js";
import { deliver, tokenIn } from "./test-mail.js";

const NOW = new Date("2027-05-01T08:00:00Z");
const IP = "198.51.100.7";

async function withDb(run: (db: TcwDb) => Promise<void>, max = 2): Promise<void> {
  const { db, close } = await openTestDb(max);
  try {
    await run(db);
  } finally {
    await close();
  }
}

async function member(db: TcwDb, name: string, ...emails: string[]): Promise<number> {
  const { id } = await db.insertInto("person").values({ name, imported_at: NOW }).returning("id").executeTakeFirstOrThrow();
  for (const email of emails) await db.insertInto("person_email").values({ person_id: id, email }).execute();
  return id;
}

/** A visible direct-mode event with one shift on 2027-06-12 09:00–13:00. */
async function shift(db: TcwDb, max = 5, date = "2027-06-12"): Promise<number> {
  const { id: event } = await db.insertInto("event").values({ season: 2027, name: "Testanlass", points: 1, visible: true }).returning("id").executeTakeFirstOrThrow();
  const { id: day } = await db.insertInto("event_day").values({ event_id: event, day: date }).returning("id").executeTakeFirstOrThrow();
  return (await db.insertInto("shift").values({ day_id: day, label: "Bar", starts: "09:00", ends: "13:00", max }).returning("id").executeTakeFirstOrThrow()).id;
}

interface Link { to: string; token: string }

/** Sends what is queued and returns the link of that purpose, or null when no such mail went out. */
async function sentLink(db: TcwDb, purpose: TokenPurpose, now: Date): Promise<Link | null> {
  const mails = await deliver(db, now);
  const mail = mails.find((m) => m.text.includes(`/link/${purpose}#`));
  return mail ? { to: mail.to, token: tokenIn([mail], purpose) } : null;
}

async function start(db: TcwDb, signup: GuestSignup, extra: { first?: string; last?: string; email?: string; ip?: string; now?: Date } = {}) {
  const now = extra.now ?? NOW;
  const started = await startGuest(db, { firstName: extra.first ?? "Gina", lastName: extra.last ?? "Gast", email: extra.email ?? "gina@example.test", signup, ip: extra.ip ?? IP, now });
  return { ...started, mail: await sentLink(db, "guest_verify", now) };
}

async function sendGuestLink(db: TcwDb, input: { handle: string; now: Date }): Promise<Link> {
  await queueGuestLink(db, input);
  return (await sentLink(db, "guest_verify", input.now))!;
}

async function requestRecovery(db: TcwDb, input: { handle: string; choice: number; ip: string; now: Date }): Promise<Link> {
  await queueRecovery(db, input);
  return (await sentLink(db, "recovery", input.now))!;
}

async function requestAddEmail(db: TcwDb, input: { personId: number; email: string; deviceToken: string | null; now: Date }): Promise<Link> {
  await queueAddEmail(db, input);
  return (await sentLink(db, "add_email", input.now))!;
}

function tokenOf(link: Link | null): string {
  if (!link) throw new Error("no link mail");
  return link.token;
}

/** Recipients of the confirmations sent now. */
async function confirmations(db: TcwDb, now = NOW): Promise<string[]> {
  return (await deliver(db, now)).filter((m) => m.subject.startsWith("Angemeldet") || m.subject.startsWith("Reserveliste")).map((m) => m.to);
}

const registrations = (db: TcwDb, shiftId: number) =>
  db.selectFrom("registration").select(["person_id", "status", "verified"]).where("shift_id", "=", shiftId).execute();

test("maskEmail: fixed length, first character and top-level domain only", () => {
  assert.equal(maskEmail("franziska.mueller@example.ch"), "f•••@•••.ch");
  assert.equal(maskEmail("a@b.co.uk"), "a•••@•••.uk");
});

test("guest: no capacity while pending; the link creates the guest, verifies the device and signs up; the handle is no token", async () => {
  await withDb(async (db) => {
    const s = await shift(db, 1);
    const { handle, choices, mail } = await start(db, { mode: "direct", shiftId: s, note: "bringe Kuchen" });
    assert.deepEqual(choices, []);
    assert.equal(mail?.to, "gina@example.test");
    assert.deepEqual(await registrations(db, s), [], "a pending guest holds no place");
    assert.equal(await verifyGuest(db, { token: handle, deviceToken: null, ip: IP, now: NOW }), null, "the browser handle verifies nothing");

    const done = await verifyGuest(db, { token: tokenOf(mail), deviceToken: null, ip: IP, now: NOW });
    assert.ok(done && "result" in done.signup);
    assert.equal(done.signup.result.status, "registered");
    const guest = await db.selectFrom("person").select(["kind", "name"]).where("id", "=", done.personId).executeTakeFirstOrThrow();
    assert.deepEqual(guest, { kind: "guest", name: "Gina Gast" });
    assert.deepEqual(await registrations(db, s), [{ person_id: done.personId, status: "registered", verified: true }]);
    assert.deepEqual(await confirmations(db), ["gina@example.test"]);
    assert.deepEqual((await devicePersons(db, done.deviceToken, NOW)).map((p) => p.id), [done.personId]);
    // The address is known now: the normal sign-up finds the guest, the guest form refuses it.
    assert.deepEqual((await lookupByEmail(db, { email: "gina@example.test", ip: IP, now: NOW })).map((p) => p.id), [done.personId]);
    await assert.rejects(start(db, { mode: "direct", shiftId: s }), /kennen wir schon/);
    assert.equal(await verifyGuest(db, { token: tokenOf(mail), deviceToken: null, ip: IP, now: NOW }), null, "single use");
  });
});

test("guest: two pending sign-ups with the same name and address make one guest, also clicked in parallel", async () => {
  await withDb(async (db) => {
    const s1 = await shift(db);
    const s2 = await shift(db);
    const a = await start(db, { mode: "direct", shiftId: s1 });
    const b = await start(db, { mode: "direct", shiftId: s2 }, { first: "gina", last: "GAST" });
    const [ra, rb] = await Promise.all([
      verifyGuest(db, { token: tokenOf(a.mail), deviceToken: null, ip: IP, now: NOW }),
      verifyGuest(db, { token: tokenOf(b.mail), deviceToken: null, ip: IP, now: NOW }),
    ]);
    assert.equal(ra?.personId, rb?.personId);
    const guests = await db.selectFrom("person").select("id").where("kind", "=", "guest").execute();
    assert.equal(guests.length, 1);
  }, 4);
});

test("guest: a sign-up that fails at redeem leaves guest and device and says why; pending expires after 24 h", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const { mail } = await start(db, { mode: "direct", shiftId: s });
    const late = new Date("2027-06-12T08:00:00Z"); // shift started (10:00 Zurich)
    const expired = await verifyGuest(db, { token: tokenOf(mail), deviceToken: null, ip: IP, now: late });
    assert.equal(expired, null, "the link is only 24 h valid");

    const fresh = await start(db, { mode: "direct", shiftId: s }, { now: new Date("2027-06-12T07:30:00Z") });
    const done = await verifyGuest(db, { token: tokenOf(fresh.mail), deviceToken: null, ip: IP, now: late });
    assert.ok(done && "error" in done.signup, "the sign-up is refused");
    assert.equal((await devicePersons(db, done.deviceToken, late)).length, 1, "the guest and the device stay");

    assert.ok((await purgeIdentity(db, new Date("2027-06-14T00:00:00Z"))) >= 1);
    assert.equal((await db.selectFrom("pending_guest").select("id").execute()).length, 0);
  });
});

test("recovery: same name after normalisation shows masked addresses only; the link goes to the stored address and signs up the member", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const franzi = await member(db, "Franziska Müller", "franzi@example.ch", "f.mueller@example.org");
    await member(db, "Franziska Meier", "meier@example.ch");
    const { handle, choices, mail } = await start(db, { mode: "direct", shiftId: s }, { first: "franziska", last: "Mueller", email: "neu@example.test" });
    assert.equal(mail, null, "no guest link while a member matches");
    assert.deepEqual(choices, ["f•••@•••.org", "f•••@•••.ch"]);

    await assert.rejects(requestRecovery(db, { handle, choice: 5, ip: IP, now: NOW }), /angezeigten/);
    const link = await requestRecovery(db, { handle, choice: 1, ip: IP, now: NOW });
    assert.equal(link.to, "franzi@example.ch");

    const done = await recover(db, { token: tokenOf(link), deviceToken: null, ip: IP, now: NOW });
    assert.ok(done && "result" in done.signup);
    assert.equal(done.personId, franzi);
    assert.deepEqual(await confirmations(db), ["franzi@example.ch"], "confirmation to the stored address, not the typed one");
    assert.equal(done.typedEmail, "neu@example.test");
    assert.deepEqual(await registrations(db, s), [{ person_id: franzi, status: "registered", verified: true }]);
    assert.equal((await db.selectFrom("person").select("id").where("kind", "=", "guest").execute()).length, 0);
    const audit = await db.selectFrom("identity_audit").select("action").orderBy("id").execute();
    assert.deepEqual(audit.map((a) => a.action), ["recovery_requested", "recovery"]);
    // The pending sign-up is done: neither another recovery nor a guest link reopens it.
    await assert.rejects(sendGuestLink(db, { handle, now: NOW }), /abgelaufen/);

    // "Diese Adresse künftig auch erkennen?": only from the verified device; then the typed address finds her.
    await assert.rejects(requestAddEmail(db, { personId: franzi, email: "neu@example.test", deviceToken: null, now: NOW }), /gibt es nicht/);
    const add = await requestAddEmail(db, { personId: franzi, email: done.typedEmail!, deviceToken: done.deviceToken, now: NOW });
    assert.equal(add.to, "neu@example.test");
    assert.deepEqual(await confirmAddEmail(db, { token: tokenOf(add), ip: IP, now: NOW }), { personId: franzi });
    assert.deepEqual((await lookupByEmail(db, { email: "neu@example.test", ip: IP, now: NOW })).map((p) => p.id), [franzi]);
  });
});

test("recovery: 'Nein, ich bin Gast' makes a guest despite the namesake; caps per target are separate from sign-up", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    await member(db, "Gina Gast", "gina.member@example.ch");
    const first = await start(db, { mode: "direct", shiftId: s });
    assert.deepEqual(first.choices, ["g•••@•••.ch"]);
    const link = await sendGuestLink(db, { handle: first.handle, now: NOW });
    const done = await verifyGuest(db, { token: tokenOf(link), deviceToken: null, ip: IP, now: NOW });
    assert.ok(done && "result" in done.signup);

    for (let i = 0; i < GUEST_LIMITS.recoveryPerPerson; i++) {
      const { handle } = await start(db, { mode: "direct", shiftId: s }, { email: `x${i}@example.test`, ip: `203.0.113.${i}` });
      await requestRecovery(db, { handle, choice: 0, ip: `203.0.113.${i}`, now: NOW });
    }
    const { handle } = await start(db, { mode: "direct", shiftId: s }, { email: "y@example.test", ip: "203.0.113.99" });
    await assert.rejects(requestRecovery(db, { handle, choice: 0, ip: "203.0.113.99", now: NOW }), /Zu viele/);
  });
});

test("guest: an unknown shift is refused; a member the import created meanwhile is reused, not duplicated", async () => {
  await withDb(async (db) => {
    await assert.rejects(start(db, { mode: "direct", shiftId: 999_999 }), /gibt es nicht/);
    const s = await shift(db);
    const { mail } = await start(db, { mode: "direct", shiftId: s });
    const imported = await member(db, "Gina Gast", "gina@example.test");
    const done = await verifyGuest(db, { token: tokenOf(mail), deviceToken: null, ip: IP, now: NOW });
    assert.equal(done?.personId, imported);
    assert.equal((await db.selectFrom("person").select("id").where("kind", "=", "guest").execute()).length, 0);
  });
});

test("recovery: the member merged away meanwhile gives null, no error", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const old = await member(db, "Lea Muster", "lea.alt@example.ch");
    const kept = await member(db, "Lea Muster-Beispiel", "lea.b@example.ch");
    const { handle } = await start(db, { mode: "direct", shiftId: s }, { first: "Lea", last: "Muster", email: "lea.neu@example.test" });
    const link = await requestRecovery(db, { handle, choice: 0, ip: IP, now: NOW });
    await mergePersons(db, old, kept);
    assert.equal(await recover(db, { token: tokenOf(link), deviceToken: null, ip: IP, now: NOW }), null);
  });
});

test("recovery: the token deleted while recover waits for the person lock gives null, no error", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const lea = await member(db, "Lea Muster", "lea.alt@example.ch");
    const { handle } = await start(db, { mode: "direct", shiftId: s }, { first: "Lea", last: "Muster", email: "lea.neu@example.test" });
    const link = await requestRecovery(db, { handle, choice: 0, ip: IP, now: NOW });
    // Holds Lea's row lock like anonymisePerson does and deletes her tokens, then lets recover go on.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => { locked = resolve; });
    const holder = db.transaction().execute(async (trx) => {
      await trx.selectFrom("person").select("id").where("id", "=", lea).forUpdate().execute();
      await trx.deleteFrom("member_token").where("person_id", "=", lea).execute();
      locked();
      await held;
    });
    await isLocked;
    const recovering = recover(db, { token: tokenOf(link), deviceToken: null, ip: IP, now: NOW });
    // Gives recover time to read the token and queue on the lock.
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await holder;
    assert.equal(await recovering, null);
  }, 3);
});

test("guest form: implausible addresses and missing names are refused", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    for (const email of ["kein-at.example.ch", "a@b@example.ch", "a@example", "a@.ch", "a@example.", "a b@example.ch", `${"a".repeat(250)}@example.ch`]) {
      await assert.rejects(start(db, { mode: "direct", shiftId: s }, { email }), /gültige/, email);
    }
    await assert.rejects(start(db, { mode: "direct", shiftId: s }, { last: "  " }), /Vor- und Nachname/);
  });
});

test("review gaps: a done sign-up closes every link; burnt recovery caps leave sign-up open; the handle expires; inactive members never match", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const franzi = await member(db, "Franziska Müller", "franzi@example.ch");
    const { handle } = await start(db, { mode: "direct", shiftId: s }, { first: "Franziska", last: "Müller", email: "neu@example.test" });
    const guestLink = await sendGuestLink(db, { handle, now: NOW });
    const recoveryLink = await requestRecovery(db, { handle, choice: 0, ip: IP, now: NOW });
    assert.ok(await recover(db, { token: recoveryLink.token, deviceToken: null, ip: IP, now: NOW }));
    assert.equal(await verifyGuest(db, { token: guestLink.token, deviceToken: null, ip: IP, now: NOW }), null, "the guest link of a done sign-up");

    // Burn the recovery cap for Franziska; her normal sign-up and device verification still work.
    for (let i = 0; i < GUEST_LIMITS.recoveryPerPerson + 1; i++) {
      const next = await start(db, { mode: "direct", shiftId: s }, { first: "Franziska", last: "Müller", email: `f${i}@example.test`, ip: `203.0.113.${i}` });
      await queueRecovery(db, { handle: next.handle, choice: 0, ip: `203.0.113.${i}`, now: NOW }).catch(() => undefined);
    }
    const other = await shift(db, 5, "2027-06-13");
    assert.equal((await signUpMember(db, { mode: "direct", personId: franzi, shiftId: other, email: "franzi@example.ch", ip: "198.51.100.200", now: NOW })).result.status, "registered");
    await requestDeviceVerification(db, { personId: franzi, email: "franzi@example.ch", ip: "198.51.100.200", now: NOW });

    const late = await start(db, { mode: "direct", shiftId: s }, { email: "spaet@example.test" });
    await assert.rejects(queueGuestLink(db, { handle: late.handle, now: new Date(NOW.getTime() + 25 * 3_600_000) }), /abgelaufen/);

    await db.updateTable("person").set({ active: false }).where("id", "=", franzi).execute();
    const after = await start(db, { mode: "direct", shiftId: s }, { first: "Franziska", last: "Mueller", email: "noch@example.test" });
    assert.deepEqual(after.choices, [], "an inactive member is no match");
  });
});
