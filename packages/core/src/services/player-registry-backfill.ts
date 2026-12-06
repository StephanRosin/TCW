/**
 * Einmaliges, wiederholbares Backfill des Spieler-Registers aus den verstreuten
 * Bestandstabellen. Reihenfolge = Priorität: Team-Kader (Mitglied), dann
 * Turnier-Anmeldungen (Lizenz/URL), dann Begegnungen (URL).
 */
import { upsertPlayer } from "./player-registry.js";
import { sqliteNow, type TcwDb } from "../db/kysely.js";
import { currentSeason, rosterOf } from "./roster.js";

export async function backfillPlayerRegistry(db: TcwDb): Promise<{ total: number }> {
  await db.transaction().execute(async (trx) => {
    // Reihenfolge = Priorität: Team-Kader (Mitglied), Turnier-Anmeldungen (Lizenz/URL),
    // Begegnungen (Gegner-URL).
    await backfillRosterMembers(trx);
    await backfillTournamentRegistrations(trx);
    await backfillPlayerMatchOpponents(trx);
  });
  const { n } = await db.selectFrom("player_registry").select((eb) => eb.fn.countAll<number>().as("n")).executeTakeFirstOrThrow();
  return { total: n };
}

/**
 * Kaderpersonen der aktuellen Saison -> Mitglied (und harter FK person.registry_id, sofern gültige id).
 * WICHTIG: Ist person.registry_id bereits gesetzt (harter FK), NICHT erneut per
 * Namensschlüssel upserten — sonst entsteht bei bereits URL-verknüpften Registerzeilen
 * eine name-only-Dublette. Stattdessen die bestehende Zeile idempotent als Mitglied markieren.
 */
async function backfillRosterMembers(db: TcwDb): Promise<void> {
  // Only people on a team this season: someone removed from every team is not made a member again.
  const roster = await rosterOf(db, await currentSeason(db))
    .select(["p.id", "p.name", "p.registry_id"]).distinct().orderBy("p.id").execute();
  for (const r of roster) {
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
      if (regId > 0) await db.updateTable("person").set({ registry_id: regId }).where("id", "=", r.id).execute();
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
