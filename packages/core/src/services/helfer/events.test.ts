// Helfer admin (C7a) against PostgreSQL: events, days, shifts and windows under live registrations. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteDay, deleteEvent, deleteShift, deleteWindow, saveDay, saveEvent, saveShift, saveWindow, adminEvents } from "./events.js";
import { signUpCollect, signUpDirect } from "./registrations.js";
import { setShiftNeeds, saveTask } from "./tasks.js";
import { personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-01T08:00:00Z");
const base = { season: 2027, points: 1, visible: true, cancelCutoffHours: 48, signupsCloseAt: null } as const;

test("events: direct event under live registrations; limits, time, delete, mode, reserve promotion", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Clubturnier", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const shift = await saveShift(db, { dayId: day, label: "Früh", starts: "09:00", ends: "12:00", min: 1, max: 1 }, NOW);
    const spare = await saveShift(db, { dayId: day, label: "Spät", starts: "13:00", ends: "16:00", min: 1, max: 2 }, NOW);
    await assert.rejects(saveShift(db, { dayId: day, label: "X", starts: "12:00", ends: "09:00", min: 0, max: 1 }, NOW), /nach dem Anfang/);

    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const tom = await personWithEmail(db, "Tom Muster", "tom@example.test");
    await signUpDirect(db, { personId: lea, shiftId: shift, verified: true, now: NOW });
    const waiting = await signUpDirect(db, { personId: tom, shiftId: shift, verified: true, now: NOW });
    assert.equal(waiting.status, "waitlisted");

    await assert.rejects(saveShift(db, { id: shift, dayId: day, label: "Früh", starts: "10:00", ends: "12:00", min: 1, max: 1 }, NOW), /Zeit lässt sich nicht mehr ändern/);
    await assert.rejects(saveShift(db, { id: shift, dayId: day, label: "Früh", starts: "09:00", ends: "12:00", min: 0, max: 0 }, NOW), /Maximum/);
    await assert.rejects(saveDay(db, { id: day, eventId: event, day: "2027-06-21", need: null }, NOW), /Datum lässt sich nicht mehr ändern/);
    await assert.rejects(saveEvent(db, { ...base, id: event, name: "Clubturnier", mode: "collect" }), /Modus/);
    await assert.rejects(deleteShift(db, shift), /mit Anmeldungen/);
    await assert.rejects(deleteDay(db, day), /mit Anmeldungen/);
    await assert.rejects(deleteEvent(db, event), /ausblenden/);

    // Label change is fine; raising max offers the place to the reserve.
    await saveShift(db, { id: shift, dayId: day, label: "Morgen", starts: "09:00", ends: "12:00", min: 1, max: 2 }, NOW);
    const tomRow = await db.selectFrom("registration").select("status").where("id", "=", waiting.id).executeTakeFirstOrThrow();
    assert.equal(tomRow.status, "registered");
    const queued = await db.selectFrom("mail_outbox").select("kind").where("registration_id", "=", waiting.id).where("kind", "=", "promoted").execute();
    assert.equal(queued.length, 1, "promotion mail queued");
    await assert.rejects(saveShift(db, { id: shift, dayId: day, label: "Morgen", starts: "09:00", ends: "12:00", min: 1, max: 1 }, NOW), /schon 2 Personen/);

    await deleteShift(db, spare);
    const [listed] = await adminEvents(db, 2027);
    assert.deepEqual(listed!.days[0]!.shifts.map((s) => [s.label, s.taken, s.max]), [["Morgen", 2, 2]]);
    assert.equal(listed!.registrations, 2);

    const empty = await saveEvent(db, { ...base, name: "Leer", mode: "direct" });
    await saveDay(db, { eventId: empty, day: "2027-06-21", need: null }, NOW);
    await deleteEvent(db, empty);
    await assert.rejects(saveEvent(db, { ...base, season: 1999, name: "Alt", mode: "direct" }), /Saison/);
    await assert.rejects(saveEvent(db, { ...base, name: "Halb", mode: "direct", points: 1.25 }), /halben Schritten/);
  });
});

test("events: collect day need and windows under live reports; needs own the shift max", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Waidcup", mode: "collect" });
    const day = await saveDay(db, { eventId: event, day: "2027-07-03", need: 1 }, NOW);
    await assert.rejects(saveDay(db, { eventId: event, day: "2027-07-03", need: 1 }, NOW), /schon/);
    const morning = await saveWindow(db, { dayId: day, label: "Vormittag", starts: "09:00", ends: "13:00" });
    const evening = await saveWindow(db, { dayId: day, label: "Abend", starts: "17:00", ends: "21:00" });
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const tom = await personWithEmail(db, "Tom Muster", "tom@example.test");
    await signUpCollect(db, { personId: lea, dayId: day, wholeDay: false, windowIds: [morning], verified: true, now: NOW });
    const tomReg = await signUpCollect(db, { personId: tom, dayId: day, wholeDay: true, windowIds: [], verified: true, now: NOW });
    assert.equal(tomReg.status, "waitlisted");

    await assert.rejects(saveWindow(db, { id: morning, dayId: day, label: "Vormittag", starts: "08:00", ends: "13:00" }), /gemeldet/);
    await saveWindow(db, { id: morning, dayId: day, label: "Morgen", starts: "09:00", ends: "13:00" });
    await assert.rejects(deleteWindow(db, morning), /gemeldet/);
    await deleteWindow(db, evening);
    await assert.rejects(saveDay(db, { id: day, eventId: event, day: "2027-07-03", need: 0 }, NOW), /schon 1 Personen/);
    await saveDay(db, { id: day, eventId: event, day: "2027-07-03", need: 2 }, NOW);
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", tomReg.id).executeTakeFirstOrThrow()).status, "registered");

    const shift = await saveShift(db, { dayId: day, label: "Früh", starts: "09:00", ends: "13:00", min: 0, max: 5 }, NOW);
    const bar = await saveTask(db, { name: "Bar" });
    await setShiftNeeds(db, shift, [{ taskId: bar, count: 2 }]);
    await assert.rejects(saveShift(db, { id: shift, dayId: day, label: "Früh", starts: "09:00", ends: "13:00", min: 0, max: 4 }, NOW), /Bedarf pro Aufgabe/);
    await saveShift(db, { id: shift, dayId: day, label: "Früh", starts: "09:00", ends: "13:00", min: 0, max: 2 }, NOW);
    const direct = await saveEvent(db, { ...base, name: "Direkt", mode: "direct" });
    const directDay = await saveDay(db, { eventId: direct, day: "2027-07-04", need: null }, NOW);
    await assert.rejects(saveWindow(db, { dayId: directDay, label: "X", starts: "09:00", ends: "10:00" }), /nur bei Anlässen/);
  });
});
