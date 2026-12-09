// Helfer admin (C7b) against PostgreSQL: registrations list, bulk status changes, mails. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { adminChangeStatus, eventRegistrations, moveRegistration } from "./manage.js";
import { signUpCollect, signUpDirect } from "./registrations.js";
import { deliver, personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-01T08:00:00Z");
const ADMIN = 7;
const base = { season: 2027, points: 1, visible: true, cancelCutoffHours: 48, signupsCloseAt: null } as const;

test("manage: list with reserve positions; bulk outcomes, cancel and promotion with their mails; refusals per row", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Clubturnier", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const shift = await saveShift(db, { dayId: day, label: "Früh", starts: "09:00", ends: "12:00", min: 1, max: 2 }, NOW);
    const ids: number[] = [];
    for (const name of ["Lea Muster", "Tom Muster", "Ana Beispiel", "Ben Beispiel"]) {
      const personId = await personWithEmail(db, name, `${name.split(" ")[0]!.toLowerCase()}@example.test`);
      ids.push((await signUpDirect(db, { personId, shiftId: shift, verified: true, now: NOW })).id);
    }
    const [lea, tom, ana, ben] = ids as [number, number, number, number];
    let list = await eventRegistrations(db, event);
    assert.deepEqual(list.map((r) => [r.name, r.status, r.waitlistPosition]), [
      ["Lea Muster", "registered", null], ["Tom Muster", "registered", null], ["Ana Beispiel", "waitlisted", 1], ["Ben Beispiel", "waitlisted", 2],
    ]);
    assert.equal(list[0]!.shift, "Früh, 09:00–12:00");

    // Ben jumps the queue by hand while full: refused as full, then allowed with overCapacity.
    let r = await adminChangeStatus(db, { registrationIds: [ben], to: "registered", adminId: ADMIN, now: NOW });
    assert.deepEqual(r, [{ id: ben, ok: false, error: "Diese Schicht ist voll.", full: true }]);
    r = await adminChangeStatus(db, { registrationIds: [ben], to: "registered", adminId: ADMIN, now: NOW, overCapacity: true });
    assert.equal(r[0]!.ok, true);

    // Admin cancels Tom: one cancel mail; Ana is promoted automatically (her mail comes from the promotion).
    r = await adminChangeStatus(db, { registrationIds: [tom], to: "cancelled", adminId: ADMIN, now: NOW });
    assert.deepEqual(r, [{ id: tom, ok: true, status: "cancelled", promoted: [] }], "3 occupy with max 2: nobody moves up");
    // Back to registered while Tom holds a shift at the same time: a clash, not a full shift, so no override is offered.
    const parallel = await saveShift(db, { dayId: day, label: "Kasse", starts: "10:00", ends: "11:00", min: 0, max: 5 }, NOW);
    const tomPerson = (await db.selectFrom("registration").select("person_id").where("id", "=", tom).executeTakeFirstOrThrow()).person_id;
    await signUpDirect(db, { personId: tomPerson, shiftId: parallel, verified: true, now: NOW });
    r = await adminChangeStatus(db, { registrationIds: [tom], to: "registered", adminId: ADMIN, now: NOW });
    assert.deepEqual(r, [{ id: tom, ok: false, error: "Du bist zu dieser Zeit schon für eine andere Schicht eingetragen." }]);

    // Bulk outcome: an illegal row is refused, the others go through.
    r = await adminChangeStatus(db, { registrationIds: [lea, ben, tom], to: "completed", adminId: ADMIN, now: NOW });
    assert.deepEqual(r.map((x) => x.ok), [true, true, false]);
    assert.match((r[2] as { error: string }).error, /nicht erlaubt/);

    const mails = await db.selectFrom("mail_outbox").select(["kind", "registration_id"]).orderBy("id").execute();
    assert.deepEqual(mails.map((m) => [m.kind, m.registration_id]).filter(([k]) => k !== "signup_confirmation"),
      [["promoted", ben], ["cancelled", tom]]);
    const history = await db.selectFrom("registration_history").select(["actor_kind", "actor_admin_id"]).where("registration_id", "=", lea).orderBy("id", "desc").executeTakeFirstOrThrow();
    assert.deepEqual(history, { actor_kind: "admin", actor_admin_id: ADMIN });

    list = await eventRegistrations(db, event);
    assert.deepEqual(list.find((x) => x.id === ana)!.waitlistPosition, 1);
    await assert.rejects(adminChangeStatus(db, { registrationIds: [], to: "completed", adminId: ADMIN, now: NOW }), /1 bis 500/);
    await assert.rejects(eventRegistrations(db, 999_999), /gibt es nicht/);
  });
});

