// Merging persons with helper registrations (C7d) against PostgreSQL. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergePersons } from "../admin/persons-admin.js";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { adminChangeStatus } from "./manage.js";
import { signUpCollect, signUpDirect } from "./registrations.js";
import { personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-01T08:00:00Z");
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
