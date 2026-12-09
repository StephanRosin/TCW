// Data protection requests (C7e) against PostgreSQL. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { adminChangeStatus } from "./manage.js";
import { enqueueMail } from "./outbox.js";
import { anonymisePerson, personData } from "./privacy.js";
import { signUpDirect } from "./registrations.js";
import { deliver, personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-15T08:00:00Z");
const base = { season: 2027, points: 2, visible: true, cancelCutoffHours: 48, signupsCloseAt: null } as const;

test("privacy: Auskunft lists everything; anonymising keeps the points, cancels what is ahead and forgets the person", async () => {
  await withDb(async (db) => {
    const event = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const past = await saveDay(db, { eventId: event, day: "2027-06-10", need: null }, NOW);
    const ahead = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, NOW);
    const done = await saveShift(db, { dayId: past, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 5 }, NOW);
    const open = await saveShift(db, { dayId: ahead, label: "Grill", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const tom = await personWithEmail(db, "Tom Muster", "tom@example.test");
    const early = new Date("2027-06-01T08:00:00Z");
    const worked = (await signUpDirect(db, { personId: lea, shiftId: done, verified: true, now: early, note: "Bringe Kuchen" })).id;
    const coming = (await signUpDirect(db, { personId: lea, shiftId: open, verified: true, now: early })).id;
    const reserve = (await signUpDirect(db, { personId: tom, shiftId: open, verified: true, now: early })).id;
    await adminChangeStatus(db, { registrationIds: [worked], to: "completed", adminId: 7, now: NOW });
    await db.updateTable("registration").set({ signup_email: "lea.tippte@example.test" }).where("person_id", "=", lea).execute();
    // A second completed shift at the same event earns nothing more (points once per event).
    const late = await saveShift(db, { dayId: past, label: "Abbau", starts: "22:00", ends: "23:00", min: 0, max: 5 }, NOW);
    const second = (await signUpDirect(db, { personId: lea, shiftId: late, verified: true, now: early })).id;
    await adminChangeStatus(db, { registrationIds: [second], to: "not_needed", adminId: 7, now: NOW });
    await db.insertInto("identity_audit").values({ at: NOW, action: "lookup", person_id: lea, ip: "203.0.113.5", detail: "" }).execute();
    await db.insertInto("throttle").values({ key: "signup:email:lea@example.test", window_start: NOW, hits: 1 }).execute();
    await deliver(db, NOW);
    await enqueueMail(db, { kind: "promoted", registrationId: coming, now: NOW });

    const data = await personData(db, lea);
    assert.equal(data.person.name, "Lea Muster");
    assert.deepEqual(data.emails.map((e) => e.email), ["lea@example.test"]);
    assert.deepEqual(data.registrations.map((r) => [r.id, r.status, r.points, r.note]),
      [[worked, "completed", 2, "Bringe Kuchen"], [second, "not_needed", 0, ""], [coming, "registered", 0, ""]]);
    assert.equal(data.registrations[0]?.signupEmail, "lea.tippte@example.test");
    assert.deepEqual(data.mails.map((m) => [m.kind, m.sentAt]), [["promoted", null]]);
    assert.ok(data.history.length >= 3);
    assert.equal(data.identityAudit[0]?.ip, "203.0.113.5");

    assert.deepEqual(await anonymisePerson(db, { personId: lea, adminId: 7, now: NOW }), { cancelled: 1 });
    const after = await personData(db, lea);
    assert.deepEqual(after.person, { id: lea, name: "Anonymisiert", kind: "member", active: false, importedAt: null, language: "de" });
    assert.deepEqual(after.emails, []);
    assert.deepEqual(after.identityAudit, []);
    assert.deepEqual(after.registrations.map((r) => [r.status, r.points, r.note, r.signupEmail]),
      [["completed", 2, "", null], ["not_needed", 0, "", null], ["cancelled", 0, "", null]], "the point stays, the typed address goes");
    assert.deepEqual(after.mails, []);
    const tomNow = await db.selectFrom("registration").select("status").where("id", "=", reserve).executeTakeFirstOrThrow();
    assert.equal(tomNow.status, "registered", "the freed place went to the reserve");
    const mails = await deliver(db, NOW);
    assert.deepEqual(mails.map((m) => m.to), ["tom@example.test"], "Tom hears he moved up; nothing goes to Lea");
    assert.equal((await db.selectFrom("throttle").select("key").where("key", "like", "%lea@%").execute()).length, 0);
    await assert.rejects(anonymisePerson(db, { personId: lea, adminId: 7, now: NOW }), /schon anonymisiert/);

    const { id: team } = await db.insertInto("team").values({ gender: "Herren", category: "1", liga: "3. Liga" }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("team_assignment").values({ person_id: tom, team_id: team, season: 2027 }).execute();
    await assert.rejects(anonymisePerson(db, { personId: tom, adminId: 7, now: NOW }), /Fairgate/);
  });
});
