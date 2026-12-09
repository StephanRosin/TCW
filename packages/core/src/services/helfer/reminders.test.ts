// Reminder two days before (C4b) against PostgreSQL, including both DST switches. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { TcwDb } from "../../db/kysely.js";
import { inspectToken } from "./identity.js";
import { queueReminders } from "./reminders.js";
import { deliver, tokenIn, personWithEmail, withDb } from "./test-mail.js";

const person = personWithEmail;

/** An event with one day and the given shifts; returns the shift ids. */
async function day(db: TcwDb, date: string, shifts: [string, string, string][], extra: { name?: string; visible?: boolean } = {}): Promise<number[]> {
  const { id: event } = await db.insertInto("event").values({ season: 2027, name: extra.name ?? "Clubturnier", points: 1, visible: extra.visible ?? true }).returning("id").executeTakeFirstOrThrow();
  const { id: dayId } = await db.insertInto("event_day").values({ event_id: event, day: date }).returning("id").executeTakeFirstOrThrow();
  const ids: number[] = [];
  for (const [label, starts, ends] of shifts) {
    ids.push((await db.insertInto("shift").values({ day_id: dayId, label, starts, ends, max: 5 }).returning("id").executeTakeFirstOrThrow()).id);
  }
  return ids;
}

async function register(db: TcwDb, personId: number, shiftId: number, status = "registered"): Promise<number> {
  const shift = await db.selectFrom("shift").select("day_id").where("id", "=", shiftId).executeTakeFirstOrThrow();
  const { id: eventId } = await db.selectFrom("event_day").select("event_id as id").where("id", "=", shift.day_id).executeTakeFirstOrThrow();
  return (await db.insertInto("registration").values({
    person_id: personId, event_id: eventId, day_id: shift.day_id, shift_id: shiftId, status, verified: true, signup_email: null,
    waitlisted_at: status === "waitlisted" ? new Date() : null,
  }).returning("id").executeTakeFirstOrThrow()).id;
}

test("queueing: from 08:00 Zurich two days ahead, once per person and day; reserve, cancelled and hidden events do not count", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const beat = await person(db, "Beat Reserve", "beat@example.test");
    const rita = await person(db, "Rita Weg", "rita@example.test");
    const [morning, evening] = await day(db, "2027-06-12", [["Bar", "09:00", "13:00"], ["Grill", "17:00", "20:00"]]);
    const [hidden] = await day(db, "2027-06-12", [["Kasse", "14:00", "16:00"]], { visible: false });
    await register(db, lea, morning!);
    await register(db, lea, evening!);
    await register(db, beat, morning!, "waitlisted");
    await register(db, rita, morning!, "cancelled");
    await register(db, rita, hidden!);

    assert.equal(await queueReminders(db, new Date("2027-06-10T05:59:00Z")), 0, "07:59 Zurich: too early");
    assert.equal(await queueReminders(db, new Date("2027-06-09T10:00:00Z")), 0, "three days before");
    assert.equal(await queueReminders(db, new Date("2027-06-10T06:00:00Z")), 1, "08:00 Zurich, two days before: Lea once");
    assert.equal(await queueReminders(db, new Date("2027-06-10T15:00:00Z")), 0, "the hourly rerun adds nothing");
    const rows = await db.selectFrom("mail_outbox").select(["person_id", "day", "send_by"]).execute();
    assert.deepEqual(rows, [{ person_id: lea, day: "2027-06-12", send_by: new Date("2027-06-11T22:00:00Z") }]);
  });
});

