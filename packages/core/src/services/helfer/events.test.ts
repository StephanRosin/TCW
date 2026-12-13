// Helfer admin (C7a) against PostgreSQL: events, days, shifts and windows under live registrations. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "kysely";
import { openPgKysely, TCW_SEARCH_PATH } from "../../db/kysely.js";
import { openTestDb } from "../../db/test-db.js";
import type { TcwSchema } from "../../db/types.js";
import { listMemberEvents } from "./member-views.js";
import { createEventPlan, copyEvent, sameWeekdayIn, deleteDay, deleteEvent, deleteShift, deleteWindow, saveDay, saveEvent, saveShift, saveWindow, adminEvents } from "./events.js";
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
    await assert.rejects(deleteShift(db, shift, NOW), /mit Anmeldungen/);
    await assert.rejects(deleteDay(db, day), /mit Anmeldungen/);
    await assert.rejects(deleteEvent(db, event), /ausblenden/);

    // Label change is fine; raising max offers the place to the reserve.
    await saveShift(db, { id: shift, dayId: day, label: "Morgen", starts: "09:00", ends: "12:00", min: 1, max: 2 }, NOW);
    const tomRow = await db.selectFrom("registration").select("status").where("id", "=", waiting.id).executeTakeFirstOrThrow();
    assert.equal(tomRow.status, "registered");
    const queued = await db.selectFrom("mail_outbox").select("kind").where("registration_id", "=", waiting.id).where("kind", "=", "promoted").execute();
    assert.equal(queued.length, 1, "promotion mail queued");
    await assert.rejects(saveShift(db, { id: shift, dayId: day, label: "Morgen", starts: "09:00", ends: "12:00", min: 1, max: 1 }, NOW), /schon 2 Personen/);

    await deleteShift(db, spare, NOW);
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

test("events: time is fixed for reserve-only and planned-only helpers; collect shift changes promote the day reserve", async () => {
  await withDb(async (db) => {
    // Direct: a shift whose only helper waits on the reserve.
    const event = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const shift = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const ana = await personWithEmail(db, "Ana Beispiel", "ana@example.test");
    const reg = await signUpDirect(db, { personId: ana, shiftId: shift, verified: true, now: NOW });
    await db.updateTable("registration").set({ status: "waitlisted", waitlisted_at: NOW }).where("id", "=", reg.id).execute();
    await assert.rejects(saveShift(db, { id: shift, dayId: day, label: "Bar", starts: "19:00", ends: "22:00", min: 0, max: 1 }, NOW), /Zeit lässt sich nicht/);

    // Collect, no need on the day: capacity is the sum of shift minimums.
    const cup = await saveEvent(db, { ...base, name: "Cup", mode: "collect" });
    const cupDay = await saveDay(db, { eventId: cup, day: "2027-07-03", need: null }, NOW);
    const early = await saveShift(db, { dayId: cupDay, label: "Früh", starts: "09:00", ends: "13:00", min: 1, max: 3 }, NOW);
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const tom = await personWithEmail(db, "Tom Muster", "tom@example.test");
    const leaReg = await signUpCollect(db, { personId: lea, dayId: cupDay, wholeDay: true, windowIds: [], verified: true, now: NOW });
    const tomReg = await signUpCollect(db, { personId: tom, dayId: cupDay, wholeDay: true, windowIds: [], verified: true, now: NOW });
    assert.equal(tomReg.status, "waitlisted");
    // A planned-only helper fixes the time too.
    await db.updateTable("registration").set({ planned_shift_id: early }).where("id", "=", leaReg.id).execute();
    await assert.rejects(saveShift(db, { id: early, dayId: cupDay, label: "Früh", starts: "08:00", ends: "13:00", min: 1, max: 3 }, NOW), /Zeit lässt sich nicht/);
    await assert.rejects(saveShift(db, { id: early, dayId: cupDay, label: "Früh", starts: "09:00", ends: "13:00", min: 0, max: 3 }, NOW), /Summe der Minima/);
    // A new shift raises the capacity: the reserve moves up at once.
    await saveShift(db, { dayId: cupDay, label: "Spät", starts: "17:00", ends: "21:00", min: 1, max: 3 }, NOW);
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", tomReg.id).executeTakeFirstOrThrow()).status, "registered");
    await assert.rejects(saveDay(db, { eventId: cup, day: "2028-07-03", need: null }, NOW), /Saison 2027/);
    await assert.rejects(saveDay(db, { eventId: cup, day: "2027-02-30", need: null }, NOW), /Ungültiges Datum/);
    await assert.rejects(saveEvent(db, { ...base, name: "A\0B", mode: "direct" }), /ungültiges Zeichen/);
    const direct = await saveShift(db, { dayId: day, label: "Kasse", starts: "10:00", ends: "12:00", min: 0, max: 2 }, NOW);
    const bar = await saveTask(db, { name: "Bar" });
    await assert.rejects(setShiftNeeds(db, direct, [{ taskId: bar, count: 1 }]), /nur bei Anlässen mit Verfügbarkeiten/);
  });
});

