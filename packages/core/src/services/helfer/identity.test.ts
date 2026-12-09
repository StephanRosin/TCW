// Identity without login (C3b) against PostgreSQL. All persons and addresses are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openTestDb } from "../../db/test-db.js";
import type { TcwDb } from "../../db/kysely.js";
import { mergePersons } from "../admin/persons-admin.js";
import {
  cancelAsMember, devicePersons, forgetDevice, inspectToken, LIMITS, lookupByEmail, notMe, purgeIdentity,
  requestDeviceVerification, shortName, signUpMember, verifyDevice,
} from "./identity.js";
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

async function person(db: TcwDb, name: string, email?: string, extra: { active?: boolean; imported?: boolean } = {}): Promise<number> {
  const { id } = await db.insertInto("person").values({ name, active: extra.active ?? true, imported_at: extra.imported ? NOW : null })
    .returning("id").executeTakeFirstOrThrow();
  if (email) await db.insertInto("person_email").values({ person_id: id, email }).execute();
  return id;
}

/** A visible direct-mode event with one shift on 2027-06-12 09:00–13:00 (cutoff 48 h). */
async function shift(db: TcwDb, max = 5, date = "2027-06-12"): Promise<number> {
  const { id: event } = await db.insertInto("event").values({ season: 2027, name: "Testanlass", points: 1, visible: true }).returning("id").executeTakeFirstOrThrow();
  const { id: day } = await db.insertInto("event_day").values({ event_id: event, day: date }).returning("id").executeTakeFirstOrThrow();
  return (await db.insertInto("shift").values({ day_id: day, label: "Bar", starts: "09:00", ends: "13:00", max }).returning("id").executeTakeFirstOrThrow()).id;
}

const signUp = (db: TcwDb, personId: number, shiftId: number, extra: { email?: string | null; deviceToken?: string | null; ip?: string; now?: Date } = {}) =>
  signUpMember(db, { mode: "direct", personId, shiftId, email: extra.email ?? null, deviceToken: extra.deviceToken ?? null, ip: extra.ip ?? IP, now: extra.now ?? NOW });

async function verifiedDevice(db: TcwDb, personId: number, email: string, deviceToken: string | null = null): Promise<string> {
  await requestDeviceVerification(db, { personId, email, ip: IP, now: NOW });
  const result = await verifyDevice(db, { token: tokenIn(await deliver(db, NOW), "verify_device", email), deviceToken, ip: IP, now: NOW });
  return result!.deviceToken;
}

test("shortName: first name and the initial of the last word", () => {
  assert.equal(shortName("Lea Beispiel"), "Lea B.");
  assert.equal(shortName("Anna Lena von Muster"), "Anna M.");
  assert.equal(shortName("  Émile   ötzi "), "Émile Ö.");
  assert.equal(shortName("Mononym"), "Mononym");
});

test("lookup: case-insensitive, a family address shows each person short, inactive persons are hidden, the IP is limited", async () => {
  await withDb(async (db) => {
    const hans = await person(db, "Hans Muster", "familie@example.test");
    const lea = await person(db, "Lea Muster", "familie@example.test");
    await person(db, "Alt Muster", "familie@example.test", { active: false });
    const found = await lookupByEmail(db, { email: "  Familie@Example.TEST ", ip: IP, now: NOW });
    assert.deepEqual(found, [{ id: hans, label: "Hans M." }, { id: lea, label: "Lea M." }]);
    assert.deepEqual(await lookupByEmail(db, { email: "nobody@example.test", ip: IP, now: NOW }), []);
    for (let i = 2; i < LIMITS.lookupPerIpHour; i++) await lookupByEmail(db, { email: "x@example.test", ip: IP, now: NOW });
    await assert.rejects(lookupByEmail(db, { email: "x@example.test", ip: IP, now: NOW }), /Zu viele/);
  });
});

