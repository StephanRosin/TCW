import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import type { TcwDb } from "../db/kysely.js";
import { addRosterPlayer, openTestDb } from "../db/test-db.js";
import { listRankingPlayers } from "./admin/ranking-admin.js";
import { getRankingChanges, sqliteDatetime } from "./ranking-service.js";

const URL_MEMBER = "https://www.mytennis.ch/de/spieler/111";
const URL_GUEST = "https://www.mytennis.ch/de/spieler/222";

async function addRegistry(db: TcwDb, name: string, url: string, member: boolean): Promise<number> {
  const { id } = await db
    .insertInto("player_registry")
    .values({
      name_key: name.toLowerCase(),
      display_name: name,
      profile_url: url,
      is_tcw_member: member ? 1 : 0,
      member_source: member ? "roster" : null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

interface ChangeFixture {
  player_id: number;
  player_name: string;
  myTennisID: string;
  old_klassierung: string;
  new_klassierung: string;
  changed_at: string;
}

async function addChanges(db: TcwDb, rows: ChangeFixture[]): Promise<void> {
  await db.insertInto("ranking_changes").values(rows).execute();
}

async function seed(db: TcwDb): Promise<void> {
  const member = await addRegistry(db, "Anna Mitglied", URL_MEMBER, true);
  const guest = await addRegistry(db, "Extern Gast", URL_GUEST, false); // Nicht-Mitglied
  await addChanges(db, [
    // A: TCW-Mitglied, echte Änderung → soll erscheinen
    { player_id: member, player_name: "Anna Mitglied", myTennisID: URL_MEMBER, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-07-04T10:00:00.000Z" },
    // B: TCW-Mitglied, aber Ersterfassung (leere alte Klassierung) → gefiltert
    { player_id: member, player_name: "Anna Mitglied", myTennisID: URL_MEMBER, old_klassierung: "", new_klassierung: "R4", changed_at: "2026-07-04T10:01:00.000Z" },
    // C: Nicht-Mitglied, echte Änderung → gefiltert
    { player_id: guest, player_name: "Extern Gast", myTennisID: URL_GUEST, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-07-04T10:02:00.000Z" },
  ]);
}

test("getRankingChanges: nur TCW-Mitglieder mit echter Änderung (alte Klassierung nicht leer)", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db);
    const { items } = await getRankingChanges(db);
    assert.equal(items.length, 1, "nur die eine echte Mitglieder-Änderung");
    assert.equal(items[0]!.playerName, "Anna Mitglied");
    assert.equal(items[0]!.oldKlassierung, "R5");
    assert.equal(items[0]!.newKlassierung, "R4");
  } finally {
    await close();
  }
});

test("getRankingChanges: Nicht-Mitglieder und Ersterfassungen werden ausgeblendet", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db);
    const { items } = await getRankingChanges(db);
    assert.ok(!items.some((i) => i.playerName === "Extern Gast"), "kein Nicht-Mitglied");
    assert.ok(!items.some((i) => i.oldKlassierung === ""), "keine Ersterfassung (leere alte Klassierung)");
  } finally {
    await close();
  }
});