test("events: saving a shift while members sign up does not deadlock", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Hammer", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const shift = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 99 }, NOW);
    // One helper up front, so the delete in the race takes its locks and is always refused.
    await signUpDirect(db, { personId: await personWithEmail(db, "Erst Test", "erst@example.test"), shiftId: shift, verified: true, now: NOW });
    for (let round = 0; round < 10; round++) {
      const people = await Promise.all([0, 1, 2, 3].map((i) => personWithEmail(db, `H${round}x${i} Test`, `h${round}x${i}@example.test`)));
      const results = await Promise.allSettled([
        saveShift(db, { id: shift, dayId: day, label: `Bar ${round}`, starts: "18:00", ends: "22:00", min: 0, max: 99 }, NOW),
        deleteShift(db, shift, NOW).catch((e: Error) => { if (!/mit Anmeldungen/.test(e.message)) throw e; }),
        ...people.map((personId) => signUpDirect(db, { personId, shiftId: shift, verified: true, now: NOW })),
      ]);
      const failed = results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason));
      assert.deepEqual(failed, [], `round ${round}`);
    }
  }, 8);
});

test("events: season fixed once days exist; deleting a collect shift promotes the day reserve", async () => {
  await withDb(async (db) => {
    const cup = await saveEvent(db, { ...base, name: "Cup", mode: "collect" });
    await saveEvent(db, { ...base, id: cup, season: 2027, name: "Cup 2027", mode: "collect" });
    const day = await saveDay(db, { eventId: cup, day: "2027-07-03", need: null }, NOW);
    const keep = await saveShift(db, { dayId: day, label: "Früh", starts: "09:00", ends: "13:00", min: 1, max: 3 }, NOW);
    const drop = await saveShift(db, { dayId: day, label: "Spät", starts: "17:00", ends: "21:00", min: 0, max: 3 }, NOW);
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const tom = await personWithEmail(db, "Tom Muster", "tom@example.test");
    await signUpCollect(db, { personId: lea, dayId: day, wholeDay: true, windowIds: [], verified: true, now: NOW });
    const tomReg = await signUpCollect(db, { personId: tom, dayId: day, wholeDay: true, windowIds: [], verified: true, now: NOW });
    assert.equal(tomReg.status, "waitlisted");
    // Spät has min 0: deleting it changes nothing; deleting Früh too leaves no shift, so the day takes everyone.
    await deleteShift(db, drop, NOW);
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", tomReg.id).executeTakeFirstOrThrow()).status, "waitlisted");
    await deleteShift(db, keep, NOW);
    assert.equal((await db.selectFrom("registration").select("status").where("id", "=", tomReg.id).executeTakeFirstOrThrow()).status, "registered");
    await sql`INSERT INTO core.season (year) VALUES (2028) ON CONFLICT DO NOTHING`.execute(db);
    await assert.rejects(saveEvent(db, { ...base, id: cup, season: 2028, name: "Cup", mode: "collect" }), /Saison lässt sich nicht/);
  });
});

