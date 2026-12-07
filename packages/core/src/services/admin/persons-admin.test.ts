// Fairgate import and merge against PostgreSQL; the sheet and all names are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addRosterPlayer, openTestDb } from "../../db/test-db.js";
import type { TcwDb } from "../../db/kysely.js";
import { applyImport, listPersons, mergePersons, parseFairgateContacts, previewImport } from "./persons-admin.js";

const SHEET = readFileSync(new URL("./fairgate-sample.xlsx", import.meta.url));

async function withRoster(run: (db: TcwDb, ids: { hans: number; rita: number }) => Promise<void>): Promise<void> {
  const { db, close } = await openTestDb();
  try {
    const { id: team_id } = await db.insertInto("team").values({ gender: "Herren", category: "1", liga: "3. Liga" }).returning("id").executeTakeFirstOrThrow();
    const hans = (await addRosterPlayer(db, { name: "Hans Muster", team_id })).personId;
    const rita = (await addRosterPlayer(db, { name: "Rita Roster", team_id })).personId;
    await run(db, { hans, rita });
  } finally {
    await close();
  }
}

test("parse keeps only name and email, turns 'Last, First' around and flags odd rows", async () => {
  const contacts = await parseFairgateContacts(SHEET);
  assert.equal(contacts.length, 8);
  assert.deepEqual(contacts[0], { row: 2, name: "Hans Muster", email: "hans@example.test", parenthesis: false, badEmail: false });
  assert.deepEqual(contacts[3], { row: 5, name: "Eva Familie", email: "eva@example.test", parenthesis: true, badEmail: false });
  assert.equal(contacts[4]!.badEmail, true);
  assert.equal(contacts[4]!.email, null);
  assert.ok(contacts.every((c) => !JSON.stringify(c).includes("Teststrasse")));
});

test("parse refuses a sheet without the Fairgate columns and a file that is no xlsx", async () => {
  await assert.rejects(parseFairgateContacts(Buffer.from("Kontakte;Primäre E-Mail\n")), /keine lesbare Excel-Datei/);
});

test("preview: link by unique name, create new, everything ambiguous to decide", async () => {
  await withRoster(async (db, { hans }) => {
    const plan = await previewImport(db, SHEET);
    const byRow = new Map(plan.map((r) => [r.row, r]));
    assert.equal(byRow.get(2)!.action, "link");
    assert.equal(byRow.get(2)!.persons[0]!.id, hans);
    assert.equal(byRow.get(3)!.action, "create");
    assert.match(byRow.get(4)!.reason!, /keine E-Mail/);
    assert.match(byRow.get(5)!.reason!, /Klammerzusatz/);
    assert.match(byRow.get(6)!.reason!, /ungültige E-Mail/);
    assert.match(byRow.get(7)!.reason!, /Name mehrfach/);
    assert.equal(byRow.get(8)!.action, "decide");
    assert.equal(byRow.get(9)!.action, "known");
    // Preview writes nothing.
    assert.equal((await db.selectFrom("person_email").select("email").execute()).length, 0);
  });
});

test("apply: only the ticked decide rows are created; a second run creates nothing", async () => {
  await withRoster(async (db, { hans }) => {
    const contacts = await parseFairgateContacts(SHEET);
    // Row 2 is a link row: ticking it must not create a second Hans.
    assert.deepEqual(await applyImport(db, contacts, [2, 4]), { linked: 1, created: 2 });
    const persons = await listPersons(db);
    assert.deepEqual(persons.find((p) => p.id === hans)!.emails, ["hans@example.test"]);
    assert.ok(persons.some((p) => p.name === "Anna Beispiel" && p.emails[0] === "anna@example.test"));
    assert.ok(persons.some((p) => p.name === "Otto Ohnemail" && p.emails.length === 0));
    assert.equal(persons.length, 4);

    assert.deepEqual(await applyImport(db, contacts, [4]), { linked: 0, created: 0 });
    assert.equal((await listPersons(db)).length, 4);
    const again = await previewImport(db, SHEET);
    assert.deepEqual(again.filter((r) => r.action === "link" || r.action === "create"), []);
  });
});

test("merge: an imported person goes into a roster person, never the other way round", async () => {
  await withRoster(async (db, { hans, rita }) => {
    await applyImport(db, await parseFairgateContacts(SHEET), []);
    const anna = (await listPersons(db)).find((p) => p.name === "Anna Beispiel")!;
    assert.equal(anna.mergeable, true);
    await assert.rejects(mergePersons(db, hans, anna.id), /ohne Team/);
    await assert.rejects(mergePersons(db, anna.id, anna.id), /mit sich selbst/);
    await mergePersons(db, anna.id, rita);
    const persons = await listPersons(db);
    assert.equal(persons.some((p) => p.id === anna.id), false);
    assert.deepEqual(persons.find((p) => p.id === rita)!.emails, ["anna@example.test"]);
    assert.equal(persons.find((p) => p.id === rita)!.teams, 1);
  });
});
