// Shift planner (C6b) against PostgreSQL: draft vs. published, limits, availability, publish mails, tasks. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { TcwDb } from "../../db/kysely.js";
import { assign, covers, OUTSIDE_AVAILABILITY, plannerDay, publishDay } from "./planner.js";
import { changeStatus, signUpCollect, signUpDirect } from "./registrations.js";
import { copyNeeds, saveTask, setShiftNeeds } from "./tasks.js";
import { deliver, personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-01T08:00:00Z");
const ADMIN = 7;

/** A Waidcup day with windows Vormittag/Abend, shifts 09–13 and 17–21 and tasks Bar 2 / Grill 1 on the morning. */
async function cupDay(db: TcwDb, date = "2027-07-03") {
  const { id: event } = await db.insertInto("event").values({ season: 2027, name: "Waidcup", points: 2, visible: true, mode: "collect" }).returning("id").executeTakeFirstOrThrow();
  const { id: day } = await db.insertInto("event_day").values({ event_id: event, day: date, need: 10 }).returning("id").executeTakeFirstOrThrow();
  const win = async (label: string, starts: string, ends: string) =>
    (await db.insertInto("availability_window").values({ day_id: day, label, starts, ends }).returning("id").executeTakeFirstOrThrow()).id;
  const morningWin = await win("Vormittag", "09:00", "13:00");
  const eveningWin = await win("Abend", "17:00", "21:00");
  const shift = async (label: string, starts: string, ends: string) =>
    (await db.insertInto("shift").values({ day_id: day, label, starts, ends, max: 5 }).returning("id").executeTakeFirstOrThrow()).id;
  const morning = await shift("Früh", "09:00", "13:00");
  const evening = await shift("Spät", "17:00", "21:00");
  const bar = await saveTask(db, { name: "Bar" });
  const grill = await saveTask(db, { name: "Grill" });
  await setShiftNeeds(db, morning, [{ taskId: bar, count: 2 }, { taskId: grill, count: 1 }]);
  return { event, day, morningWin, eveningWin, morning, evening, bar, grill };
}

async function report(db: TcwDb, name: string, dayId: number, windowIds: number[]): Promise<number> {
  const personId = await personWithEmail(db, name, `${name.split(" ")[0]!.toLowerCase()}@example.test`);
  return (await signUpCollect(db, { personId, dayId, wholeDay: windowIds.length === 0, windowIds, verified: true, now: NOW })).id;
}

test("planner: draft is invisible until published; limits per shift and task; availability needs an override", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const lea = await report(db, "Lea Muster", c.day, [c.morningWin]);
    const tom = await report(db, "Tom Muster", c.day, [c.morningWin]);
    const ana = await report(db, "Ana Beispiel", c.day, [c.eveningWin]);
    const ben = await report(db, "Ben Beispiel", c.day, []);
    await deliver(db, NOW); // the sign-up confirmations

    assert.equal((await db.selectFrom("shift").select("max").where("id", "=", c.morning).executeTakeFirstOrThrow()).max, 3, "max = sum of the needs");
    await assert.rejects(assign(db, { registrationId: lea, shiftId: c.morning, taskId: null, adminId: ADMIN, now: NOW }), /Aufgabe wählen/);
    await assign(db, { registrationId: lea, shiftId: c.morning, taskId: c.grill, adminId: ADMIN, now: NOW });
    await assert.rejects(assign(db, { registrationId: tom, shiftId: c.morning, taskId: c.grill, adminId: ADMIN, now: NOW }), /schon alle/);
    await assert.rejects(assign(db, { registrationId: ana, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW }), { message: OUTSIDE_AVAILABILITY });
    await assign(db, { registrationId: ana, shiftId: c.morning, taskId: c.bar, override: true, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: ben, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW }); // whole day fits anything
    await assert.rejects(assign(db, { registrationId: tom, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW }), /schon alle|voll/);

    let plan = await plannerDay(db, c.day);
    assert.deepEqual(plan.shifts[0]!.needs.map((n) => [n.task, n.planned, n.count]), [["Bar", 2, 2], ["Grill", 1, 1]]);
    assert.equal(plan.unpublished, 3);
    const published = await db.selectFrom("registration").select("shift_id").where("id", "in", [lea, ana, ben]).execute();
    assert.ok(published.every((r) => r.shift_id === null), "members see nothing before publishing");

    assert.deepEqual(await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW }), { assigned: 3, changed: 0 });
    assert.deepEqual(await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW }), { assigned: 0, changed: 0 }, "repeat: no-op");
    let mails = await deliver(db, NOW);
    assert.equal(mails.length, 3);
    const leaMail = mails.find((m) => m.to === "lea@example.test")!;
    assert.match(leaMail.subject, /^Deine Einteilung: Waidcup/);
    assert.match(leaMail.text, /Früh, 09:00–13:00, Aufgabe: Grill/);

    // Move Ben to the evening, take Ana out: two change mails, Lea gets nothing.
    await assign(db, { registrationId: ben, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: ana, shiftId: null, taskId: null, adminId: ADMIN, now: NOW });
    plan = await plannerDay(db, c.day);
    assert.equal(plan.unpublished, 2);
    assert.deepEqual(await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW }), { assigned: 0, changed: 2 });
    mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => m.to).sort(), ["ana@example.test", "ben@example.test"]);
    assert.match(mails.find((m) => m.to === "ana@example.test")!.text, /zurückgenommen/);
    assert.match(mails.find((m) => m.to === "ben@example.test")!.text, /Spät, 17:00–21:00/);
  });
});

