// Helfer domain against PostgreSQL (C2): capacity, races, reserve list, overlap, cutoff, DST,
// points and urgency. All persons are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addRosterPlayer, openTestDb } from "../../db/test-db.js";
import type { TcwDb } from "../../db/kysely.js";
import { mergePersons } from "../admin/persons-admin.js";
import { changeStatus, closeEndedWaitlists, promoteWaitlisted, signUpCollect, signUpDirect } from "./registrations.js";
import { earnedPoints, teamTotals } from "./points.js";
import { canTransition, STATUSES, TRANSITIONS } from "./transitions.js";
import { urgentEventIds } from "./urgent.js";

const EARLY = new Date("2027-05-01T08:00:00Z");
const ADMIN = { kind: "admin" as const, adminId: 1 };
const MEMBER = { kind: "member" as const };

async function withDb(run: (db: TcwDb) => Promise<void>, max = 2): Promise<void> {
  const { db, close } = await openTestDb(max);
  try {
    await run(db);
  } finally {
    await close();
  }
}

async function person(db: TcwDb, name: string): Promise<number> {
  return (await db.insertInto("person").values({ name }).returning("id").executeTakeFirstOrThrow()).id;
}

async function event(db: TcwDb, opts: { mode?: "direct" | "collect"; points?: number; cutoff?: number; visible?: boolean } = {}): Promise<number> {
  return (await db.insertInto("event").values({
    season: 2027, name: "Testanlass", points: opts.points ?? 1, mode: opts.mode ?? "direct", cancel_cutoff_hours: opts.cutoff ?? 48, visible: opts.visible ?? true,
  }).returning("id").executeTakeFirstOrThrow()).id;
}

async function day(db: TcwDb, eventId: number, date: string, need: number | null = null): Promise<number> {
  return (await db.insertInto("event_day").values({ event_id: eventId, day: date, need }).returning("id").executeTakeFirstOrThrow()).id;
}

async function shift(db: TcwDb, dayId: number, starts: string, ends: string, max: number, min = 1): Promise<number> {
  return (await db.insertInto("shift").values({ day_id: dayId, label: `${starts}–${ends}`, starts, ends, min, max }).returning("id").executeTakeFirstOrThrow()).id;
}

async function directShift(db: TcwDb, max: number, date = "2027-06-12", cutoff = 48): Promise<number> {
  return shift(db, await day(db, await event(db, { cutoff }), date), "09:00", "13:00", max);
}

const signUp = (db: TcwDb, personId: number, shiftId: number, now = EARLY) =>
  signUpDirect(db, { personId, shiftId, now, verified: true });

async function status(db: TcwDb, id: number): Promise<string> {
  return (await db.selectFrom("registration").select("status").where("id", "=", id).executeTakeFirstOrThrow()).status;
}

test("transition table: members only cancel, the system only promotes, ends reserve entries or cancels on 'not me', nothing returns to the reserve", () => {
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      if (canTransition(from, to, "member")) assert.equal(to, "cancelled", `member ${from}→${to}`);
      if (canTransition(from, to, "system")) {
        assert.ok((from === "waitlisted" && ["registered", "cancelled"].includes(to)) || (from === "registered" && to === "cancelled"), `system ${from}→${to}`);
      }
      assert.equal(canTransition(from, "waitlisted", "admin"), false);
    }
  }
  assert.equal(canTransition("waitlisted", "not_needed", "admin"), false, "reserve entries never earn points");
  assert.equal(canTransition("completed", "registered", "member"), false);
  assert.deepEqual(Object.keys(TRANSITIONS).sort(), [...STATUSES].sort());
});

test("direct: full shift puts the next person on the reserve list", async () => {
  await withDb(async (db) => {
    const s = await directShift(db, 1);
    assert.equal((await signUp(db, await person(db, "Anna Test"), s)).status, "registered");
    assert.equal((await signUp(db, await person(db, "Beat Test"), s)).status, "waitlisted");
  });
});