test("getRankingChanges: zeigt nur den letzten Lauf, ältere Runden fallen weg", async () => {
  const { db, close } = await openTestDb();
  try {
    const member = await addRegistry(db, "Anna Mitglied", URL_MEMBER, true);
    const change = { player_id: member, player_name: "Anna Mitglied", myTennisID: URL_MEMBER };
    await addChanges(db, [
      { ...change, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-04-01 10:00:00" },
      { ...change, old_klassierung: "R4", new_klassierung: "R3", changed_at: "2026-10-07 06:30:00" },
    ]);
    const { items } = await getRankingChanges(db);
    assert.equal(items.length, 1);
    assert.equal(items[0]!.oldKlassierung, "R4");
    assert.equal(items[0]!.newKlassierung, "R3");
  } finally {
    await close();
  }
});

test("getRankingChanges: Name kommt aus dem Kader, nicht aus dem Importnamen", async () => {
  const { db, close } = await openTestDb();
  try {
    const regId = await addRegistry(db, "Anna Mitglied", URL_MEMBER, true);
    const { id: teamId } = await db
      .insertInto("team")
      .values({ gender: "Damen", category: "Aktive", liga: "NLA" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await addRosterPlayer(db, { team_id: teamId, name: "Anna Mitglied", registry_id: regId });
    await addChanges(db, [
      { player_id: regId, player_name: "Mitglied Anna (R5)", myTennisID: URL_MEMBER, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-10-07 06:30:00" },
    ]);
    const { items } = await getRankingChanges(db);
    assert.equal(items[0]!.playerName, "Anna Mitglied");
  } finally {
    await close();
  }
});

test("getRankingChanges: ohne Kadereintrag wird der Klassierungszusatz entfernt", async () => {
  const { db, close } = await openTestDb();
  try {
    const regId = await addRegistry(db, "Anna Mitglied", URL_MEMBER, true);
    await addChanges(db, [
      { player_id: regId, player_name: "Mitglied Anna (R5)", myTennisID: URL_MEMBER, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-10-07 06:30:00" },
    ]);
    const { items } = await getRankingChanges(db);
    assert.equal(items[0]!.playerName, "Mitglied Anna");
  } finally {
    await close();
  }
});

test("sqliteDatetime: entspricht SQLite datetime() für die gespeicherten Formate", () => {
  // Real SQLite as reference: the stored date texts were written by its datetime().
  const sqlite = new Database(":memory:");
  try {
    const samples = [
      "2026-10-07 06:30:00", "2026-07-04T10:00:00.000Z", "2026-07-04", "2026-07-04 10:00",
      "2026-07-04T10:00:00+02:00", "2026-07-04 10:00:00 -05:30", "2026-07-04 10:00:59.9996", "2026-02-30 10:00:00",
      "2026-12-31 23:30:00-05:30", "0099-01-01 00:00:00", "", "kaputt", " 2026-07-04", "2026-7-04", "2026-07-04 10:00:60",
      "2026-07-04 \t", "2026-07-04T", "2026-07-0410:00", "2026-07-04  10:00  Z", "2026-07-04 10:00 \n", "2026-07-04 T 10:00",
      `2026-07-04${"\t".repeat(5000)}x`,
    ];
    for (const value of samples) {
      const expected = sqlite.prepare("SELECT datetime(?) AS d, datetime(?, '-30 days') AS m").get(value, value);
      assert.deepEqual({ d: sqliteDatetime(value), m: sqliteDatetime(value, -30) }, expected, value.slice(0, 40));
    }
    // Linear time even on hostile input (CodeQL js/polynomial-redos).
    const started = performance.now();
    sqliteDatetime(`2026-07-04${"\t".repeat(50_000)}x`);
    assert.ok(performance.now() - started < 50, "datetime parse must not backtrack");
  } finally {
    sqlite.close();
  }
});

test("getRankingChanges/listRankingPlayers: Zeitpunkt zählt, nicht der Text (Zeitzone, Format, ungültig)", async () => {
  const { db, close } = await openTestDb();
  try {
    const member = await addRegistry(db, "Anna Mitglied", URL_MEMBER, true);
    const change = { player_id: member, player_name: "Anna Mitglied", myTennisID: URL_MEMBER };
    await addChanges(db, [
      // Largest as text ('T' > ' ') but only 06:00 UTC as a time
      { ...change, old_klassierung: "R6", new_klassierung: "R5", changed_at: "2026-10-07T08:00:00+02:00" },
      { ...change, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-10-07 07:00:00" },
      // Unparseable gives NULL, never the newest
      { ...change, old_klassierung: "R4", new_klassierung: "R3", changed_at: "kaputt" },
    ]);
    const { items } = await getRankingChanges(db);
    assert.deepEqual(items.map((i) => i.newKlassierung), ["R4"]);

    // Admin: every TCW player once, with the newest change (same order rule) or none; opponents not at all.
    const quiet = await addRegistry(db, "Bea Ruhig", "https://www.mytennis.ch/de/spieler/333", true);
    const guest = await addRegistry(db, "Otto Gegner", URL_GUEST, false);
    await addChanges(db, [{ player_id: guest, player_name: "Otto Gegner", myTennisID: URL_GUEST, old_klassierung: "R7", new_klassierung: "R6", changed_at: "2026-10-07 09:00:00" }]);
    const admin = await listRankingPlayers(db);
    assert.deepEqual(admin.map((p) => [p.registryId, p.change?.changedAt ?? null]), [[member, "2026-10-07 07:00:00"], [quiet, null]]);
  } finally {
    await close();
  }
});