test("unverified sign-up needs an address the chosen person holds; it returns the confirmation with both links", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await person(db, "Rita Fremd", "rita@example.test");
    await assert.rejects(signUp(db, lea, s, { email: "rita@example.test" }), /gibt es nicht/);
    await assert.rejects(signUp(db, lea, s), /gibt es nicht/);
    const { result } = await signUp(db, lea, s, { email: "LEA@example.test" });
    assert.equal(result.status, "registered");
    const reg = await db.selectFrom("registration").select(["verified", "signup_email"]).where("id", "=", result.id).executeTakeFirstOrThrow();
    assert.deepEqual(reg, { verified: false, signup_email: "lea@example.test" });
    const mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => m.to), ["lea@example.test"]);
    const mail = { notMeToken: tokenIn(mails, "not_me"), manageToken: tokenIn(mails, "manage") };
    // Inspecting is read-only and repeatable; the link lives until 30 days after the event (2027-07-13 00:00 CEST).
    assert.equal((await inspectToken(db, mail.notMeToken, "not_me", NOW))?.label, "Lea M.");
    assert.equal((await inspectToken(db, mail.notMeToken, "not_me", NOW))?.registrationId, result.id);
    assert.equal(await inspectToken(db, mail.notMeToken, "manage", NOW), null, "purpose is checked");
    assert.ok(await inspectToken(db, mail.manageToken, "manage", new Date("2027-07-12T21:59:00Z")));
    assert.equal(await inspectToken(db, mail.manageToken, "manage", new Date("2027-07-12T22:00:00Z")), null);
    const stored = await db.selectFrom("member_token").select("token_hash").execute();
    assert.ok(stored.every((t) => !t.token_hash.toString("base64url").includes(mail.manageToken)), "only hashes are stored");
  });
});

test("'Das war ich nicht': two parallel clicks cancel once, also after the member cutoff, and leave an audit row", async () => {
  await withDb(async (db) => {
    const s = await shift(db, 1);
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await signUp(db, lea, s, { email: "lea@example.test" });
    const waiting = await signUp(db, await person(db, "Beat Reserve", "beat@example.test"), s, { email: "beat@example.test" });
    const mail = { notMeToken: tokenIn(await deliver(db, NOW), "not_me", "lea@example.test") };
    const late = new Date("2027-06-11T08:00:00Z"); // inside the 48 h cutoff
    const results = await Promise.all([notMe(db, { token: mail.notMeToken, ip: IP, now: late }), notMe(db, { token: mail.notMeToken, ip: IP, now: late })]);
    assert.equal(results.filter((r) => r !== null).length, 1);
    const reg = await db.selectFrom("registration").select("status").where("id", "=", waiting.result.id).executeTakeFirstOrThrow();
    assert.equal(reg.status, "waitlisted", "inside 24 h nobody is promoted automatically");
    const audit = await db.selectFrom("identity_audit").select(["action", "person_id"]).execute();
    assert.deepEqual(audit, [{ action: "not_me", person_id: lea }]);
    assert.equal(await inspectToken(db, mail.notMeToken, "not_me", late), null);
  }, 4);
});

test("verified device: one device knows a family, signs up without address, cancels; a verification link works once", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const hans = await person(db, "Hans Muster", "familie@example.test");
    const lea = await person(db, "Lea Muster", "familie@example.test");
    await requestDeviceVerification(db, { personId: hans, email: "familie@example.test", ip: IP, now: NOW });
    const token = tokenIn(await deliver(db, NOW), "verify_device");
    const first = await verifyDevice(db, { token, deviceToken: null, ip: IP, now: NOW });
    assert.equal(await verifyDevice(db, { token, deviceToken: null, ip: IP, now: NOW }), null, "single use");
    const device = await verifiedDevice(db, lea, "familie@example.test", first!.deviceToken);
    assert.equal(device, first!.deviceToken, "the same device learns the second person");
    assert.deepEqual((await devicePersons(db, device, NOW)).map((p) => p.label), ["Hans M.", "Lea M."]);
    const email = await db.selectFrom("person_email").select("verified_at").where("person_id", "=", hans).executeTakeFirstOrThrow();
    assert.deepEqual(email.verified_at, NOW);
    await assert.rejects(requestDeviceVerification(db, { personId: hans, email: "other@example.test", ip: IP, now: NOW }), /gibt es nicht/);

    const { result } = await signUp(db, lea, s, { deviceToken: device });
    assert.deepEqual((await deliver(db, NOW)).map((m) => m.to), ["familie@example.test"], "no typed address: the person's own address");
    assert.equal((await db.selectFrom("registration").select("verified").where("id", "=", result.id).executeTakeFirstOrThrow()).verified, true);
    await assert.rejects(cancelAsMember(db, { registrationId: result.id, now: NOW }), /gibt es nicht/);
    await cancelAsMember(db, { registrationId: result.id, deviceToken: device, now: NOW });
    assert.deepEqual((await deliver(db, NOW)).map((m) => m.subject), ["Abgemeldet: Testanlass, Samstag, 12. Juni 2027"]);

    await forgetDevice(db, device);
    assert.deepEqual(await devicePersons(db, device, NOW), []);
  });
});