test("events: copy into the next season keeps the weekday and leaves people, visibility and closing behind", async () => {
  await withDb(async (db) => {
    await sql`INSERT INTO core.season (year, is_current) VALUES (2028, false) ON CONFLICT DO NOTHING`.execute(db);
    await assert.rejects(saveEvent(db, { ...base, name: "X", mode: "direct", link: "http://www.tcwaidberg.ch/x" }), /nur Adressen mit https/);
    await assert.rejects(saveEvent(db, { ...base, name: "X", mode: "direct", link: "tcwaidberg.ch/x" }), /ganze Adresse/);
    await assert.rejects(saveEvent(db, { ...base, name: "X", mode: "direct", link: "https:www.tcwaidberg.ch" }), /ganze Adresse/);
    await assert.rejects(saveEvent(db, { ...base, name: "X", mode: "direct", link: "https://www.tcwaidberg.ch@evil.example/" }), /@/);
    await assert.rejects(saveEvent(db, { ...base, name: "X", mode: "direct", link: `https://www.tcwaidberg.ch/${"ä".repeat(100)}` }), /500 Zeichen/);
    const event = await saveEvent(db, { ...base, name: "Waidcup", mode: "collect", signupsCloseAt: new Date("2027-07-01T00:00:00Z"),
      link: " https://www.tcwaidberg.ch/waidcup " });
    const day = await saveDay(db, { eventId: event, day: "2027-07-17", need: 8 }, NOW); // a Saturday
    await saveWindow(db, { dayId: day, label: "Vormittag", starts: "08:00", ends: "13:00" });
    const shift = await saveShift(db, { dayId: day, label: "Früh", starts: "08:00", ends: "13:00", min: 3, max: 4 }, NOW);
    const bar = await saveTask(db, { name: "Bar" });
    const kasse = await saveTask(db, { name: "Kasse" });
    await setShiftNeeds(db, shift, [{ taskId: bar, count: 3 }, { taskId: kasse, count: 1 }]);
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    await signUpCollect(db, { personId: lea, dayId: day, wholeDay: true, windowIds: [], verified: true, now: NOW });

    await assert.rejects(copyEvent(db, { fromEventId: event, season: 2027, name: "waidcup" }), /gibt es in 2027 schon/);
    await assert.rejects(copyEvent(db, { fromEventId: event, season: 1999, name: "Waidcup" }), /Saison/);
    const copy = await copyEvent(db, { fromEventId: event, season: 2028, name: "Waidcup" });
    const [listed] = await adminEvents(db, 2028);
    assert.equal(listed!.id, copy);
    assert.deepEqual([listed!.visible, listed!.signupsCloseAt, listed!.registrations, listed!.mode, listed!.link],
      [false, null, 0, "collect", "https://www.tcwaidberg.ch/waidcup"]);
    await saveEvent(db, { ...base, id: copy, season: 2028, name: "Waidcup", mode: "collect", visible: true });
    assert.equal((await adminEvents(db, 2028))[0]!.link, "https://www.tcwaidberg.ch/waidcup", "a save without link keeps it");
    const d = listed!.days[0]!;
    assert.equal(d.day, "2028-07-15"); // nearest Saturday to 17.7.2028
    assert.equal(new Date(`${d.day}T12:00:00Z`).getUTCDay(), 6);
    assert.deepEqual([d.need, d.windows.map((w) => w.label), d.shifts.map((s) => [s.label, s.min, s.max, s.hasNeeds])], [8, ["Vormittag"], [["Früh", 3, 4, true]]]);
    const needs = await db.selectFrom("shift_task_need").select(["task_id", "count"]).where("shift_id", "=", d.shifts[0]!.id).orderBy("task_id").execute();
    assert.deepEqual(needs, [{ task_id: bar, count: 3 }, { task_id: kasse, count: 1 }]);
  });
});

test("events: copy refuses a day leaving the season and two days meeting across 29 February", async () => {
  await withDb(async (db) => {
    await sql`INSERT INTO core.season (year, is_current) VALUES (2028, false), (2031, false) ON CONFLICT DO NOTHING`.execute(db);
    const edge = await saveEvent(db, { ...base, name: "Neujahr", mode: "direct" });
    await saveDay(db, { eventId: edge, day: "2027-01-01", need: null }, NOW);
    await assert.rejects(copyEvent(db, { fromEventId: edge, season: 2028, name: "Neujahr" }), /Fr\., 1\.1\.2027 fiele auf Fr\., 31\.12\.2027/);
    await sql`UPDATE helfer.event SET season = 2028 WHERE id = ${edge}`.execute(db);
    await sql`DELETE FROM helfer.event_day WHERE event_id = ${edge}`.execute(db);
    await sql`INSERT INTO helfer.event_day (event_id, day) VALUES (${edge}, '2028-02-26'), (${edge}, '2028-03-04')`.execute(db);
    await assert.rejects(copyEvent(db, { fromEventId: edge, season: 2031, name: "Neujahr" }), /Zwei Tage fielen auf/);
    assert.equal((await adminEvents(db, 2031)).length, 0, "nothing left behind");
  });
});

