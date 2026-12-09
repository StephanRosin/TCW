// Fairgate import and merge against PostgreSQL; the sheet and all names are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addRosterPlayer, openTestDb } from "../../db/test-db.js";
import type { TcwDb } from "../../db/kysely.js";
import { applyImport, listPersons, mergePersons, parseFairgateContacts, planImport, previewImport } from "./persons-admin.js";
import { createPlayer } from "./players-admin.js";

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
    assert.deepEqual(await applyImport(db, contacts, { create: [2, 4], link: [] }), { linked: 1, created: 2 });
    const persons = await listPersons(db);
    assert.deepEqual(persons.find((p) => p.id === hans)!.emails, ["hans@example.test"]);
    assert.ok(persons.some((p) => p.name === "Anna Beispiel" && p.emails[0] === "anna@example.test"));
    assert.ok(persons.some((p) => p.name === "Otto Ohnemail" && p.emails.length === 0));
    assert.equal(persons.length, 4);

    assert.deepEqual(await applyImport(db, contacts, { create: [4], link: [4] }), { linked: 0, created: 0 });
    assert.equal((await listPersons(db)).length, 4);
    const again = await previewImport(db, SHEET);
    assert.deepEqual(again.filter((r) => r.action === "link" || r.action === "create"), []);
  });
});

test("merge: an imported person goes into a roster person, never the other way round", async () => {
  await withRoster(async (db, { hans, rita }) => {
    await applyImport(db, await parseFairgateContacts(SHEET), { create: [], link: [] });
    const anna = (await listPersons(db)).find((p) => p.name === "Anna Beispiel")!;
    assert.equal(anna.mergeable, true);
    await assert.rejects(mergePersons(db, hans, anna.id), /ohne Team/);
    // Not imported (e.g. a former roster person without team and registry link): never merged away.
    const { id: old } = await db.insertInto("person").values({ name: "Alt Person" }).returning("id").executeTakeFirstOrThrow();
    assert.equal((await listPersons(db)).find((p) => p.id === old)!.mergeable, false);
    await assert.rejects(mergePersons(db, old, rita), /Nur importierte/);
    await assert.rejects(mergePersons(db, anna.id, anna.id), /mit sich selbst/);
    // An anonymised person neither takes over nor hands on data.
    const { id: gone } = await db.insertInto("person").values({ name: "Gone", kind: "guest", active: false }).returning("id").executeTakeFirstOrThrow();
    await assert.rejects(mergePersons(db, anna.id, gone), /Anonymisierte/);
    await assert.rejects(mergePersons(db, gone, rita), /Anonymisierte/);
    const goneRow = (await listPersons(db)).find((p) => p.id === gone)!;
    assert.deepEqual([goneRow.active, goneRow.mergeable], [false, false]);
    await mergePersons(db, anna.id, rita);
    const persons = await listPersons(db);
    assert.equal(persons.some((p) => p.id === anna.id), false);
    assert.deepEqual(persons.find((p) => p.id === rita)!.emails, ["anna@example.test"]);
    assert.equal(persons.find((p) => p.id === rita)!.teams, 1);
  });
});

const contact = (row: number, name: string, email: string | null, extra: Partial<{ parenthesis: boolean; badEmail: boolean }> = {}) =>
  ({ row, name, email, parenthesis: false, badEmail: false, ...extra });

test("plan: a typo address is unclear even with one same-name person; names without latin letters are never matched", () => {
  const current = { persons: new Map([[1, { name: "Karl Kaputt", emails: [] }], [2, { name: "?", emails: [] }]]), owner: new Map<string, number[]>() };
  const plan = planImport([contact(2, "Karl Kaputt", null, { badEmail: true }), contact(3, "李 小龙", "li@example.test"), contact(4, "Karl Kaputt", null)], current);
  assert.deepEqual(plan.map((r) => r.action), ["decide", "decide", "known"]);
  assert.match(plan[1]!.reason!, /nicht vergleichbar/);
  assert.deepEqual(plan[1]!.persons, []);
});

test("apply: an unclear row can add its address to the one same-name person instead of a duplicate", async () => {
  await withRoster(async (db, { hans }) => {
    await db.insertInto("person_email").values({ email: "old@example.test", person_id: hans }).execute();
    const contacts = await parseFairgateContacts(SHEET);
    assert.match((await previewImport(db, SHEET)).find((r) => r.row === 2)!.reason!, /andere E-Mail/);
    // Row 3 has no same-name person: a link choice there does nothing.
    assert.deepEqual(await applyImport(db, contacts, { create: [], link: [2, 3] }), { linked: 1, created: 1 });
    assert.deepEqual((await listPersons(db)).find((p) => p.id === hans)!.emails, ["hans@example.test", "old@example.test"]);
  });
});