test("management link: cancels the person's own registrations only", async () => {
  await withDb(async (db) => {
    const s = await shift(db);
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const rita = await person(db, "Rita Fremd", "rita@example.test");
    const own = await signUp(db, lea, s, { email: "lea@example.test" });
    const other = await signUp(db, rita, s, { email: "rita@example.test" });
    const ownMail = { manageToken: tokenIn(await deliver(db, NOW), "manage", "lea@example.test") };
    await assert.rejects(cancelAsMember(db, { registrationId: other.result.id, manageToken: ownMail.manageToken, now: NOW }), /gibt es nicht/);
    await cancelAsMember(db, { registrationId: own.result.id, manageToken: ownMail.manageToken, now: NOW });
    // Reusable until it expires (not single use).
    assert.ok(await inspectToken(db, ownMail.manageToken, "manage", NOW));
  });
});

test("unverified sign-ups are capped per address per day", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const day = (i: number) => `2027-06-${String(10 + i).padStart(2, "0")}`;
    for (let i = 0; i < LIMITS.signupPerEmail; i++) await signUp(db, lea, await shift(db, 5, day(i)), { email: "lea@example.test", ip: `198.51.100.${i}` });
    await assert.rejects(signUp(db, lea, await shift(db, 5, day(8)), { email: "lea@example.test", ip: "203.0.113.1" }), /Zu viele/);
    // Next day the window is new.
    await signUp(db, lea, await shift(db, 5, day(9)), { email: "lea@example.test", now: new Date("2027-05-02T08:00:00Z") });
  });
});

test("verified device: sign-up and cancel in a loop stop at the daily mail cap per person", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const device = await verifiedDevice(db, lea, "lea@example.test");
    const date = (i: number) => `2027-07-${String(1 + i).padStart(2, "0")}`;
    // Each sign-up and each cancellation queues one mail.
    for (let i = 0; i < LIMITS.mailsPerPersonDay / 2; i++) {
      const { result } = await signUp(db, lea, await shift(db, 5, date(i)), { deviceToken: device });
      await cancelAsMember(db, { registrationId: result.id, deviceToken: device, now: NOW });
    }
    await assert.rejects(signUp(db, lea, await shift(db, 5, date(20)), { deviceToken: device }), /Zu viele/);
    // A cancellation over the cap still goes through, only without its mail.
    const last = await db.selectFrom("registration").select("id").where("person_id", "=", lea).orderBy("id", "desc").executeTakeFirstOrThrow();
    await db.updateTable("registration").set({ status: "registered" }).where("id", "=", last.id).execute();
    const mailsBefore = (await db.selectFrom("mail_outbox").select("id").execute()).length;
    await cancelAsMember(db, { registrationId: last.id, deviceToken: device, now: NOW });
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", last.id).executeTakeFirstOrThrow()).status, "cancelled");
    assert.equal((await db.selectFrom("mail_outbox").select("id").execute()).length, mailsBefore);
    await signUp(db, lea, await shift(db, 5, date(21)), { deviceToken: device, now: new Date("2027-05-02T08:00:00Z") });
  });
});

test("merge moves verified devices; purge removes expired links and devices", async () => {
  await withDb(async (db) => {
    const member = await person(db, "Lea Muster", "lea@example.test");
    const guest = await person(db, "Lea Gast", "lea@example.test", { imported: true });
    const device = await verifiedDevice(db, guest, "lea@example.test");
    await mergePersons(db, guest, member);
    assert.deepEqual((await devicePersons(db, device, NOW)).map((p) => p.id), [member]);
    const later = new Date(NOW.getTime() + 400 * 24 * 3_600_000);
    assert.ok((await purgeIdentity(db, later)) >= 2);
    assert.deepEqual(await devicePersons(db, device, NOW), []);
  });
});

