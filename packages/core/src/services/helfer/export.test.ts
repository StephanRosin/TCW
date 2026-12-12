// CSV export (C7f). Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { csvCell, registrationsCsv, registrationsCsvFilename } from "./export.js";
import { signUpDirect } from "./registrations.js";
import { personWithEmail, withDb } from "./test-mail.js";

test("csvCell: formulas neutralised, every cell quoted", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
  for (const s of ["+41 79", "-1", "@SUM(A1)", "\tx", "\rx", "\nx", " =1+1", "\u00A0=1", "\uFF1D1+1", "\uFF0B1", "\uFF0D1", "\uFF20x"]) {
    assert.equal(csvCell(s)[1], "'", JSON.stringify(s));
  }
  assert.equal(csvCell("x,=1+1"), '"x,=1+1"');
  assert.equal(csvCell("a;b"), '"a;b"');
  assert.equal(csvCell("Zeile\nzwei"), '"Zeile\nzwei"');
  assert.equal(csvCell("Lea"), '"Lea"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(3), '"3"');
});

test("registrationsCsv: one row per registration with address, status and a harmless note", async () => {
  await withDb(async (db) => {
    const now = new Date("2027-06-01T08:00:00Z");
    const event = await saveEvent(db, { season: 2027, points: 1, visible: true, cancelCutoffHours: 48, signupsCloseAt: null, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, now);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, now);
    const lea = await personWithEmail(db, "Lea Muster", "lea@example.test");
    // An unconfirmed address sorts first by name; the confirmed one must win.
    await db.insertInto("person_email").values({ person_id: lea, email: "a.unbestaetigt@example.test" }).execute();
    await db.updateTable("person_email").set({ verified_at: now }).where("email", "=", "lea@example.test").execute();
    await signUpDirect(db, { personId: lea, shiftId: bar, verified: true, now, note: "=1+1" });
    await signUpDirect(db, { personId: await personWithEmail(db, "Tom Muster", "tom@example.test"), shiftId: bar, verified: true, now });
    const csv = await registrationsCsv(db, event);
    assert.ok(csv.startsWith('\uFEFF"Name";"E-Mail";'));
    const lines = csv.trim().split("\r\n");
    assert.equal(lines.length, 3);
    assert.equal(lines[1], `"Lea Muster";"lea@example.test";"";"2027-06-20";"Bar, 18:00–22:00";"";"";"eingetragen";"";"'=1+1"`);
    assert.match(lines[2]!, /^"Tom Muster";"tom@example\.test";.*;"Reserve";"1";""$/);
  });
});

test("registrationsCsvFilename: ASCII slug from event name and season", () => {
  assert.equal(registrationsCsvFilename("Herbst-Arbeitstag", 2026, 8), "anmeldungen-2026-herbst-arbeitstag.csv");
  assert.equal(registrationsCsvFilename("Grümpi & Öffnung 2027!", 2027, 3), "anmeldungen-2027-gruempi-oeffnung-2027.csv");
  assert.equal(registrationsCsvFilename("!!!", 2027, 9), "anmeldungen-2027-anlass-9.csv");
});