test("events: copied dates keep the weekday and stay within 3 days of the same date", () => {
  assert.equal(sameWeekdayIn("2027-04-03", 2028), "2028-04-01");
  assert.equal(sameWeekdayIn("2027-04-03", 2026), "2026-04-04");
  assert.equal(sameWeekdayIn("2021-04-03", 2027), "2027-04-03"); // a direct jump does not drift; year-by-year copies still can
  assert.equal(sameWeekdayIn("2027-01-01", 2028), "2027-12-31"); // leaves the season: copyEvent refuses it
  assert.equal(sameWeekdayIn("2024-02-29", 2025), "2025-02-27"); // Thursday nearest to 1.3.2025
  for (const [iso, year] of [["2027-07-17", 2031], ["2027-12-30", 2026]] as const) {
    const out = sameWeekdayIn(iso, year);
    assert.equal(new Date(`${out}T12:00:00Z`).getUTCDay(), new Date(`${iso}T12:00:00Z`).getUTCDay());
  }
});

test("adminEvents: occupancy per day apart from the history (plan 1.3)", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Green Day", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const shift = await saveShift(db, { dayId: day, label: "Bar", starts: "09:00", ends: "12:00", min: 1, max: 5 }, NOW);
    const ids: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const person = await personWithEmail(db, `Person${i} Muster`, `p${i}@example.test`);
      ids.push((await signUpDirect(db, { personId: person, shiftId: shift, verified: true, now: NOW })).id);
    }
    // Five fixed, two on the reserve; one of the reserve cancels.
    await db.updateTable("registration").set({ status: "cancelled" }).where("id", "=", ids[6]!).execute();
    let [e] = await adminEvents(db, 2027);
    assert.deepEqual(
      { taken: e!.days[0]!.taken, waitlist: e!.days[0]!.waitlist, cancelled: e!.days[0]!.cancelled, history: e!.registrations },
      { taken: 5, waitlist: 1, cancelled: 1, history: 7 },
    );

    // Afterwards: three done, one absent, one not needed; the absent and the not needed still occupy but are not done.
    await db.updateTable("registration").set({ status: "completed" }).where("id", "in", ids.slice(0, 3)).execute();
    await db.updateTable("registration").set({ status: "no_show" }).where("id", "=", ids[3]!).execute();
    await db.updateTable("registration").set({ status: "not_needed" }).where("id", "=", ids[4]!).execute();
    [e] = await adminEvents(db, 2027);
    const d = e!.days[0]!;
    assert.deepEqual({ completed: d.completed, noShow: d.noShow, notNeeded: d.notNeeded, registered: d.registered, taken: d.taken },
      { completed: 3, noShow: 1, notNeeded: 1, registered: 0, taken: 5 });
  });
});