test("manage: no second mail from races, repeats or restores; no cancel mail after the day; positions per shift", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const grill = await saveShift(db, { dayId: day, label: "Grill", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const sign = async (name: string, shiftId: number) =>
      (await signUpDirect(db, { personId: await personWithEmail(db, name, `${name.split(" ")[0]!.toLowerCase()}@example.test`), shiftId, verified: true, now: NOW })).id;
    const lea = await sign("Lea Muster", bar);
    const tom = await sign("Tom Muster", bar); // reserve 1 on Bar
    const ana = await sign("Ana Beispiel", grill);
    const ben = await sign("Ben Beispiel", grill); // reserve 1 on Grill, not 2
    const list = await eventRegistrations(db, event);
    assert.deepEqual(list.filter((r) => r.status === "waitlisted").map((r) => [r.name, r.waitlistPosition]), [["Tom Muster", 1], ["Ben Beispiel", 1]]);
    const outbox = async () => (await db.selectFrom("mail_outbox").select(["kind", "registration_id"]).where("kind", "<>", "signup_confirmation").orderBy("id").execute())
      .map((m) => [m.kind, m.registration_id]);

    // Two admins cancel Ana at the same moment, the same id twice in one call too: one cancel mail; Ben moves up once.
    await Promise.all([
      adminChangeStatus(db, { registrationIds: [ana, ana], to: "cancelled", adminId: ADMIN, now: NOW }),
      adminChangeStatus(db, { registrationIds: [ana], to: "cancelled", adminId: 8, now: NOW }),
    ]);
    assert.deepEqual(await outbox(), [["promoted", ben], ["cancelled", ana]]);
    // Cancelling again and restoring a cancellation send nothing.
    await adminChangeStatus(db, { registrationIds: [ana], to: "cancelled", adminId: ADMIN, now: NOW });
    await adminChangeStatus(db, { registrationIds: [ana], to: "registered", adminId: ADMIN, now: NOW, overCapacity: true });
    assert.equal((await outbox()).length, 2);
    // After the day: a cancel is a correction, no mail.
    const after = new Date("2027-06-22T08:00:00Z");
    await adminChangeStatus(db, { registrationIds: [lea], to: "cancelled", adminId: ADMIN, now: after });
    assert.equal((await outbox()).length, 2);
    assert.ok(tom > 0);
  }, 4);
});

