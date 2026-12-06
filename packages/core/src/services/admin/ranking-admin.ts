/**
 * Admin-Verwaltung der Klassierungsänderungen (bearbeiten, löschen).
 * Neue Einträge entstehen nur durch das Klassierungsupdate, nicht manuell.
 */
import type { AdminRankingChange } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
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

export async function listRankingChanges(database: TcwDb): Promise<AdminRankingChange[]> {
  const rows: RankingChangeRow[] = await database
    .selectFrom("ranking_changes")
    .select(["id", "player_id", "player_name", "myTennisID", "old_klassierung", "new_klassierung", "changed_at"])
    .orderBy("id", "desc")
    .execute();
  // ORDER BY datetime(changed_at) DESC, id DESC, evaluated in JS (lenient parse of the stored texts).
  const sorted = rows
    .map((row) => ({ row, id: row.id, at: sqliteDatetime(row.changed_at) }))
    .sort(compareNewestFirst)
    .map(({ row }) => row);
  return sorted.map((row) => ({
    id: row.id,
    playerId: row.player_id,
    playerName: row.player_name,
    myTennisID: row.myTennisID,
    oldKlassierung: row.old_klassierung,
    newKlassierung: row.new_klassierung,
    changedAt: row.changed_at,
  }));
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
