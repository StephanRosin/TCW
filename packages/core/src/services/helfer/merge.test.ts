// Merging persons with helper registrations (C7d) against PostgreSQL. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergePersons } from "../admin/persons-admin.js";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { adminChangeStatus } from "./manage.js";
import { assign, publishDay } from "./planner.js";
import { signUpCollect, signUpDirect } from "./registrations.js";
import { personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-01T08:00:00Z");
const ADMIN = 7;
const base = { season: 2027, points: 1, visible: true, cancelCutoffHours: 48, signupsCloseAt: null } as const;

test("merge: registrations move; on the same place the better status wins and the freed place goes to the reserve", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 2 }, NOW);
    const grill = await saveShift(db, { dayId: day, label: "Grill", starts: "10:00", ends: "12:00", min: 0, max: 2 }, NOW);
    const cup = await saveEvent(db, { ...base, name: "Cup", mode: "collect" });
    const cupDay = await saveDay(db, { eventId: cup, day: "2027-07-03", need: 5 }, NOW);

    // The same human twice: an imported duplicate and the member who stays.
    const dup = await personWithEmail(db, "Lea Muster", "lea.alt@example.test");
    await db.updateTable("person").set({ imported_at: NOW }).where("id", "=", dup).execute();
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const other = await personWithEmail(db, "Tom Muster", "tom@example.test");
    const ana = await personWithEmail(db, "Ana Beispiel", "ana@example.test");

    const dupBar = (await signUpDirect(db, { personId: dup, shiftId: bar, verified: true, now: NOW })).id;
    const leaBar = (await signUpDirect(db, { personId: lea, shiftId: bar, verified: true, now: NOW })).id;
    const anaBar = (await signUpDirect(db, { personId: ana, shiftId: bar, verified: true, now: NOW })).id; // reserve
    const dupGrill = (await signUpDirect(db, { personId: dup, shiftId: grill, verified: true, now: NOW })).id;
    const dupCup = (await signUpCollect(db, { personId: dup, dayId: cupDay, wholeDay: true, windowIds: [], verified: true, now: NOW })).id;
    const leaCup = (await signUpCollect(db, { personId: lea, dayId: cupDay, wholeDay: true, windowIds: [], verified: true, now: NOW })).id;
    await adminChangeStatus(db, { registrationIds: [dupBar], to: "completed", adminId: 7, now: NOW });
    await db.insertInto("member_token").values({ token_hash: Buffer.alloc(32, 1), purpose: "manage", person_id: dup, registration_id: dupGrill, created_at: NOW, expires_at: NOW }).execute();
    assert.ok(other > 0);

    await mergePersons(db, dup, lea, { adminId: 7, now: NOW });

    const rows = await db.selectFrom("registration").select(["id", "person_id", "status"]).where("id", "in", [dupBar, leaBar, anaBar, dupGrill, dupCup, leaCup]).orderBy("id").execute();
    const status = Object.fromEntries(rows.map((r) => [r.id, [r.person_id, r.status]]));
    assert.deepEqual(status[dupBar], [lea, "completed"], "the outcome beats a plain place");
    assert.deepEqual(status[leaBar], [lea, "cancelled"]);
    assert.deepEqual(status[anaBar], [ana, "registered"], "the freed Bar place went to the reserve");
    assert.deepEqual(status[dupGrill], [lea, "registered"], "no twin: just moves");
    assert.deepEqual(status[leaCup], [lea, "registered"], "tie on a collect day: the surviving person's own stays");
    assert.deepEqual(status[dupCup], [lea, "cancelled"]);
    const history = await db.selectFrom("registration_history").select("detail").where("registration_id", "=", leaBar).orderBy("id", "desc").executeTakeFirstOrThrow();
    assert.match(history.detail, /zusammengeführt/);
    const token = await db.selectFrom("member_token").select("person_id").executeTakeFirstOrThrow();
    assert.equal(token.person_id, lea, "the manage link in old mails keeps working");
    const queued = await db.selectFrom("mail_outbox").select(["kind", "person_id", "registration_id"]).where("kind", "in", ["cancelled", "promoted"]).execute();
    assert.deepEqual(queued.map((m) => [m.kind, m.registration_id]), [["promoted", anaBar]], "no cancel mail for the merged twin");
    assert.equal(await db.selectFrom("person").select("id").where("id", "=", dup).executeTakeFirst(), undefined);
  });
});

