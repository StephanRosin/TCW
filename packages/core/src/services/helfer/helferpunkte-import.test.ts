// Helferpunkte → helfer import (C8a) against PostgreSQL. Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "kysely";
import { datumOf, daysOf, importHelferpunkte } from "./helferpunkte-import.js";
import { openPgTestDb } from "../../db/test-db.js";
import { TCW_SEARCH_PATH, type TcwDb } from "../../db/kysely.js";
import type { TcwSchema } from "../../db/types.js";

// The script runs as the schema owner (tcw_migrator live, postgres in the test cluster); app roles cannot read helferpunkte.
async function withDb(run: (db: TcwDb) => Promise<void>): Promise<void> {
  const { db, close } = await openPgTestDb<TcwSchema>(TCW_SEARCH_PATH, "postgres");
  try {
    await run(db);
  } finally {
    await close();
  }
}

test("daysOf: the date formats Helferpunkte uses", () => {
  assert.deepEqual(daysOf("13.6.", 2026), ["2026-06-13"]);
  assert.deepEqual(daysOf("11./12.7.", 2026), ["2026-07-11", "2026-07-12"]);
  assert.deepEqual(daysOf("17.–26.7.", 2026).length, 10);
  assert.deepEqual(daysOf("31.10.", 2026), ["2026-10-31"]);
  for (const bad of ["", "Juli", "31.2.", "26.–17.7.", "1.1.2026"]) assert.throws(() => daysOf(bad, 2026), /Unbekanntes Datum/, bad);
  for (const datum of ["13.6.", "11./12.7.", "17.–26.7.", "31.10."]) assert.equal(datumOf(daysOf(datum, 2026)), datum, "round trip");
  assert.equal(datumOf(["2027-06-30", "2027-07-01", "2027-07-02"]), "30.6.–2.7.");
  for (const bad of ["31./1.8.", "12./12.7.", "26.–17.7."]) assert.throws(() => daysOf(bad, 2026), /Unbekanntes Datum/, bad);
});

async function seed(db: TcwDb) {
  const team = async (title: string) => (await db.insertInto("team").values({ gender: "Herren", category: "Aktive", liga: title }).returning("id").executeTakeFirstOrThrow()).id;
  const [t1, t2] = [await team("1. Liga"), await team("2. Liga")];
  const person = async (name: string) => (await db.insertInto("person").values({ name }).returning("id").executeTakeFirstOrThrow()).id;
  const [anna, ben, cleo] = [await person("Anna Muster"), await person("Ben Beispiel"), await person("Cleo Probe")];
  const fairgate = await person("Dora Gast"); // imported member, no team: matched by name
  await sql`INSERT INTO helferpunkte.einstellungen VALUES ('saison', '2026')`.execute(db);
  const hpTeam = async (name: string, extern: number, einzel: number) =>
    (await sql<{ id: number }>`INSERT INTO helferpunkte.teams (name, einzel, sortierung, extern_id) VALUES (${name}, ${einzel}, 0, ${extern}) RETURNING id`.execute(db)).rows[0]!.id;
  const [h1, h2] = [await hpTeam("Herren 1", t1, 6), await hpTeam("Herren 2", t2, 6)];
  const ev = async (name: string, datum: string, punkte: number, sort: number) =>
    (await sql<{ id: number }>`INSERT INTO helferpunkte.events (name, datum, punkte, sortierung) VALUES (${name}, ${datum}, ${punkte}, ${sort}) RETURNING id`.execute(db)).rows[0]!.id;
  const [opening, cup] = [await ev("Opening", "18.4.", 1, 1), await ev("Waidcup", "17.–26.7.", 2, 2)];
  const hp = async (vorname: string, nachname: string, teamId: number | null, spieler: number | null) =>
    (await sql<{ id: number }>`INSERT INTO helferpunkte.personen (vorname, nachname, team_id, spieler_id) VALUES (${vorname}, ${nachname}, ${teamId}, ${spieler}) RETURNING id`.execute(db)).rows[0]!.id;
  const hpAnna = await hp("Anna", "Muster", h1, anna);
  const hpBen = await hp("Ben", "Beispiel", h1, ben);
  await hp("Cleo", "Probe", h2, cleo); // squad, never helped
  const hpDora = await hp("Dora", "Gast", null, null);
  const hpNeu = await hp("Emil", "Neu", null, null); // unknown: created
  for (const [p, e] of [[hpAnna, opening], [hpAnna, cup], [hpBen, cup], [hpDora, cup], [hpNeu, opening]] as const) {
    await sql`INSERT INTO helferpunkte.einsaetze VALUES (${p}, ${e})`.execute(db);
  }
  return { anna, fairgate, t1 };
}