test("DST: the target day follows the Zurich calendar across both switches in 2027", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const [spring] = await day(db, "2027-03-29", [["Bar", "09:00", "13:00"]]); // switch to summer time on 28.03.
    const [autumn] = await day(db, "2027-11-01", [["Bar", "09:00", "13:00"]]); // back to winter time on 31.10.
    const [switchDay] = await day(db, "2027-03-28", [["Bar", "09:00", "13:00"]]);
    await register(db, lea, spring!);
    await register(db, lea, autumn!);
    await register(db, lea, switchDay!);
    // 26.03. 23:30 CET: the calendar says the 28th; "now + 48 h" would land on the 29th (00:30 CEST).
    assert.equal(await queueReminders(db, new Date("2027-03-26T22:30:00Z")), 1);
    // 27.03. 00:30 CET is still 26.03. in UTC: midnight, too early. 08:30 CET on 27.03. queues the 29th.
    assert.equal(await queueReminders(db, new Date("2027-03-26T23:30:00Z")), 0);
    assert.equal(await queueReminders(db, new Date("2027-03-27T06:59:00Z")), 0, "07:59 CET");
    assert.equal(await queueReminders(db, new Date("2027-03-27T07:30:00Z")), 1);
    // 30.10. 08:00 is CEST (UTC+2): 06:00 UTC queues the 1st of November, 05:59 UTC does not.
    assert.equal(await queueReminders(db, new Date("2027-10-30T05:59:00Z")), 0);
    assert.equal(await queueReminders(db, new Date("2027-10-30T06:00:00Z")), 1);
    const days = (await db.selectFrom("mail_outbox").select("day").orderBy("day").execute()).map((r) => r.day);
    assert.deepEqual(days, ["2027-03-28", "2027-03-29", "2027-11-01"]);
  });
});

test("worker: one mail lists the day's shifts in time order with a manage link each; changes until sending count", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    const rita = await person(db, "Rita Muster", "rita@example.test");
    const [morning, evening] = await day(db, "2027-06-12", [["Bar", "09:00", "13:00"], ["Grill", "17:00", "20:00"]]);
    const [nextDay] = await day(db, "2027-06-13", [["Kasse", "08:00", "10:00"]]);
    await register(db, lea, nextDay!); // another day: not in this reminder
    const leaEvening = await register(db, lea, evening!);
    const leaMorning = await register(db, lea, morning!);
    const ritaReg = await register(db, rita, morning!);
    const now = new Date("2027-06-10T07:00:00Z");
    assert.equal(await queueReminders(db, now), 2);
    await db.updateTable("registration").set({ status: "cancelled" }).where("id", "=", ritaReg).execute();

    const mails = await deliver(db, now);
    assert.equal(mails.length, 1, "Rita cancelled after queueing: no reminder");
    const mail = mails[0]!;
    assert.equal(mail.subject, "Erinnerung: Clubturnier, Samstag, 12. Juni 2027");
    assert.ok(mail.text.indexOf("Bar, 09:00–13:00") < mail.text.indexOf("Grill, 17:00–20:00"));
    assert.equal((mail.text.match(/\/link\/manage#/g) ?? []).length, 2);
    assert.ok(!mail.text.includes("Kasse"), "only the reminder's day");
    assert.ok(mail.text.includes("Am Samstag, 12. Juni 2027 hilfst du an mehreren Einsätzen mit:"));
    assert.equal((await inspectToken(db, tokenIn([mail], "manage"), "manage", now))?.registrationId, leaMorning, "first link: the morning shift");
    assert.ok(leaEvening);
    const dropped = await db.selectFrom("mail_outbox").select("last_status").where("person_id", "=", rita).executeTakeFirstOrThrow();
    assert.equal(dropped.last_status, "status");
  });
});

test("worker: the reminder goes out in the language the person last used in the app", async () => {
  await withDb(async (db) => {
    const lea = await person(db, "Lea Muster", "lea@example.test");
    await db.updateTable("person").set({ language: "en" }).where("id", "=", lea).execute();
    const [bar] = await day(db, "2027-06-12", [["Bar", "09:00", "13:00"]]);
    await register(db, lea, bar!);
    const now = new Date("2027-06-10T07:00:00Z");
    await queueReminders(db, now);
    const [mail] = await deliver(db, now);
    assert.equal(mail?.subject, "Reminder: Clubturnier, Saturday, 12 June 2027");
    assert.ok(mail!.text.includes("On Saturday, 12 June 2027 you're helping out here:\n\nClubturnier\nSaturday, 12 June 2027\nBar, 9:00 AM–1:00 PM"));
    assert.ok(mail!.html.includes('<html lang="en">'));
  });
});
