/**
 * Einmaliges, wiederholbares Backfill des Spieler-Registers aus den verstreuten
 * Bestandstabellen. Reihenfolge = Priorität: Team-Kader (Mitglied), dann
 * Turnier-Anmeldungen (Lizenz/URL), dann Begegnungen/Gegner-Cache (URL).
 */
import { sql } from "kysely";
import { upsertPlayer } from "./player-registry.js";
import { playerNameKey } from "@tcw/shared";
import { isPostgres, sqliteNow, type TcwDb } from "../db/kysely.js";

const SLOTS = ["s1p1", "s1p2", "s2p1", "s2p2"] as const;

/**
 * Sucht zu einem name_key einen echten Namen (unterscheidet sich von seinem eigenen
 * Namensschlüssel) unter den vier Begegnungs-Slots in player_matches. Liefert null,
 * falls kein echter Name gefunden wird.
 */
async function findRealNameForKey(db: TcwDb, nameKey: string): Promise<string | null> {
  for (const slot of SLOTS) {
    const row = await db
      .selectFrom("player_matches")
      .select(`${slot}_name as name`)
      .where(`${slot}_key`, "=", nameKey)
      .where(`${slot}_name`, "<>", "")
      // Only reached on SQLite (legacy cache), so the old index order (rowid per key) stays exact.
      .orderBy(sql`rowid`)
      .limit(50)
      .execute();
    for (const r of row) {
      if (r.name.trim() !== playerNameKey(r.name)) return r.name;
    }
  }
  return null;
}

export async function backfillPlayerRegistry(db: TcwDb): Promise<{ total: number }> {
  await db.transaction().execute(async (trx) => {
    // Reihenfolge = Priorität: Team-Kader (Mitglied), Turnier-Anmeldungen (Lizenz/URL),
    // Begegnungen (Gegner-URL), zuletzt der alte Gegner-URL-Cache.
    await backfillRosterMembers(trx);
    await backfillTournamentRegistrations(trx);
    await backfillPlayerMatchOpponents(trx);
    await backfillOpponentUrlCache(trx);
  });
  const { n } = await db.selectFrom("player_registry").select((eb) => eb.fn.countAll<number>().as("n")).executeTakeFirstOrThrow();
  return { total: n };
}

/**
 * Team-Kader -> Mitglied (und harter FK players.registry_id, sofern gültige id).
 * WICHTIG: Ist players.registry_id bereits gesetzt (harter FK), NICHT erneut per
 * Namensschlüssel upserten — sonst entsteht bei bereits URL-verknüpften Registerzeilen
 * eine name-only-Dublette. Stattdessen die bestehende Zeile idempotent als Mitglied markieren.
 */
async function backfillRosterMembers(db: TcwDb): Promise<void> {
  for (const r of await db.selectFrom("players").select(["id", "name", "registry_id"]).orderBy("id").execute()) {
    if (r.registry_id && r.registry_id > 0) {
      // Schon verknüpft → nur Mitgliedschaft sicherstellen (KEIN Duplikat).
      // member_source='admin' nie überschreiben; is_tcw_member nie degradieren.
      await db
        .updateTable("player_registry")
        .set((eb) => ({ is_tcw_member: 1, member_source: eb.fn.coalesce("member_source", eb.val("roster")), updated_at: sqliteNow() }))
        .where("id", "=", r.registry_id)
        .where((eb) => eb.or([eb("member_source", "is", null), eb("member_source", "<>", "admin")]))
        .execute();
    } else {
      // Noch nicht verknüpft (frische DB): name-only Mitglied anlegen + verknüpfen.
      const regId = await upsertPlayer(db, { name: r.name, member: true, memberSource: "roster" });
      if (regId > 0) await db.updateTable("players").set({ registry_id: regId }).where("id", "=", r.id).execute();
    }
  }
}

/**
 * Turnier-Anmeldungen (beide Doppel-Spieler). Ohne klassierung-Param behält
 * upsertPlayer den bestehenden Register-Wert.
 */
async function backfillTournamentRegistrations(db: TcwDb): Promise<void> {
  const rows = await db
    .selectFrom("tournament_players")
    .select(["player_name", "player_name_2", "player_url", "player_url_2", "license_number", "license_number_2"])
    .orderBy("tournament_id").orderBy("event_id").orderBy("player_key")
    .execute();
  for (const r of rows) {
    if (r.player_name) await upsertPlayer(db, { name: r.player_name, url: r.player_url, license: r.license_number });
    if (r.player_name_2) await upsertPlayer(db, { name: r.player_name_2, url: r.player_url_2, license: r.license_number_2 });
  }
}

/** Begegnungen: alle vier Slots (Spieler + Gegner) ins Register heben. */
async function backfillPlayerMatchOpponents(db: TcwDb): Promise<void> {
  const rows = await db
    .selectFrom("player_matches")
    .select(["s1p1_name", "s1p1_url", "s1p2_name", "s1p2_url", "s2p1_name", "s2p1_url", "s2p2_name", "s2p2_url"])
    .orderBy("match_uid")
    .execute();
  for (const r of rows) {
    for (const [n, u] of [[r.s1p1_name, r.s1p1_url], [r.s1p2_name, r.s1p2_url], [r.s2p1_name, r.s2p1_url], [r.s2p2_name, r.s2p2_url]] as Array<[string | null, string | null]>) {
      if (n) await upsertPlayer(db, { name: n, url: u });
    }
  }
}

/**
 * Alte Gegner-URL-Cache-Werte (name_key -> url) ins Register heben. Der name_key ist
 * nur ein normalisierter Schlüssel: erst über die Begegnungen einen echten Namen suchen,
 * sonst den Key als letzten Ausweg verwenden. Die Cache-Tabelle wird hier NICHT gedroppt.
 */
async function backfillOpponentUrlCache(db: TcwDb): Promise<void> {
  // The legacy cache only survives in old SQLite files; PostgreSQL never had it.
  if (isPostgres(db)) return;
  const exists = await sql`SELECT 1 FROM sqlite_master WHERE type='table' AND name='opponent_url_cache'`.execute(db);
  if (exists.rows.length === 0) return;
  const { rows } = await sql<{ name_key: string; url: string }>`SELECT name_key, url FROM opponent_url_cache WHERE url IS NOT NULL ORDER BY rowid`.execute(db);
  for (const r of rows) {
    const realName = await findRealNameForKey(db, r.name_key);
    await upsertPlayer(db, { name: realName ?? r.name_key, url: r.url });
  }
}
