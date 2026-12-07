// CSV export (C7f). Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveDay, saveEvent, saveShift } from "./events.js";
import { csvCell, registrationsCsv } from "./export.js";
import { signUpDirect } from "./registrations.js";
import { personWithEmail, withDb } from "./test-mail.js";

test("csvCell: formulas neutralised, separators quoted", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
  for (const s of ["+41 79", "-1", "@SUM(A1)", "\tx"]) assert.equal(csvCell(s).replace(/^"/, "")[0], "'", s);
  assert.equal(csvCell("a;b"), '"a;b"');
  assert.equal(csvCell("Zeile\nzwei"), '"Zeile\nzwei"');
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(3), "3");
});

test("registrationsCsv: one row per registration with address, status and a harmless note", async () => {
  await withDb(async (db) => {
    const now = new Date("2027-06-01T08:00:00Z");
    const event = await saveEvent(db, { season: 2027, points: 1, visible: true, cancelCutoffHours: 48, signupsCloseAt: null, name: "Fest", mode: "direct" });
    const day = await saveDay(db, { eventId: event, day: "2027-06-20", need: null }, now);
    const bar = await saveShift(db, { dayId: day, label: "Bar", starts: "18:00", ends: "22:00", min: 0, max: 1 }, now);
    await signUpDirect(db, { personId: await personWithEmail(db, "Lea Muster", "lea@example.test"), shiftId: bar, verified: true, now, note: "=1+1" });
    await signUpDirect(db, { personId: await personWithEmail(db, "Tom Muster", "tom@example.test"), shiftId: bar, verified: true, now });
    const csv = await registrationsCsv(db, event);
    assert.ok(csv.startsWith("\uFEFFName;E-Mail;"));
    const lines = csv.trim().split("\r\n");
    assert.equal(lines.length, 3);
    assert.match(lines[1]!, /^Lea Muster;lea@example\.test;;2027-06-20;Bar, 18:00–22:00;;;eingetragen;;'=1\+1$/);
    assert.match(lines[2]!, /^Tom Muster;tom@example\.test;.*;Reserve;1;$/);
  });
});