test("move: to a free shift of the event, reserve of the old shift moves up, one mail; full, clash and wrong targets refused", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const grill = await saveShift(db, { dayId: day, label: "Grill", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const early = await saveShift(db, { dayId: day, label: "Aufbau", starts: "15:00", ends: "17:00", min: 0, max: 5 }, NOW);
    const other = await saveEvent(db, { ...base, name: "Anderer", mode: "direct" });
    const otherDay = await saveDay(db, { eventId: other, day: "2027-06-21", need: null }, NOW);
    const foreign = await saveShift(db, { dayId: otherDay, label: "X", starts: "10:00", ends: "11:00", min: 0, max: 5 }, NOW);
    const sign = async (name: string, shiftId: number) =>
      (await signUpDirect(db, { personId: await personWithEmail(db, name, `${name.split(" ")[0]!.toLowerCase()}@example.test`), shiftId, verified: true, now: NOW })).id;
    const lea = await sign("Lea Muster", bar);
    const tom = await sign("Tom Muster", bar); // reserve
    const ana = await sign("Ana Beispiel", grill);
    await deliver(db, NOW);

    await assert.rejects(moveRegistration(db, { registrationId: lea, toShiftId: grill, adminId: ADMIN, now: NOW }), /voll/);
    await assert.rejects(moveRegistration(db, { registrationId: lea, toShiftId: foreign, adminId: ADMIN, now: NOW }), /nicht zu diesem Anlass/);
    await assert.rejects(moveRegistration(db, { registrationId: tom, toShiftId: early, adminId: ADMIN, now: NOW }), /Nur eingetragene/);
    const { promoted } = await moveRegistration(db, { registrationId: lea, toShiftId: early, adminId: ADMIN, now: NOW });
    assert.deepEqual(promoted, [tom]);
    const row = await db.selectFrom("registration").select(["shift_id", "status"]).where("id", "=", lea).executeTakeFirstOrThrow();
    assert.deepEqual(row, { shift_id: early, status: "registered" });
    await moveRegistration(db, { registrationId: ana, toShiftId: early, adminId: ADMIN, now: NOW });
    // Tom, promoted into Bar, is moved on to the free Grill: his own old shift is no clash.
    await moveRegistration(db, { registrationId: tom, toShiftId: grill, adminId: ADMIN, now: NOW });
    // Ana holds Aufbau 15–17; a second registration of hers cannot move to Kasse 16–18.
    const kasse = await saveShift(db, { dayId: day, label: "Kasse", starts: "16:00", ends: "18:00", min: 0, max: 5 }, NOW);
    const late = await saveShift(db, { dayId: day, label: "Abbau", starts: "22:00", ends: "23:00", min: 0, max: 5 }, NOW);
    const anaPerson = (await db.selectFrom("registration").select("person_id").where("id", "=", ana).executeTakeFirstOrThrow()).person_id;
    const anaLate = (await signUpDirect(db, { personId: anaPerson, shiftId: late, verified: true, now: NOW })).id;
    await assert.rejects(moveRegistration(db, { registrationId: anaLate, toShiftId: kasse, adminId: ADMIN, now: NOW }), /schon|gleichzeitig|überschneid/i);
    const mails = await deliver(db, NOW);
    // Each mail shows the shift as it is when sent: Tom's promotion and move both name Grill.
    assert.deepEqual(mails.filter((m) => m.subject.startsWith("Deine Einteilung")).map((m) => m.to).sort(), ["ana@example.test", "lea@example.test", "tom@example.test"]);
    assert.ok(mails.filter((m) => m.to === "tom@example.test").every((m) => /Grill/.test(m.text)));
    // Override: into the full Grill (Tom holds it, max 1); a clash stays refused even then.
    await assert.rejects(moveRegistration(db, { registrationId: lea, toShiftId: grill, adminId: ADMIN, now: NOW }), /voll/);
    await assert.rejects(moveRegistration(db, { registrationId: anaLate, toShiftId: kasse, adminId: ADMIN, now: NOW, overCapacity: true }), /schon/);
    // A full target with a reserve is "full" too: the move would jump the queue.
    const day2 = await saveDay(db, { eventId: event, day: "2027-06-21", need: null }, NOW);
    const sunday = await saveShift(db, { dayId: day2, label: "Sonntag", starts: "10:00", ends: "12:00", min: 0, max: 3 }, NOW);
    const max = await sign("Max Beispiel", sunday);
    await db.updateTable("registration").set({ status: "waitlisted", waitlisted_at: NOW }).where("id", "=", max).execute();
    await assert.rejects(moveRegistration(db, { registrationId: lea, toShiftId: sunday, adminId: ADMIN, now: NOW }), /voll/);
    await moveRegistration(db, { registrationId: lea, toShiftId: sunday, adminId: ADMIN, now: NOW, overCapacity: true });
    const moved = await db.selectFrom("registration").select(["shift_id", "day_id"]).where("id", "=", lea).executeTakeFirstOrThrow();
    assert.deepEqual(moved, { shift_id: sunday, day_id: day2 }, "the day follows the shift");
    const history = await db.selectFrom("registration_history").select("detail").where("registration_id", "=", lea).orderBy("id", "desc").executeTakeFirstOrThrow();
    assert.match(history.detail, /verschoben/);

    const cup = await saveEvent(db, { ...base, name: "Cup", mode: "collect" });
    const cupDay = await saveDay(db, { eventId: cup, day: "2027-07-03", need: null }, NOW);
    const ben = await personWithEmail(db, "Ben Beispiel", "ben@example.test");
    const benReg = await signUpCollect(db, { personId: ben, dayId: cupDay, wholeDay: true, windowIds: [], verified: true, now: NOW });
    await assert.rejects(moveRegistration(db, { registrationId: benReg.id, toShiftId: early, adminId: ADMIN, now: NOW }), /Schichtplaner/);
  });
});