test("import: same team totals as Helferpunkte, persons by id, name or new; a second run is refused", async () => {
  await withDb(async (db) => {
    const { anna, fairgate, t1 } = await seed(db);
    const now = new Date("2026-12-07T10:00:00Z");
    const report = await db.transaction().execute((trx) => importHelferpunkte(trx, { season: 2026, now }));
    assert.equal(report.ok, true, JSON.stringify(report.parity));
    assert.deepEqual([report.events, report.days, report.registrations, report.teamAssignments], [2, 11, 5, 3]);
    assert.deepEqual([report.personsById, report.personsByName, report.personsCreated], [3, 1, 1]);
    assert.deepEqual(report.parity.map((p) => [p.name, p.new]), [["Herren 1", [5, 2, 2]], ["Herren 2", [0, 1, 0]]]);
    const regs = await db.selectFrom("registration").select(["person_id", "status", "shift_id", "whole_day"]).where("person_id", "in", [anna, fairgate]).orderBy("id").execute();
    assert.deepEqual(regs.map((r) => [r.person_id, r.status, r.shift_id, r.whole_day]), [[anna, "completed", null, true], [anna, "completed", null, true], [fairgate, "completed", null, true]]);
    const modes = await db.selectFrom("event").select(["mode", "visible"]).where("season", "=", 2026).execute();
    assert.deepEqual([...new Set(modes.map((m) => `${m.mode}/${m.visible}`))], ["collect/false"], "collect: Helfer eintragen works by day, no shifts needed");
    const current = await db.selectFrom("season").select("year").where("is_current", "=", true).execute();
    assert.deepEqual(current.map((s) => s.year), [2027], "the new season row is not current");
    const assigned = await db.selectFrom("team_assignment").select("team_id").where("person_id", "=", anna).where("season", "=", 2026).executeTakeFirstOrThrow();
    assert.equal(assigned.team_id, t1);
    await assert.rejects(db.transaction().execute((trx) => importHelferpunkte(trx, { season: 2026, now })), /schon Helfer-Anlässe/);
  });
});

test("import: a name that fits two persons stops the import before anything is written", async () => {
  await withDb(async (db) => {
    await seed(db);
    await db.insertInto("person").values({ name: "Dora Gast" }).execute();
    const report = await db.transaction().execute((trx) => importHelferpunkte(trx, { season: 2026, now: new Date() }));
    assert.equal(report.ok, false);
    assert.equal(report.ambiguous.length, 1);
    assert.equal(report.registrations, 0);
  });
});

test("import: one person entered twice in Helferpunkte is no crash; the double count shows as a parity mismatch", async () => {
  await withDb(async (db) => {
    const { anna } = await seed(db);
    const h1 = (await sql<{ team_id: number; id: number }>`SELECT team_id, id FROM helferpunkte.personen WHERE spieler_id = ${anna}`.execute(db)).rows[0]!;
    const twin = (await sql<{ id: number }>`INSERT INTO helferpunkte.personen (vorname, nachname, team_id) VALUES ('Anna', 'Muster', ${h1.team_id}) RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO helferpunkte.einsaetze SELECT ${twin}, event_id FROM helferpunkte.einsaetze WHERE person_id = ${h1.id}`.execute(db);
    const report = await db.transaction().execute((trx) => importHelferpunkte(trx, { season: 2026, now: new Date("2026-12-07T10:00:00Z") }));
    assert.equal(report.ok, false, "the old page counted her twice, the new data once");
    assert.ok(report.parity.some((p) => p.old.join() !== p.new.join()));
  });
});
