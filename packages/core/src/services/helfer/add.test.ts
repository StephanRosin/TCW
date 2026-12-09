// "Helfer eintragen" (C7g) against PostgreSQL. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { CapacityError } from "../admin/errors.js";
import { adminAddRegistration, findPersons } from "./manage.js";
import { signUpDirect } from "./registrations.js";
import { personWithEmail, withDb } from "./test-mail.js";

const NOW = new Date("2027-06-01T08:00:00Z");
const base = { season: 2027, points: 1, visible: true, cancelCutoffHours: 48, signupsCloseAt: null } as const;
const ADMIN = 7;

test("add: registered needs a place and no clash, completed needs neither; no twins, no mail, right mode only", async () => {
  await withDb(async (db) => {
    const fest = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: fest, day: "2027-06-20", need: null }, NOW);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    const grill = await saveShift(db, { dayId: day, label: "Grill", starts: "19:00", ends: "21:00", min: 0, max: 5 }, NOW);
    const cup = await saveEvent(db, { ...base, name: "Cup", mode: "collect" });
    const cupDay = await saveDay(db, { eventId: cup, day: "2027-07-03", need: 3 }, NOW);
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    const tom = await personWithEmail(db, "Tom Muster", "tom@example.test");
    await signUpDirect(db, { personId: lea, shiftId: bar, verified: true, now: NOW });
    const add = (personId: number, place: { shiftId?: number; dayId?: number }, status = "registered", overCapacity = false) =>
      adminAddRegistration(db, { personId, ...place, status, adminId: ADMIN, now: NOW, overCapacity });

    // CapacityError: the admin server answers with `full`, the screen offers "Trotzdem eintragen".
    await assert.rejects(add(tom, { shiftId: bar }), (e) => e instanceof CapacityError && /voll/.test(e.message));
    await add(tom, { shiftId: bar }, "registered", true);
    await assert.rejects(add(tom, { shiftId: bar }), /schon eingetragen/);
    await assert.rejects(add(lea, { shiftId: grill }), /zu dieser Zeit/, "clash with her Bar shift");
    const done = await add(lea, { shiftId: grill }, "completed");
    await assert.rejects(add(lea, { dayId: cupDay, shiftId: bar }), /Schicht oder einen Tag/);
    await assert.rejects(add(lea, { dayId: day }), /Schicht wählen/);
    await assert.rejects(add(lea, { shiftId: bar }, "cancelled"), /eingetragen oder erledigt/);
    const cupReg = await add(lea, { dayId: cupDay });
    await assert.rejects(add(lea, { dayId: cupDay }, "completed"), /schon gemeldet/);

    const rows = await db.selectFrom("registration").select(["id", "status", "shift_id", "whole_day", "verified"]).where("id", "in", [done.id, cupReg.id]).orderBy("id").execute();
    assert.deepEqual(rows.map((r) => [r.status, r.shift_id, r.whole_day, r.verified]), [["completed", grill, false, true], ["registered", null, true, true]]);
    const history = await db.selectFrom("registration_history").select(["actor_kind", "actor_admin_id", "detail"]).where("registration_id", "=", done.id).executeTakeFirstOrThrow();
    assert.deepEqual(history, { actor_kind: "admin", actor_admin_id: ADMIN, detail: "vom Admin eingetragen" });
    assert.equal((await db.selectFrom("mail_outbox").select("id").execute()).length, 0, "no mail");
    await db.updateTable("person").set({ active: false }).where("id", "=", tom).execute();
    await assert.rejects(add(tom, { shiftId: grill }, "completed"), /nicht mehr aktiv/);
  });
});

test("findPersons: literal text, at least two characters, active persons only", async () => {
  await withDb(async (db) => {
    await personWithEmail(db, "Anna 100% Muster", "anna@example.test");
    await personWithEmail(db, "Ben_Beispiel", "ben@example.test");
    const gone = await personWithEmail(db, "Anna Alt", "alt@example.test");
    await db.updateTable("person").set({ active: false }).where("id", "=", gone).execute();
    assert.deepEqual((await findPersons(db, "anna")).map((p) => p.name), ["Anna 100% Muster"]);
    assert.deepEqual((await findPersons(db, "0%")).map((p) => p.name), ["Anna 100% Muster"]);
    assert.deepEqual(await findPersons(db, "%"), []);
    assert.deepEqual((await findPersons(db, "n_B")).map((p) => p.name), ["Ben_Beispiel"]);
    assert.deepEqual((await findPersons(db, "a_n")), [], "underscore is not a wildcard");
  });
});

test("add: an external person is created with the registration, never twice, never orphaned", async () => {
  await withDb(async (db) => {
    const fest = await saveEvent(db, { ...base, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: fest, day: "2027-06-20", need: null }, NOW);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, NOW);
    await personWithEmail(db, "Lea Müller", "lea@example.test");
    const add = (newPerson: string, overCapacity = false) =>
      adminAddRegistration(db, { newPerson, shiftId: bar, status: "registered", adminId: ADMIN, now: NOW, overCapacity });
    const count = async () => (await db.selectFrom("person").select("id").execute()).length;

    await assert.rejects(add("Sam"), /Vor- und Nachname/);
    await assert.rejects(add("lea  mueller"), /„Lea Müller“ gibt es schon/, "same name key; the message names the stored spelling");
    await assert.rejects(add("Sam\u0000 Extern"), /Vor- und Nachname/, "control characters");
    const sam = await add("  Sam   Extern ");
    const person = await db.selectFrom("person").select(["name", "kind"]).where("id", "=", sam.personId).executeTakeFirstOrThrow();
    assert.deepEqual(person, { name: "Sam Extern", kind: "guest" });
    assert.equal((await db.selectFrom("person_email").select("person_id").where("person_id", "=", sam.personId).execute()).length, 0);
    const before = await count();
    await assert.rejects(add("Kim Extern"), /voll/);
    assert.equal(await count(), before, "a refused add leaves no person behind");
    await add("Kim Extern", true);
    await assert.rejects(add("Sam Extern"), /gibt es schon/);
    await assert.rejects(adminAddRegistration(db, { personId: sam.personId, newPerson: "X Y", shiftId: bar, status: "registered", adminId: ADMIN, now: NOW }), /wählen oder neu/);
  });
});
