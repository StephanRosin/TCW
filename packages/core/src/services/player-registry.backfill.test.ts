import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "kysely";
import type { TcwDb } from "../db/kysely.js";
import { sqliteNow } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { backfillPlayerRegistry } from "./player-registry-backfill.js";
import { resolveUrlByNameKey, listMembers, upsertPlayer } from "./player-registry.js";
import { playerNameKey } from "@tcw/shared";

async function insertTeam(db: TcwDb): Promise<number> {
  const { id } = await db.insertInto("teams").values({ gender: "m", category: "Aktive", liga: "1. Liga" }).returning("id").executeTakeFirstOrThrow();
  return id;
}

async function seed(db: TcwDb): Promise<void> {
  const teamId = await insertTeam(db);
  await db.insertInto("players").values({ name: "Markus Rauch", team_id: teamId }).execute();
  await db.insertInto("tournaments").values({ name: "T", swisstennis_tournament_id: 158138, registration_url: "", active: 1, sort_order: 1 }).execute();
  await db
    .insertInto("tournament_events")
    .values({ tournament_id: 158138, event_id: 1, tournament_name: "T", event_name: "MS", discipline: "MS", sort_order: 1, updated_at: sqliteNow() })
    .execute();
  await db
    .insertInto("tournament_players")
    .values({
      tournament_id: 158138,
      event_id: 1,
      player_key: "k1",
      player_name: "Till Novak",
      player_url: "https://www.mytennis.ch/de/spieler/19799660",
      license_number: "12345",
    })
    .execute();
}

async function registryCount(db: TcwDb): Promise<number> {
  const { n } = await db.selectFrom("player_registry").select((eb) => eb.fn.countAll<number>().as("n")).executeTakeFirstOrThrow();
  return n;
}

test("Backfill: Kader wird Mitglied, Turnierspieler non-member, URLs aufloesbar", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db);
    const result = await backfillPlayerRegistry(db);
    assert.ok(result.total >= 2);
    // Kader-URL kommt nicht mehr aus players.myTennisID (Backfill liest dort nur noch
    // id/name) — sie landet über enrich/CM-Sync separat im Register.
    assert.equal(await resolveUrlByNameKey(db, playerNameKey("Till Novak")), "https://www.mytennis.ch/de/spieler/19799660");
    const members = (await listMembers(db)).map((m) => m.displayName);
    assert.deepEqual(members, ["Markus Rauch"]);
    // Kader-URL kommt beim Backfill nicht mehr aus players.myTennisID — geprüft wird
    // nur noch, dass der Kaderspieler Mitglied ist und registry_id gesetzt wurde.
    const linked = await db
      .selectFrom("players as p")
      .innerJoin("player_registry as r", "r.id", "p.registry_id")
      .select(["p.registry_id", "r.is_tcw_member"])
      .where("p.name", "=", "Markus Rauch")
      .executeTakeFirst();
    assert.ok(linked && linked.registry_id! > 0, "players.registry_id gesetzt");
    assert.equal(linked.is_tcw_member, 1, "Kaderspieler ist Mitglied");
  } finally {
    await close();
  }
});

test("Backfill: bereits URL-verknuepfter Kaderspieler erzeugt KEINE Dublette", async () => {
  const { db, close } = await openTestDb();
  try {
    const teamId = await insertTeam(db);

    // Registerzeile existiert bereits mit URL/mytennis-ID (z. B. aus Turnier-Import/Enrich),
    // aber noch NICHT als Mitglied.
    const regId = await upsertPlayer(db, { name: "Markus Rauch", url: "https://www.mytennis.ch/de/spieler/177712" });
    assert.ok(regId > 0);

    // players-Zeile für dieselbe Person ist bereits per hartem FK verknüpft.
    await db.insertInto("players").values({ name: "Markus Rauch", team_id: teamId, registry_id: regId }).execute();

    const nameKey = playerNameKey("Markus Rauch");

    await backfillPlayerRegistry(db);

    const rowsAfter1 = await db
      .selectFrom("player_registry")
      .select(["id", "is_tcw_member", "mytennis_id", "profile_url"])
      .where("name_key", "=", nameKey)
      .orderBy("id")
      .execute();
    assert.equal(rowsAfter1.length, 1, "keine Dublette für name_key 'markus rauch'");
    assert.equal(rowsAfter1[0]!.id, regId, "gleiche Registerzeile wiederverwendet");
    assert.equal(rowsAfter1[0]!.is_tcw_member, 1, "Registerzeile ist jetzt Mitglied");
    assert.ok(rowsAfter1[0]!.mytennis_id, "mytennis_id nicht geloescht");
    assert.ok(rowsAfter1[0]!.profile_url, "profile_url nicht geloescht");

    // Zweiter Lauf: weiterhin keine Dublette (idempotent).
    await backfillPlayerRegistry(db);
    const rowsAfter2 = await db.selectFrom("player_registry").select("id").where("name_key", "=", nameKey).execute();
    assert.equal(rowsAfter2.length, 1, "weiterhin nur eine Zeile nach zweitem Lauf");
  } finally {
    await close();
  }
});

test("Backfill: idempotent (zweiter Lauf aendert Anzahl nicht)", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db);
    await backfillPlayerRegistry(db);
    const after1 = await registryCount(db);
    await backfillPlayerRegistry(db);
    const after2 = await registryCount(db);
    assert.equal(after1, after2);
  } finally {
    await close();
  }
});

test("Backfill: alter Gegner-URL-Cache (nur in alten SQLite-Dateien) wird mit echtem Namen übernommen", { skip: !!process.env.TCW_TEST_PG_URL }, async () => {
  const { db, close } = await openTestDb();
  try {
    const key = playerNameKey("Gegner Gustav");
    await sql`CREATE TABLE opponent_url_cache (name_key TEXT PRIMARY KEY, url TEXT, resolved_at TEXT NOT NULL)`.execute(db);
    await sql`INSERT INTO opponent_url_cache VALUES (${key}, 'https://www.mytennis.ch/de/spieler/31337', '2026-01-01')`.execute(db);
    await db
      .insertInto("player_matches")
      .values({ match_uid: "u1", year: 2026, competition_code: "ic", competition_label: "IC", discipline: "single", s2p1_name: "Gegner Gustav", s2p1_key: key, updated_at: sqliteNow() })
      .execute();

    await backfillPlayerRegistry(db);

    assert.equal(await resolveUrlByNameKey(db, key), "https://www.mytennis.ch/de/spieler/31337");
    const row = await db.selectFrom("player_registry").select("display_name").where("name_key", "=", key).executeTakeFirstOrThrow();
    assert.equal(row.display_name, "Gegner Gustav");
  } finally {
    await close();
  }
});