test("planner: only registered helpers; a cancelled helper frees the place; the day's reserve moves up", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    await db.updateTable("event_day").set({ need: 1 }).where("id", "=", c.day).execute();
    const lea = await report(db, "Lea Muster", c.day, []);
    const tom = await report(db, "Tom Muster", c.day, []);
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", tom).executeTakeFirstOrThrow()).status, "waitlisted");
    await assert.rejects(assign(db, { registrationId: tom, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW }), /Nur eingetragene/);
    await assign(db, { registrationId: lea, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    await changeStatus(db, { registrationId: lea, to: "cancelled", actor: { kind: "member" }, now: NOW });
    // Assigned collect registration cancelled: the day's reserve moves up (scope is the day, not the shift).
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", tom).executeTakeFirstOrThrow()).status, "registered");
    assert.equal((await plannerDay(db, c.day)).shifts[1]!.planned, 0);
  });
});

test("planner: eight admins race for the last task place; exactly one wins", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const ids = [];
    for (let i = 0; i < 8; i++) ids.push(await report(db, `Helfer${i} Test`, c.day, []));
    const results = await Promise.allSettled(ids.map((id) => assign(db, { registrationId: id, shiftId: c.morning, taskId: c.grill, adminId: ADMIN, now: NOW })));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await plannerDay(db, c.day)).shifts[0]!.needs.find((n) => n.task === "Grill")!.planned, 1);
  }, 8);
});

test("tasks: unique names, needs cannot drop below the planned helpers, copy needs to a matching day", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    await assert.rejects(saveTask(db, { name: " Bar " }), /gibt es schon/);
    const lea = await report(db, "Lea Muster", c.day, []);
    const tom = await report(db, "Tom Muster", c.day, []);
    await assign(db, { registrationId: lea, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: tom, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW });
    await assert.rejects(setShiftNeeds(db, c.morning, [{ taskId: c.bar, count: 1 }]), /mehr Personen eingeteilt/);
    const other = await cupDay(db, "2027-07-04").catch(() => null);
    assert.equal(other, null, "task names are unique across the catalogue");
    const { id: day2 } = await db.insertInto("event_day").values({ event_id: c.event, day: "2027-07-04" }).returning("id").executeTakeFirstOrThrow();
    const { id: morning2 } = await db.insertInto("shift").values({ day_id: day2, label: "Früh", starts: "09:00", ends: "13:00", max: 5 }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("shift").values({ day_id: day2, label: "Mittag", starts: "12:00", ends: "15:00", max: 5 }).execute();
    assert.equal(await copyNeeds(db, c.day, day2), 1);
    const needs = await db.selectFrom("shift_task_need").select(["task_id", "count"]).where("shift_id", "=", morning2).orderBy("task_id").execute();
    assert.deepEqual(needs.map((n) => [n.task_id, n.count]), [[c.bar, 2], [c.grill, 1]]);
  });
});