test("no queue jumping: inside 24 h a freed place stays with the reserve, a newcomer waits too", async () => {
  await withDb(async (db) => {
    const s = await directShift(db, 1);
    const a = await signUp(db, await person(db, "Platz Test"), s);
    const b = await signUp(db, await person(db, "Reserve Test"), s);
    const within = new Date("2027-06-11T08:00:00Z");
    await changeStatus(db, { registrationId: a.id, to: "cancelled", actor: ADMIN, now: within });
    assert.equal((await signUp(db, await person(db, "Neu Test"), s, within)).status, "waitlisted");
    // Manual promotion by the admin fills the place; a second one would overfill and needs the override.
    await changeStatus(db, { registrationId: b.id, to: "registered", actor: ADMIN, now: within });
    const c = await signUp(db, await person(db, "Noch Test"), s, within);
    await assert.rejects(changeStatus(db, { registrationId: c.id, to: "registered", actor: ADMIN, now: within }), /voll/);
    assert.equal((await changeStatus(db, { registrationId: c.id, to: "registered", actor: ADMIN, now: within, overCapacity: true })).status, "registered");
  });
});

test("reinstating a cancellation checks overlap and capacity", async () => {
  await withDb(async (db) => {
    const d = await day(db, await event(db), "2027-06-12");
    const a = await shift(db, d, "09:00", "13:00", 1);
    const b = await shift(db, d, "10:00", "12:00", 5);
    const p = await person(db, "Zurueck Test");
    const first = await signUp(db, p, a);
    await changeStatus(db, { registrationId: first.id, to: "cancelled", actor: MEMBER, now: EARLY });
    const other = await signUp(db, p, b);
    await assert.rejects(changeStatus(db, { registrationId: first.id, to: "registered", actor: ADMIN, now: EARLY }), /andere Schicht/);
    // Without the clash, the place is gone meanwhile: full.
    await changeStatus(db, { registrationId: other.id, to: "cancelled", actor: MEMBER, now: EARLY });
    await signUp(db, await person(db, "Nachfolger Test"), a);
    await assert.rejects(changeStatus(db, { registrationId: first.id, to: "registered", actor: ADMIN, now: EARLY }), /voll/);
  });
});

test("hidden events take no sign-ups", async () => {
  await withDb(async (db) => {
    const s = await shift(db, await day(db, await event(db, { visible: false }), "2027-06-12"), "09:00", "13:00", 5);
    await assert.rejects(signUp(db, await person(db, "Frueh Test"), s), /gibt es nicht/);
  });
});

test("closed sign-up: no new sign-ups (also not to the reserve) and no automatic promotion; admins still promote", async () => {
  await withDb(async (db) => {
    const e = await event(db, { mode: "collect" });
    const d = await day(db, e, "2027-06-19", 1);
    const report = (p: number, now: Date) => signUpCollect(db, { personId: p, dayId: d, wholeDay: true, windowIds: [], now, verified: true });
    const placed = await report(await person(db, "Fix Test"), EARLY);
    const waiting = await report(await person(db, "Reserve Test"), EARLY);
    // Waidcup: closed 48 h before the first day (2027-06-19 00:00 CEST = 2027-06-18T22:00Z).
    await db.updateTable("event").set({ signups_close_at: new Date("2027-06-16T22:00:00Z") }).where("id", "=", e).execute();
    const after = new Date("2027-06-17T08:00:00Z");
    await assert.rejects(report(await person(db, "Spaet Test"), after), /geschlossen/);
    const result = await changeStatus(db, { registrationId: placed.id, to: "cancelled", actor: ADMIN, now: after });
    assert.deepEqual(result.promoted, []);
    assert.equal(await status(db, waiting.id), "waitlisted");
    assert.equal((await changeStatus(db, { registrationId: waiting.id, to: "registered", actor: ADMIN, now: after })).status, "registered");
    // Before the close, sign-up still works.
    await db.updateTable("event_day").set({ need: 5 }).where("id", "=", d).execute();
    assert.equal((await report(await person(db, "Frueh Test"), new Date("2027-06-16T21:00:00Z"))).status, "registered");
  });
});