test("limits: wrong addresses count only per IP, so a stranger cannot lock someone out; the IP cap holds", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const s = await shift(db);
    for (let i = 0; i < LIMITS.signupPerPerson + 2; i++) {
      await assert.rejects(signUp(db, lea, s, { email: `wrong${i}@example.test`, ip: "203.0.113.9" }), /gibt es nicht/);
      await assert.rejects(requestDeviceVerification(db, { personId: lea, email: `wrong${i}@example.test`, ip: "203.0.113.9", now: NOW }), /gibt es nicht/);
    }
    // Lea herself, from another IP, is not blocked.
    assert.equal((await signUp(db, lea, s, { email: "lea@example.test", ip: "198.51.100.1" })).result.status, "registered");
    await requestDeviceVerification(db, { personId: lea, email: "lea@example.test", ip: "198.51.100.1", now: NOW });
    // The stranger's IP runs into its own cap.
    for (let i = LIMITS.signupPerPerson + 2; i < LIMITS.signupPerIp; i++) await assert.rejects(signUp(db, lea, s, { email: `x${i}@example.test`, ip: "203.0.113.9" }), /gibt es nicht/);
    await assert.rejects(signUp(db, lea, s, { email: "lea@example.test", ip: "203.0.113.9" }), /Zu viele/);
  });
});

test("links: purpose and expiry are checked when redeeming; a verified device mails only to the person's own address", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const device = await verifiedDevice(db, lea, "lea@example.test");
    await signUp(db, lea, await shift(db), { email: "lea@example.test" });
    assert.equal(await verifyDevice(db, { token: tokenIn(await deliver(db, NOW), "not_me"), deviceToken: null, ip: IP, now: NOW }), null, "a not_me link verifies nothing");
    await requestDeviceVerification(db, { personId: lea, email: "lea@example.test", ip: IP, now: NOW });
    const request = tokenIn(await deliver(db, NOW), "verify_device");
    assert.equal(await verifyDevice(db, { token: request, deviceToken: null, ip: IP, now: new Date(NOW.getTime() + 25 * 3_600_000) }), null, "expired after 24 h");
    await signUp(db, lea, await shift(db, 5, "2027-06-13"), { email: "fremd@example.test", deviceToken: device });
    assert.deepEqual((await deliver(db, NOW)).map((m) => m.to), ["lea@example.test"], "never to an address that is not the person's");
  });
});

test("'Das war ich nicht' after the shift started only logs", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const { result } = await signUp(db, lea, await shift(db), { email: "lea@example.test" });
    const mail = { notMeToken: tokenIn(await deliver(db, NOW), "not_me") };
    assert.deepEqual(await notMe(db, { token: mail.notMeToken, ip: IP, now: new Date("2027-06-12T08:00:00Z") }), { promoted: [] });
    const reg = await db.selectFrom("registration").select("status").where("id", "=", result.id).executeTakeFirstOrThrow();
    assert.equal(reg.status, "registered");
    const audit = await db.selectFrom("identity_audit").select("detail").executeTakeFirstOrThrow();
    assert.match(audit.detail, /begonnen/);
  });
});

test("no deadlock: verifying a device while the same person is merged away", async () => {
  await withDb(async (db) => {
    const member = await person(db, "Lea Muster", "lea@example.test");
    for (let i = 0; i < 15; i++) {
      const guest = await person(db, `Gast ${i}`, `gast${i}@example.test`, { imported: true });
      await requestDeviceVerification(db, { personId: guest, email: `gast${i}@example.test`, ip: `198.51.100.${i}`, now: NOW });
      const token = tokenIn(await deliver(db, NOW), "verify_device");
      const results = await Promise.allSettled([
        verifyDevice(db, { token, deviceToken: null, ip: IP, now: NOW }),
        mergePersons(db, guest, member),
      ]);
      for (const r of results) if (r.status === "rejected") assert.doesNotMatch(String(r.reason), /deadlock/i);
    }
  }, 4);
});