test("needs: a lower minimum keeps the day's capacity; copy needs changes all shifts or none", async () => {
  await withDb(async (db) => {
    const { id: event } = await db.insertInto("event").values({ season: 2027, name: "Clubtag", points: 1, visible: true, mode: "collect" }).returning("id").executeTakeFirstOrThrow();
    const dayOf = async (date: string) => {
      // No need of its own: the shift minimums (2 + 2) are the day's capacity.
      const { id } = await db.insertInto("event_day").values({ event_id: event, day: date, need: null }).returning("id").executeTakeFirstOrThrow();
      const shift = async (label: string, starts: string, ends: string) =>
        (await db.insertInto("shift").values({ day_id: id, label, starts, ends, min: 2, max: 5 }).returning("id").executeTakeFirstOrThrow()).id;
      return { id, early: await shift("Früh", "09:00", "13:00"), late: await shift("Spät", "17:00", "21:00") };
    };
    const source = await dayOf("2027-08-07");
    const target = await dayOf("2027-08-08");
    const kasse = await saveTask(db, { name: "Kasse" });
    for (const name of ["Lea", "Tom", "Ana", "Ben"]) await report(db, `${name} Muster`, target.id, []);

    await assert.rejects(setShiftNeeds(db, target.late, [{ taskId: kasse, count: 1 }]), /An diesem Tag sind schon 4 Personen/);
    assert.equal((await db.selectFrom("shift").select("min").where("id", "=", target.late).executeTakeFirstOrThrow()).min, 2);

    // The early shift alone would fit; the late one lowers the capacity, so neither keeps its needs.
    await setShiftNeeds(db, source.early, [{ taskId: kasse, count: 2 }]);
    await setShiftNeeds(db, source.late, [{ taskId: kasse, count: 1 }]);
    await assert.rejects(copyNeeds(db, source.id, target.id), /An diesem Tag sind schon 4 Personen/);
    const copied = await db.selectFrom("shift_task_need").select("shift_id").where("shift_id", "in", [target.early, target.late]).execute();
    assert.deepEqual(copied, []);
  });
});

test("covers: windows together must cover the whole shift", () => {
  const w = (starts: string, ends: string) => ({ starts: `${starts}:00`, ends: `${ends}:00` });
  const shift = (starts: string, ends: string) => w(starts, ends);
  assert.equal(covers([w("09:00", "13:00")], shift("09:00", "13:00")), true);
  assert.equal(covers([w("09:00", "13:00")], shift("12:00", "18:00")), false, "overlap alone is not enough");
  assert.equal(covers([w("13:00", "17:00"), w("09:00", "13:00")], shift("11:00", "15:00")), true, "adjacent windows join");
  assert.equal(covers([w("09:00", "12:00"), w("13:00", "17:00")], shift("11:00", "14:00")), false, "a gap breaks it");
  assert.equal(covers([], shift("09:00", "10:00")), false);
});

test("planner review: no publishing on direct days; stale plans reset; override recorded; task floor", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const { id: direct } = await db.insertInto("event").values({ season: 2027, name: "Opening", points: 1, visible: true }).returning("id").executeTakeFirstOrThrow();
    const { id: directDay } = await db.insertInto("event_day").values({ event_id: direct, day: "2027-04-10" }).returning("id").executeTakeFirstOrThrow();
    await assert.rejects(publishDay(db, { dayId: directDay, adminId: ADMIN, now: NOW }), /nur für Anlässe mit Verfügbarkeiten/);
    await assert.rejects(publishDay(db, { dayId: 999_999, adminId: ADMIN, now: NOW }), /gibt es nicht/);

    // Cancel an assigned helper, fill the place, restore: the restored row starts unassigned.
    await db.updateTable("shift").set({ max: 1 }).where("id", "=", c.evening).execute();
    const lea = await report(db, "Lea Muster", c.day, []);
    const tom = await report(db, "Tom Muster", c.day, []);
    await assign(db, { registrationId: lea, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: lea, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW }); // a draft on top
    await changeStatus(db, { registrationId: lea, to: "cancelled", actor: { kind: "member" }, now: NOW });
    const cancelled = await db.selectFrom("registration").select(["shift_id", "planned_shift_id"]).where("id", "=", lea).executeTakeFirstOrThrow();
    assert.deepEqual(cancelled, { shift_id: c.evening, planned_shift_id: null }, "the draft goes, the told shift stays for the mail");
    await assign(db, { registrationId: tom, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW });
    await changeStatus(db, { registrationId: lea, to: "registered", actor: { kind: "admin", adminId: ADMIN }, now: NOW });
    const row = await db.selectFrom("registration").select(["shift_id", "planned_shift_id"]).where("id", "=", lea).executeTakeFirstOrThrow();
    assert.deepEqual(row, { shift_id: null, planned_shift_id: null });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    const inEvening = await db.selectFrom("registration").select("id").where("shift_id", "=", c.evening).where("status", "=", "registered").execute();
    assert.equal(inEvening.length, 1, "max 1 holds one");

    // Override is recorded; a task with planned helpers cannot disappear.
    const ana = await report(db, "Ana Beispiel", c.day, [c.eveningWin]);
    await assign(db, { registrationId: ana, shiftId: c.morning, taskId: c.grill, override: true, adminId: ADMIN, now: NOW });
    const history = await db.selectFrom("registration_history").select("detail").where("registration_id", "=", ana).orderBy("id", "desc").executeTakeFirstOrThrow();
    assert.match(history.detail, /ausserhalb der gemeldeten Zeit/);
    await assert.rejects(setShiftNeeds(db, c.morning, [{ taskId: c.bar, count: 3 }]), /mehr Personen eingeteilt/);
    await assert.rejects(setShiftNeeds(db, c.morning, []), /mehr Personen eingeteilt/);
  });
});

