// Shift planner (C6b) against PostgreSQL: draft vs. published, limits, availability, publish mails, tasks. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { TcwDb } from "../../db/kysely.js";
import { assign, OUTSIDE_AVAILABILITY, plannerDay, publishDay } from "./planner.js";
import { changeStatus, signUpCollect } from "./registrations.js";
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

test("planner: two admins race for the last task place; exactly one wins", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    const a = await report(db, "Ana Beispiel", c.day, []);
    const b = await report(db, "Ben Beispiel", c.day, []);
    const results = await Promise.allSettled([a, b].map((id) => assign(db, { registrationId: id, shiftId: c.morning, taskId: c.grill, adminId: ADMIN, now: NOW })));
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((await plannerDay(db, c.day)).shifts[0]!.needs.find((n) => n.task === "Grill")!.planned, 1);
  }, 4);
});

test("tasks: unique names, needs cannot drop below the planned helpers, copy needs to a matching day", async () => {
  await withDb(async (db) => {
    const c = await cupDay(db);
    await assert.rejects(saveTask(db, { name: " Bar " }), /gibt es schon/);
    const lea = await report(db, "Lea Muster", c.day, []);
    const tom = await report(db, "Tom Muster", c.day, []);
    await assign(db, { registrationId: lea, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW });
    await assign(db, { registrationId: tom, shiftId: c.morning, taskId: c.bar, adminId: ADMIN, now: NOW });
    await assert.rejects(setShiftNeeds(db, c.morning, [{ taskId: c.bar, count: 1 }]), /schon 2 Personen/);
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