test("merge ties: the told shift wins, then the earlier reserve place; queued mails move; guests merge into members", async () => {
  await withDb(async (db) => {
    const NOW2 = new Date("2027-06-01T08:00:00Z");
    const cup = await saveEvent(db, { ...base, name: "Cup", mode: "collect" });
    const day1 = await saveDay(db, { eventId: cup, day: "2027-07-03", need: 1 }, NOW2);
    const day2 = await saveDay(db, { eventId: cup, day: "2027-07-04", need: 0 }, NOW2);
    const court = await saveShift(db, { dayId: day1, label: "Platz", starts: "09:00", ends: "12:00", min: 0, max: 3 }, NOW2);
    // A guest record and the member who later appears in Fairgate.
    const guest = await personWithEmail(db, "Mia Muster", "mia.gast@example.test");
    await db.updateTable("person").set({ kind: "guest" }).where("id", "=", guest).execute();
    const member = await personWithEmail(db, "Mia Muster", "mia@example.test");
    const signCup = (personId: number, dayId: number, at: Date) =>
      signUpCollect(db, { personId, dayId, wholeDay: true, windowIds: [], verified: true, now: at });
    // Day 1: both registered, only the guest's row got a published shift.
    const guestDay1 = (await signCup(guest, day1, NOW2)).id;
    await assign(db, { registrationId: guestDay1, shiftId: court, taskId: null, adminId: ADMIN, now: NOW2 });
    await publishDay(db, { dayId: day1, adminId: ADMIN, now: NOW2 });
    await db.updateTable("event_day").set({ need: 5 }).where("id", "=", day1).execute();
    const memberDay1 = (await signCup(member, day1, NOW2)).id;
    // Day 2 (need 0): both on the reserve, the guest first.
    const guestDay2 = (await signCup(guest, day2, new Date("2027-06-01T09:00:00Z"))).id;
    const memberDay2 = (await signCup(member, day2, new Date("2027-06-01T10:00:00Z"))).id;
    const queued = await db.selectFrom("mail_outbox").select("id").where("person_id", "=", guest).execute();

    await mergePersons(db, guest, member, { adminId: ADMIN, now: NOW2 });

    const rows = await db.selectFrom("registration").select(["id", "status", "shift_id", "person_id"]).where("id", "in", [guestDay1, memberDay1, guestDay2, memberDay2]).orderBy("id").execute();
    const by = Object.fromEntries(rows.map((r) => [r.id, [r.status, r.shift_id, r.person_id]]));
    assert.deepEqual(by[guestDay1], ["registered", court, member], "the row with the published shift wins the tie");
    assert.deepEqual(by[memberDay1], ["cancelled", null, member]);
    assert.deepEqual(by[guestDay2], ["waitlisted", null, member], "the earlier reserve place wins");
    assert.deepEqual(by[memberDay2], ["cancelled", null, member]);
    const moved = await db.selectFrom("mail_outbox").select("person_id").where("id", "in", queued.length > 0 ? queued.map((q) => q.id) : [0]).execute();
    assert.ok(moved.every((m) => m.person_id === member), "queued mails follow the person");
    const survivor = await db.selectFrom("person").select("kind").where("id", "=", member).executeTakeFirstOrThrow();
    assert.equal(survivor.kind, "member");
  });
});

test("merge rank: the reserve beats no-show", async () => {
  await withDb(async (db) => {
    const NOW2 = new Date("2027-06-01T08:00:00Z");
    const event = await saveEvent(db, { ...base, name: "Fest2", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW2);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW2);
    const other = await personWithEmail(db, "Ola Platz", "ola@example.test");
    await signUpDirect(db, { personId: other, shiftId: bar, verified: true, now: NOW2 });
    const dup = await personWithEmail(db, "Ida Muster", "ida.alt@example.test");
    await db.updateTable("person").set({ imported_at: NOW2 }).where("id", "=", dup).execute();
    const ida = await personWithEmail(db, "Ida Muster", "ida@example.test");
    const idaBar = (await signUpDirect(db, { personId: ida, shiftId: bar, verified: true, now: NOW2 })).id; // reserve
    await db.updateTable("registration").set({ status: "no_show", waitlisted_at: null }).where("id", "=", idaBar).execute();
    const dupBar = (await signUpDirect(db, { personId: dup, shiftId: bar, verified: true, now: NOW2 })).id; // reserve
    await mergePersons(db, dup, ida, { adminId: ADMIN, now: NOW2 });
    const s = await db.selectFrom("registration").select(["id", "status"]).where("id", "in", [idaBar, dupBar]).orderBy("id").execute();
    assert.deepEqual(s.map((r) => r.status), ["cancelled", "waitlisted"]);
  });
});

for (const reserve of [false, true]) {
  test(`merge: Überschneidung mit ${reserve ? "Reserveplatz" : "fester Schicht"} lässt beide Buchungen stehen`, async () => {
    await withDb(async (db) => {
      const eventId = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
      const dayId = await saveDay(db, { eventId, day: "2027-06-20", need: null }, NOW);
      const bar = await saveShift(db, { dayId, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
      const grill = await saveShift(db, { dayId, label: "Grill", starts: "19:00", ends: "21:00", min: 0, max: 1 }, NOW);
      const dup = await personWithEmail(db, "Lea Muster", "alt@example.test");
      await db.updateTable("person").set({ imported_at: NOW }).where("id", "=", dup).execute();
      const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
      const book = (personId: number, shiftId: number) => signUpDirect(db, { personId, shiftId, verified: true, now: NOW });
      await book(dup, bar);
      if (reserve) await book(await personWithEmail(db, "Tom Muster", "tom@example.test"), grill);
      await book(lea, grill);
      const registrations = () => db.selectFrom("registration").selectAll().orderBy("id").execute();
      const before = await registrations();
      assert.equal(before.at(-1)?.status, reserve ? "waitlisted" : "registered");
      await assert.rejects(mergePersons(db, dup, lea, { adminId: ADMIN, now: NOW }), /Bar.*Grill/);
      assert.deepEqual(await registrations(), before);
    });
  });
}