test("createPlayer takes over an imported member and links it to the registry, never a second person", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: team_id } = await db.insertInto("team").values({ gender: "Herren", category: "1", liga: "3. Liga" }).returning("id").executeTakeFirstOrThrow();
    const imported = async (name: string) =>
      (await db.insertInto("person").values({ name, imported_at: new Date() }).returning("id").executeTakeFirstOrThrow()).id;
    // One-word names: enrichPlayer stops before any network access.
    const solo = await imported("Einzel");
    await createPlayer(db, { name: "Einzel", klassierung: "R5", mytennisId: "", team_id, captain_status: 0 }, 1000);
    const withId = await imported("Zweit");
    await createPlayer(db, { name: "Zweit", klassierung: "R6", mytennisId: "4242", team_id, captain_status: 0 }, 1000);
    const persons = await db.selectFrom("person as p").leftJoin("player_registry as r", "r.id", "p.registry_id")
      .select(["p.id", "p.registry_id", "r.klassierung"]).orderBy("p.id").execute();
    assert.equal(persons.length, 2, "no second person");
    assert.deepEqual(persons.map((p) => [p.id, p.registry_id !== null, p.klassierung]), [[solo, true, "R5"], [withId, true, "R6"]]);

    // A helper guest who joins a team becomes a member (Helferpunkte and "Mein Team" need kind member).
    const guest = (await db.insertInto("person").values({ name: "Gastlich", kind: "guest" }).returning("id").executeTakeFirstOrThrow()).id;
    await createPlayer(db, { name: "Gastlich", klassierung: "", mytennisId: "", team_id, captain_status: 0 }, 1000);
    assert.equal((await db.selectFrom("person").select("kind").where("id", "=", guest).executeTakeFirstOrThrow()).kind, "member");

    await imported("Doppel");
    await imported("Doppel");
    await assert.rejects(createPlayer(db, { name: "Doppel", klassierung: "", mytennisId: "4343", team_id, captain_status: 0 }, 1000), /mehrere Personen/);
  } finally {
    await close();
  }
});

test("plan: a shared family address is known for its same-name owner and left to decide for anyone else", () => {
  const current = {
    persons: new Map([[1, { name: "Hans Muster", emails: ["familie@example.test"] }], [2, { name: "Lea Muster", emails: [] }]]),
    owner: new Map([["familie@example.test", [1]]]),
  };
  const plan = planImport([contact(2, "Hans Muster", "familie@example.test"), contact(3, "Lea Muster", "familie@example.test"), contact(4, "Mia Muster", "familie@example.test")], current);
  // Mia has no person: like after a merge into Hans, the address stays known (no duplicate invited).
  assert.deepEqual(plan.map((r) => r.action), ["known", "decide", "known"]);
  assert.deepEqual(plan[0]!.persons.map((p) => p.id), [1]);
  assert.match(plan[1]!.reason!, /Adresse gehört schon: Hans Muster/);
});

test("shared address: link it to a second person, merge keeps it once", async () => {
  await withRoster(async (db, { hans, rita }) => {
    await db.insertInto("person_email").values({ email: "familie@example.test", person_id: hans }).execute();
    await db.insertInto("person_email").values({ email: "familie@example.test", person_id: rita }).execute();
    const owners = await db.selectFrom("person_email").select("person_id").where("email", "=", "familie@example.test").orderBy("person_id").execute();
    assert.deepEqual(owners.map((o) => o.person_id), [hans, rita].sort((a, b) => a - b));
    // A guest on the same family address merged into the member: one address, no key violation.
    const { id: guest } = await db.insertInto("person").values({ name: "Gast Muster", kind: "guest", imported_at: new Date() }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("person_email").values({ email: "familie@example.test", person_id: guest, source: "guest", verified_at: new Date("2027-01-02T00:00:00Z") }).execute();
    await db.insertInto("person_email").values({ email: "gast@example.test", person_id: guest, source: "guest" }).execute();
    await mergePersons(db, guest, rita);
    assert.deepEqual((await listPersons(db)).find((p) => p.id === rita)!.emails, ["familie@example.test", "gast@example.test"]);
    const kept = await db.selectFrom("person_email").select("verified_at").where("person_id", "=", rita).where("email", "=", "familie@example.test").executeTakeFirstOrThrow();
    assert.deepEqual(kept.verified_at, new Date("2027-01-02T00:00:00Z"));
  });
});