test("nextHelferEvent: first coming day of a visible event with its shift span; hidden and past ones skipped", async () => {
  const { nextHelferEvent } = await import("./public-next.js");
  await withDb(async (db) => {
    assert.equal(await nextHelferEvent(db, NOW), null);
    const hidden = await saveEvent(db, { ...base, visible: false, name: "Geheim", mode: "direct" });
    await saveDay(db, { eventId: hidden, day: "2027-06-05", need: null }, NOW);
    const past = await saveEvent(db, { ...base, name: "Vorbei", mode: "direct" });
    await saveDay(db, { eventId: past, day: "2027-05-30", need: null }, new Date("2027-05-01T08:00:00Z"));
    const event = await saveEvent(db, { ...base, name: "Opening", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-12", need: null }, NOW);
    await saveShift(db, { dayId: day, label: "Spät", starts: "13:00", ends: "16:00", min: 1, max: 2 }, NOW);
    await saveShift(db, { dayId: day, label: "Früh", starts: "10:00", ends: "12:00", min: 1, max: 2 }, NOW);
    const collect = await saveEvent(db, { ...base, name: "Waidcup", mode: "collect" });
    await saveDay(db, { eventId: collect, day: "2027-07-03", need: 1 }, NOW);
    assert.deepEqual(await nextHelferEvent(db, NOW), { id: event, name: "Opening", day: "2027-06-12", from: "10:00", to: "16:00" });
    assert.deepEqual(await nextHelferEvent(db, new Date("2027-06-20T08:00:00Z")), { id: collect, name: "Waidcup", day: "2027-07-03", from: null, to: null });
  });
});

// Review 6bbe379, Befund 9: the start page must link a day the helper app shows, read as tcw_public.
test("nextHelferEvent: skips a direct day without shifts, keeps a collect day; same as the member view", async () => {
  const { nextHelferEvent } = await import("./public-next.js");
  const now = new Date("2027-03-01T08:00:00Z");
  const { db, url, close } = await openTestDb();
  const asPublic = openPgKysely<TcwSchema>({ connectionString: url, searchPath: TCW_SEARCH_PATH, max: 1, role: "tcw_public" });
  try {
    const empty = await saveEvent(db, { ...base, season: 2027, name: "Ohne Schicht", mode: "direct" });
    await saveDay(db, { eventId: empty, day: "2027-03-02", need: null }, now);
    const direct = await saveEvent(db, { ...base, season: 2027, name: "Mit Schicht", mode: "direct" });
    const directDay = await saveDay(db, { eventId: direct, day: "2027-03-03", need: null }, now);
    await saveShift(db, { dayId: directDay, label: "Bar", starts: "10:00", ends: "12:00", min: 1, max: 2 }, now);
    const collect = await saveEvent(db, { ...base, season: 2027, name: "Waidcup", mode: "collect" });
    await saveDay(db, { eventId: collect, day: "2027-03-04", need: 4 }, now);

    const linked = await nextHelferEvent(asPublic, now);
    assert.deepEqual([linked?.id, linked?.day], [direct, "2027-03-03"]);
    const shown = (await listMemberEvents(db, { personIds: [], now })).map((e) => e.id);
    assert.ok(shown.includes(linked!.id), "the member view shows what the start page links");
    assert.deepEqual((await nextHelferEvent(asPublic, new Date("2027-03-03T23:30:00Z")))?.id, collect);
  } finally {
    await asPublic.destroy();
    await close();
  }
});

test("wizard: atomic schedule, hidden drafts, one publication and no partial saves", async () => {
  await withDb(async (db) => {
    const event = { ...base, mode: "direct" as const, name: "Opening" };
    const shift = { label: "Netze", starts: "08:00", ends: "12:00", min: 2, max: 3 };
    const day = { day: "2027-04-03", need: null, shifts: [shift], windows: [] };
    await assert.rejects(createEventPlan(db, event, []), /Einsatztag/);
    await assert.rejects(createEventPlan(db, event, [day, day]), /einmal/);
    await assert.rejects(createEventPlan(db, event, [day, { ...day, day: "2027-04-04", shifts: [{ ...shift, max: 1 }] }]), /Maximum/);
    assert.deepEqual(await adminEvents(db, 2027), []);
    const draft = await createEventPlan(db, { ...event, visible: false }, []);
    await assert.rejects(createEventPlan(db, { ...event, id: draft }, [day]), /neue Anlässe/);
    assert.equal((await adminEvents(db, 2027))[0]?.visible, false);
    const next = { ...event, name: "Closing" };
    const results = await Promise.allSettled([createEventPlan(db, next, [day]), createEventPlan(db, next, [day])]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const live = (await adminEvents(db, 2027)).find((e) => e.visible);
    assert.equal(live?.days[0]?.shifts[0]?.label, "Netze");
  });
});

test("wizard: collect copies needs and windows without registrations, refuses changed maximum", async () => {
  await withDb(async (db) => {
    const event = { ...base, mode: "collect" as const, name: "Waidcup" };
    const window = { label: "Früh", starts: "08:00", ends: "12:00" };
    const source = await saveEvent(db, { ...event, name: "Vorlage" });
    const dayId = await saveDay(db, { eventId: source, day: "2027-07-01", need: 4 }, NOW);
    const sourceShiftId = await saveShift(db, { ...window, dayId, min: 2, max: 4 }, NOW);
    const taskId = await saveTask(db, { name: "Bar" });
    await setShiftNeeds(db, sourceShiftId, [{ taskId, count: 4 }]);
    const shift = { ...window, min: 2, max: 4, sourceShiftId };
    const day = { day: "2027-07-21", need: null, shifts: [shift], windows: [window] };
    await assert.rejects(createEventPlan(db, event, [{ ...day, need: 0 }]), /Helferbedarf/);
    await assert.rejects(createEventPlan(db, event, [{ ...day, shifts: [{ ...shift, max: 3 }] }]), /Aufgabenbedarf/);
    const id = await createEventPlan(db, event, [day]);
    const created = (await adminEvents(db, 2027)).find((e) => e.id === id);
    assert.equal(created?.registrations, 0);
    assert.equal(created?.days[0]?.shifts[0]?.hasNeeds, true);
    assert.equal(created?.days[0]?.windows[0]?.label, "Früh");
  });
});
