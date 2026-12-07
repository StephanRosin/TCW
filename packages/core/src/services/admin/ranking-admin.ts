/**
 * Admin-Verwaltung der Klassierungsänderungen (bearbeiten, löschen).
 * Neue Einträge entstehen nur durch das Klassierungsupdate, nicht manuell.
 */
import { cleanPlayerName, type AdminRankingChange, type AdminRankingPlayer } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { currentSeason } from "../roster.js";
import { compareNewestFirst, sqliteDatetime } from "../ranking-service.js";
import { ValidationError } from "./errors.js";

interface RankingChangeRow {
  id: number;
  player_id: number;
  player_name: string;
  myTennisID: string;
  old_klassierung: string;
  new_klassierung: string;
  changed_at: string;
}

export interface RankingChangeInput {
  player_name: string;
  myTennisID: string;
  old_klassierung: string;
  new_klassierung: string;
  changed_at: string;
}

/**
 * All TCW players (registry members, as on the public page), sorted by name, each with the newest of
 * its changes (editable) or none. Opponents' changes stay stored but are not listed; older changes of a
 * player neither (the public page shows only the newest).
 */
export async function listRankingPlayers(database: TcwDb): Promise<AdminRankingPlayer[]> {
  const season = await currentSeason(database);
  const players = await database.selectFrom("player_registry as r")
    .select((eb) => [
      "r.id", "r.display_name", "r.profile_url", "r.klassierung",
      eb.selectFrom("team_assignment as a").innerJoin("person as p", "p.id", "a.person_id").select("p.name")
        .whereRef("p.registry_id", "=", "r.id").where("a.season", "=", season).orderBy("p.id").limit(1).as("roster_name"),
    ])
    .where("r.is_tcw_member", "=", 1)
    .execute();
  const urls = players.flatMap((p) => (p.profile_url ? [p.profile_url] : []));
  const changes: RankingChangeRow[] = urls.length === 0 ? [] : await database.selectFrom("ranking_changes")
    .select(["id", "player_id", "player_name", "myTennisID", "old_klassierung", "new_klassierung", "changed_at"])
    .where("myTennisID", "in", urls)
    .execute();
  // Newest per profile: ORDER BY datetime(changed_at) DESC, id DESC, evaluated in JS (lenient parse of the stored texts).
  const newest = new Map<string, { row: RankingChangeRow; id: number; at: string | null }>();
  for (const row of changes) {
    const entry = { row, id: row.id, at: sqliteDatetime(row.changed_at) };
    const current = newest.get(row.myTennisID);
    if (!current || compareNewestFirst(entry, current) < 0) newest.set(row.myTennisID, entry);
  }
  return players
    .map((p): AdminRankingPlayer => {
      const row = p.profile_url ? newest.get(p.profile_url)?.row : undefined;
      return {
        registryId: p.id,
        playerName: p.roster_name ?? cleanPlayerName(p.display_name),
        profileUrl: p.profile_url,
        klassierung: p.klassierung,
        change: row ? toAdminChange(row) : null,
      };
    })
    .sort((a, b) => a.playerName.localeCompare(b.playerName, "de") || a.registryId - b.registryId);
}

function toAdminChange(row: RankingChangeRow): AdminRankingChange {
  return {
    id: row.id,
    playerId: row.player_id,
    playerName: row.player_name,
    myTennisID: row.myTennisID,
    oldKlassierung: row.old_klassierung,
    newKlassierung: row.new_klassierung,
    changedAt: row.changed_at,
  };
}

export async function updateRankingChange(
  database: TcwDb,
  id: number,
  input: Partial<RankingChangeInput>,
): Promise<void> {
  if (String(input.player_name ?? "").trim() === "") {
    throw new ValidationError("Feld 'player_name' ist erforderlich.");
  }
  if (String(input.changed_at ?? "").trim() === "") {
    throw new ValidationError("Feld 'changed_at' ist erforderlich.");
  }
  await database
    .updateTable("ranking_changes")
    .set({
      player_name: String(input.player_name).trim(),
      myTennisID: String(input.myTennisID ?? "").trim(),
      old_klassierung: String(input.old_klassierung ?? "").trim().toUpperCase(),
      new_klassierung: String(input.new_klassierung ?? "").trim().toUpperCase(),
      changed_at: String(input.changed_at).trim(),
    })
    .where("id", "=", id)
    .execute();
}

export async function deleteRankingChange(database: TcwDb, id: number): Promise<void> {
  await database.deleteFrom("ranking_changes").where("id", "=", id).execute();
}