test("direct race: 8 parallel sign-ups for the last place give exactly one registration", async () => {
  await withDb(async (db) => {
    const s = await directShift(db, 1);
    const people = await Promise.all(Array.from({ length: 8 }, (_, i) => person(db, `Racer ${i}`)));
    const results = await Promise.all(people.map((p) => signUp(db, p, s)));
    assert.equal(results.filter((r) => r.status === "registered").length, 1);
    assert.equal(results.filter((r) => r.status === "waitlisted").length, 7);
  }, 8);
});

test("overlap race: one person grabbing two overlapping shifts at once gets only one", async () => {
  await withDb(async (db) => {
    const d = await day(db, await event(db), "2027-06-12");
    const a = await shift(db, d, "09:00", "13:00", 5);
    const b = await shift(db, d, "09:00", "15:00", 5);
    const p = await person(db, "Doppel Test");
    const results = await Promise.allSettled([signUp(db, p, a), signUp(db, p, b)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.match(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason), /andere Schicht/);
  }, 4);
});

test("overlap: back-to-back shifts and other days are fine, the same shift twice is not", async () => {
  await withDb(async (db) => {
    const e = await event(db);
    const d1 = await day(db, e, "2027-06-12");
    const morning = await shift(db, d1, "09:00", "13:00", 5);
    const afternoon = await shift(db, d1, "13:00", "17:00", 5);
    const nextDay = await shift(db, await day(db, e, "2027-06-13"), "09:00", "13:00", 5);
    const p = await person(db, "Fleissig Test");
    await signUp(db, p, morning);
    await signUp(db, p, afternoon);
    await signUp(db, p, nextDay);
    await assert.rejects(signUp(db, p, morning), /andere Schicht/);
  });
});

test("cancel frees the place for the oldest reserve entry and writes the history", async () => {
  await withDb(async (db) => {
    const s = await directShift(db, 1);
    const first = await signUp(db, await person(db, "Erst Test"), s);
    const second = await signUp(db, await person(db, "Zweit Test"), s, new Date("2027-05-02T08:00:00Z"));
    const third = await signUp(db, await person(db, "Dritt Test"), s, new Date("2027-05-03T08:00:00Z"));
    const result = await changeStatus(db, { registrationId: first.id, to: "cancelled", actor: MEMBER, now: new Date("2027-05-04T08:00:00Z") });
    assert.deepEqual(result.promoted, [second.id]);
    assert.equal(await status(db, second.id), "registered");
    assert.equal(await status(db, third.id), "waitlisted");
    const history = await db.selectFrom("registration_history").select(["actor_kind", "from_status", "to_status"])
      .where("registration_id", "=", second.id).orderBy("id").execute();
    assert.deepEqual(history.map((h) => `${h.actor_kind}:${h.from_status}→${h.to_status}`), ["member:null→waitlisted", "system:waitlisted→registered"]);
  });
});

test("member cancellation stops at the cutoff; admins still can, but then nobody is promoted inside 24 h", async () => {
  await withDb(async (db) => {
    const s = await directShift(db, 1, "2027-06-12", 48); // starts 2027-06-12 09:00 CEST = 07:00Z
    const a = await signUp(db, await person(db, "Spaet Test"), s);
    const b = await signUp(db, await person(db, "Reserve Test"), s);
    const within = new Date("2027-06-11T08:00:00Z"); // 23 h before
    await assert.rejects(changeStatus(db, { registrationId: a.id, to: "cancelled", actor: MEMBER, now: within }), /Organisatoren/);
    const result = await changeStatus(db, { registrationId: a.id, to: "cancelled", actor: ADMIN, now: within });
    assert.deepEqual(result.promoted, []);
    assert.equal(await status(db, b.id), "waitlisted");
    assert.deepEqual(await promoteWaitlisted(db, { kind: "shift", id: s }, within), []);
  });
});

// Shift at 10:00 local on the DST Sundays 2027 (28 March: CET→CEST, 31 October: CEST→CET).
// The cutoff is 24 real hours before the true instant; a zone-naive version is off by an hour.
for (const c of [
  { date: "2027-03-28", startUtc: "2027-03-28T08:00:00Z", open: "2027-03-27T07:30:00Z", closed: "2027-03-27T08:30:00Z" },
  { date: "2027-10-31", startUtc: "2027-10-31T09:00:00Z", open: "2027-10-30T08:30:00Z", closed: "2027-10-30T09:30:00Z" },
]) {
  test(`DST ${c.date}: automatic promotion stops exactly 24 h before ${c.startUtc}`, async () => {
    await withDb(async (db) => {
      const d = await day(db, await event(db), c.date);
      const s = await shift(db, d, "10:00", "12:00", 1);
      const january = new Date("2027-01-04T08:00:00Z");
      await signUp(db, await person(db, "Platz Test"), s, january);
      const waiting = await signUp(db, await person(db, "Warte Test"), s, january);
      await db.updateTable("shift").set({ max: 2 }).where("id", "=", s).execute();
      assert.deepEqual(await promoteWaitlisted(db, { kind: "shift", id: s }, new Date(c.closed)), []);
      assert.deepEqual(await promoteWaitlisted(db, { kind: "shift", id: s }, new Date(c.open)), [waiting.id]);
    });
  });
}

test("DST 2027-03-28: the member cutoff (48 h) lies 48 real hours before the 10:00 start", async () => {
  await withDb(async (db) => {
    const s = await shift(db, await day(db, await event(db, { cutoff: 48 }), "2027-03-28"), "10:00", "12:00", 5);
    const january = new Date("2027-01-04T08:00:00Z");
    const a = await signUp(db, await person(db, "Vorher Test"), s, january);
    const b = await signUp(db, await person(db, "Nachher Test"), s, january);
    // Start 2027-03-28T08:00Z; 48 h before = 2027-03-26T08:00Z (09:00 CET).
    await assert.rejects(changeStatus(db, { registrationId: b.id, to: "cancelled", actor: MEMBER, now: new Date("2027-03-26T08:30:00Z") }), /Organisatoren/);
    await changeStatus(db, { registrationId: a.id, to: "cancelled", actor: MEMBER, now: new Date("2027-03-26T07:30:00Z") });
  });
});

test("collect race: 6 parallel reports for a need of 1 give exactly one registration; an unplanned day takes everyone", async () => {
  await withDb(async (db) => {
    const e = await event(db, { mode: "collect" });
    const d = await day(db, e, "2027-06-19", 1);
    const people = await Promise.all(Array.from({ length: 6 }, (_, i) => person(db, `Sammler ${i}`)));
    const results = await Promise.all(people.map((p) => signUpCollect(db, { personId: p, dayId: d, wholeDay: true, windowIds: [], now: EARLY, verified: true })));
    assert.equal(results.filter((r) => r.status === "registered").length, 1);
    const open = await day(db, e, "2027-06-20");
    assert.equal((await signUpCollect(db, { personId: people[0]!, dayId: open, wholeDay: true, windowIds: [], now: EARLY, verified: true })).status, "registered");
  }, 6);
});

test("collect: need defaults to the shifts' minimums, beyond it goes to the reserve; whole day and windows exclude each other", async () => {
  await withDb(async (db) => {
    const d = await day(db, await event(db, { mode: "collect" }), "2027-06-19");
    await shift(db, d, "09:00", "13:00", 5, 1);
    await shift(db, d, "13:00", "17:00", 5, 1);
    const { id: morning } = await db.insertInto("availability_window").values({ day_id: d, label: "Vormittag", starts: "09:00", ends: "13:00" }).returning("id").executeTakeFirstOrThrow();
    const reg = (p: number, wholeDay: boolean, windowIds: number[]) => signUpCollect(db, { personId: p, dayId: d, wholeDay, windowIds, now: EARLY, verified: true });
    const p1 = await person(db, "Sammel Eins");
    await assert.rejects(reg(p1, true, [morning]), /nicht beides/);
    await assert.rejects(reg(p1, false, []), /nicht beides/);
    assert.equal((await reg(p1, true, [])).status, "registered");
    assert.equal((await reg(await person(db, "Sammel Zwei"), false, [morning])).status, "registered");
    const third = await reg(await person(db, "Sammel Drei"), true, []);
    assert.equal(third.status, "waitlisted");
    await assert.rejects(reg(p1, false, [morning]), /schon eingetragen/);
    await assert.rejects(signUp(db, p1, (await db.selectFrom("shift").select("id").where("day_id", "=", d).executeTakeFirstOrThrow()).id), /Verfügbarkeit/);
    // Raising the need promotes from the reserve.
    await db.updateTable("event_day").set({ need: 3 }).where("id", "=", d).execute();
    assert.deepEqual(await promoteWaitlisted(db, { kind: "day", id: d }, EARLY), [third.id]);
  });
});

test("outcomes: any helper admin may correct them, members cannot touch them", async () => {
  await withDb(async (db) => {
    const r = await signUp(db, await person(db, "Bestaetigt Test"), await directShift(db, 2));
    const after = new Date("2027-06-13T08:00:00Z");
    await changeStatus(db, { registrationId: r.id, to: "completed", actor: ADMIN, now: after });
    await assert.rejects(changeStatus(db, { registrationId: r.id, to: "cancelled", actor: MEMBER, now: after }), /nicht erlaubt/);
    assert.equal((await changeStatus(db, { registrationId: r.id, to: "no_show", actor: { kind: "admin", adminId: 2 }, now: after })).status, "no_show");
    const history = await db.selectFrom("registration_history").select("actor_admin_id").where("registration_id", "=", r.id).orderBy("id").execute();
    assert.deepEqual(history.map((h) => h.actor_admin_id), [null, 1, 2]);
  });
});

test("points: once per event, completed and not_needed count, to the Hauptteam of the season, no team counts for none", async () => {
  await withDb(async (db) => {
    const { id: team } = await db.insertInto("team").values({ gender: "Damen", category: "1", liga: "2. Liga" }).returning("id").executeTakeFirstOrThrow();
    const member = (await addRosterPlayer(db, { name: "Team Test", team_id: team })).personId;
    const guest = await person(db, "Gast Test");
    const e = await event(db, { points: 1.5 });
    const d = await day(db, e, "2027-06-12");
    const s1 = await shift(db, d, "09:00", "11:00", 5);
    const s2 = await shift(db, d, "11:00", "13:00", 5);
    const other = await shift(db, await day(db, await event(db, { points: 2 }), "2027-07-03"), "09:00", "12:00", 5);
    const after = new Date("2027-08-01T08:00:00Z");
    const confirm = async (p: number, s: number, to: "completed" | "not_needed" | "no_show") =>
      changeStatus(db, { registrationId: (await signUp(db, p, s)).id, to, actor: ADMIN, now: after });
    await confirm(member, s1, "completed");
    await confirm(member, s2, "not_needed");
    await confirm(member, other, "no_show");
    await confirm(guest, s1, "completed");
    // A guest never counts for a team, even with a team assignment.
    const { id: visitor } = await db.insertInto("person").values({ name: "Besuch Test", kind: "guest" }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("team_assignment").values({ person_id: visitor, team_id: team, season: 2027, is_primary: true }).execute();
    await confirm(visitor, s1, "completed");
    // Reserve: a full shift, the entry stays on the reserve, is closed after the day and earns nothing.
    const full = await shift(db, d, "14:00", "16:00", 1);
    await signUp(db, await person(db, "Platz Test"), full);
    const reserve = (await addRosterPlayer(db, { name: "Reserve Test", team_id: team })).personId;
    const waiting = await signUp(db, reserve, full);
    await assert.rejects(changeStatus(db, { registrationId: waiting.id, to: "not_needed", actor: ADMIN, now: after }), /nicht erlaubt/);
    await assert.rejects(changeStatus(db, { registrationId: waiting.id, to: "completed", actor: ADMIN, now: after }), /nicht erlaubt/);
    await closeEndedWaitlists(db, after);
    const rows = await earnedPoints(db, 2027);
    assert.deepEqual(rows.map((r) => [r.personId, r.points, r.teamId]), [[member, 1.5, team], [guest, 1.5, null], [visitor, 1.5, null]].sort((a, b) => Number(a[0]) - Number(b[0])));
    assert.deepEqual([...teamTotals(rows)], [[team, 1.5]]);
  });
});

test("urgent: a shift below its minimum within six weeks, not later and not once filled", async () => {
  await withDb(async (db) => {
    const soon = await event(db);
    const s = await shift(db, await day(db, soon, "2027-05-20"), "09:00", "13:00", 3, 1);
    const late = await event(db);
    await shift(db, await day(db, late, "2027-08-20"), "09:00", "13:00", 3, 1);
    assert.deepEqual(await urgentEventIds(db, EARLY), [soon]);
    await signUp(db, await person(db, "Retter Test"), s);
    assert.deepEqual(await urgentEventIds(db, EARLY), []);
  });
});

test("urgent, collect mode: a day below its need counts without any shifts; a met need does not", async () => {
  await withDb(async (db) => {
    const cup = await event(db, { mode: "collect" });
    const d = await day(db, cup, "2027-05-20", 1);
    assert.deepEqual(await urgentEventIds(db, EARLY), [cup]);
    await db.updateTable("event").set({ signups_close_at: EARLY }).where("id", "=", cup).execute();
    assert.deepEqual(await urgentEventIds(db, EARLY), [], "sign-up closed: not urgent any more");
    await db.updateTable("event").set({ signups_close_at: null }).where("id", "=", cup).execute();
    await signUpCollect(db, { personId: await person(db, "Helfer Test"), dayId: d, wholeDay: true, windowIds: [], verified: true, now: EARLY });
    assert.deepEqual(await urgentEventIds(db, EARLY), []);
  });
});

test("reserve entries close after their day (Europe/Zurich midnight), others stay", async () => {
  await withDb(async (db) => {
    const s = await directShift(db, 1, "2027-06-12");
    const placed = await signUp(db, await person(db, "Drin Test"), s);
    const waiting = await signUp(db, await person(db, "Draussen Test"), s);
    // 2027-06-13 00:00 CEST = 2027-06-12T22:00Z
    assert.equal(await closeEndedWaitlists(db, new Date("2027-06-12T21:59:00Z")), 0);
    assert.equal(await closeEndedWaitlists(db, new Date("2027-06-12T22:00:00Z")), 1);
    assert.equal(await status(db, waiting.id), "cancelled");
    assert.equal(await status(db, placed.id), "registered");
  });
});

test("persons with registrations cannot be deleted; merging moves the registrations along", async () => {
  await withDb(async (db) => {
    const p = await person(db, "Bleib Test");
    await db.updateTable("person").set({ imported_at: new Date("2026-12-01T00:00:00Z") }).where("id", "=", p).execute();
    const reg = await signUp(db, p, await directShift(db, 2));
    await assert.rejects(db.deleteFrom("person").where("id", "=", p).execute(), /foreign key/);
    const into = await person(db, "Ziel Test");
    await mergePersons(db, p, into);
    const row = await db.selectFrom("registration").select("person_id").where("id", "=", reg.id).executeTakeFirstOrThrow();
    assert.equal(row.person_id, into);
  });
});