test("plan mails: changed again before sending gives one mail with the latest plan; taken back before anyone was told gives none", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const lea = await report(db, "Lea Muster", c.day, []);
    const tom = await report(db, "Tom Muster", c.day, []);
    await deliver(db, NOW); // confirmations
    await assign(db, { registrationId: lea, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: tom, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: lea, shiftId: c.evening, taskId: null, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: tom, shiftId: null, taskId: null, adminId: ADMIN, now: NOW });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    const mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => m.to), ["lea@example.test"]);
    assert.match(mails[0]!.subject, /^Deine Einteilung/);
    assert.match(mails[0]!.text, /Spät, 17:00–21:00/);
    // Told now: the next change is a change mail.
    await assign(db, { registrationId: lea, shiftId: null, taskId: null, adminId: ADMIN, now: NOW });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    const later = await deliver(db, NOW);
    assert.match(later[0]!.text, /zurückgenommen/);
  });
});

test("correcting an outcome through 'registered' keeps the told shift and sends nothing", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const lea = await report(db, "Lea Muster", c.day, []);
    await assign(db, { registrationId: lea, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW });
    await publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    await deliver(db, NOW);
    const admin = { kind: "admin" as const, adminId: ADMIN };
    const after = new Date("2027-07-04T08:00:00Z");
    await changeStatus(db, { registrationId: lea, to: "completed", actor: admin, now: after });
    await changeStatus(db, { registrationId: lea, to: "registered", actor: admin, now: after });
    const row = await db.selectFrom("registration").select(["shift_id", "task_id", "planned_shift_id", "planned_task_id"]).where("id", "=", lea).executeTakeFirstOrThrow();
    assert.deepEqual(row, { shift_id: c.morning, task_id: c.bar, planned_shift_id: c.morning, planned_task_id: c.bar });
    assert.deepEqual(await publishDay(db, { dayId: c.day, adminId: ADMIN, now: after }), { assigned: 0, changed: 0 });
  });
});

test("Planer prüft andere Anlässe im Entwurf und erneut bei Veröffentlichung", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const registrationId = await report(db, "Lea Muster", c.day, []);
    const { person_id: personId } = await db.selectFrom("registration").select("person_id").where("id", "=", registrationId).executeTakeFirstOrThrow();
    const plan = (shiftId: number, taskId: number | null) =>
      assign(db, { registrationId, shiftId, taskId, override: true, adminId: ADMIN, now: NOW });
    const publish = () => publishDay(db, { dayId: c.day, adminId: ADMIN, now: NOW });
    await plan(c.evening, null);

    const event = await db.insertInto("event").values({ season: 2027, name: "Fest", points: 1, visible: true, mode: "direct" }).returning("id").executeTakeFirstOrThrow();
    const day = await db.insertInto("event_day").values({ event_id: event.id, day: "2027-07-03", need: null }).returning("id").executeTakeFirstOrThrow();
    const shift = await db.insertInto("shift").values({ day_id: day.id, label: "Bar", starts: "13:00", ends: "18:00", max: 2 }).returning("id").executeTakeFirstOrThrow();
    await signUpDirect(db, { shiftId: shift.id, personId, verified: true, now: NOW });

    await assert.rejects(publish(), /Lea Muster.*Spät.*Bar/);
    const reg = await db.selectFrom("registration").select(["shift_id", "planned_shift_id"]).where("id", "=", registrationId).executeTakeFirstOrThrow();
    assert.deepEqual(reg, { shift_id: null, planned_shift_id: c.evening });
    await assert.rejects(plan(c.evening, null), /andere Schicht/);
    await plan(c.morning, c.bar); // Ende um 13 Uhr, direkt anschliessend Bar
    assert.deepEqual(await publish(), { assigned: 1, changed: 0 });
  });
});
