/**
 * MyTennis-Anreicherung von Spielern und Klassierungsaktualisierung.
 *
 * - Neuer Spieler / Namensänderung → Suche und Übernahme von Klassierung + URL.
 * - Klassierungsupdate → nur echte Änderungen werden geschrieben und in
 *   `ranking_changes` protokolliert (Treffer-Zuordnung über die gespeicherte URL).
 */
import { sql } from "kysely";
import { sqliteNow, type TcwDb } from "../../db/kysely.js";
import { chooseBestHit, searchPlayers } from "../../integrations/mytennis/search.js";
import { upsertPlayer } from "../player-registry.js";
import { ConflictError } from "./errors.js";

export interface EnrichResult {
  klassierung: string;
  myTennisID: string;
}

function splitName(name: string): { firstName: string; lastName: string } | null {
  const parts = name.trim().split(/\s+/).filter((part) => part !== "");
  if (parts.length < 2) {
    return null;
  }
  return { firstName: parts[0]!, lastName: parts.at(-1)! };
}

/** Sucht den besten MyTennis-Treffer für die Person und schreibt Klassierung + URL zurück. */
export async function enrichPlayer(
  database: TcwDb,
  personId: number,
  timeoutMs: number,
): Promise<EnrichResult | null> {
  const player = await database.selectFrom("person").select("name").where("id", "=", personId).executeTakeFirst();
  if (!player) {
    return null;
  }
  const name = splitName(player.name);
  if (!name) {
    return null;
  }
  const hits = await searchPlayers(player.name, timeoutMs);
  const best = chooseBestHit(hits, name.firstName, name.lastName);
  if (!best || best.url === "") {
    return null;
  }
  const klassierung = best.classification.trim().toUpperCase();
  const registryId = await syncPlayerToRegistry(database, { name: player.name, klassierung, myTennisID: best.url });
  try {
    await linkPersonRegistryId(database, personId, registryId);
  } catch (error) {
    // The name search found a profile that already belongs to another person: leave the link alone.
    if (error instanceof ConflictError) return null;
    throw error;
  }
  return { klassierung, myTennisID: best.url };
}

/** Spiegelt einen Kaderspieler ins Register (Mitglied) und liefert dessen Register-id. */
export function syncPlayerToRegistry(
  db: TcwDb,
  player: { name: string; klassierung: string | null; myTennisID: string | null },
): Promise<number> {
  return upsertPlayer(db, {
    name: player.name,
    url: player.myTennisID,
    klassierung: player.klassierung,
    member: true,
    memberSource: "roster",
  });
}

/** Verknüpft person.registry_id mit dem Register (nur bei gültiger id > 0); ein Registereintrag gehört höchstens einer Person. */
export async function linkPersonRegistryId(db: TcwDb, personId: number, registryId: number): Promise<void> {
  if (registryId <= 0) return;
  const holder = await db.selectFrom("person").select("id").where("registry_id", "=", registryId).executeTakeFirst();
  if (holder && holder.id !== personId) throw new ConflictError("Dieses MyTennis-Profil gehört schon zu einer anderen Person.");
  try {
    await db.updateTable("person").set({ registry_id: registryId }).where("id", "=", personId).execute();
  } catch (error) {
    // A concurrent write linked the entry to another person first (unique registry_id).
    if ((error as { code?: string }).code === "23505") throw new ConflictError("Dieses MyTennis-Profil gehört schon zu einer anderen Person.");
    throw error;
  }
}

function normalizeUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export interface RankingUpdateChange {
  playerName: string;
  oldKlassierung: string;
  newKlassierung: string;
}

export interface RankingUpdateSummary {
  updated: number;
  unchanged: number;
  skipped: number;
  changes: RankingUpdateChange[];
}

interface RegistryRankRow {
  id: number;
  display_name: string;
  profile_url: string;
  klassierung: string | null;
}

/**
 * Schreibt eine geänderte Klassierung ins Register (`player_registry`) und
 * protokolliert sie in `ranking_changes`. Bei unveränderter Klassierung wird
 * nichts geschrieben (Rückgabe `false`). Stellt der neue Wert nur den zuletzt
 * protokollierten wieder her (das Register war veraltet), wird das Register
 * korrigiert, aber kein zweites Mal protokolliert. Netzfrei testbar.
 */
export async function applyRegistryKlassierung(db: TcwDb, row: RegistryRankRow, newRank: string): Promise<boolean> {
  const old = (row.klassierung ?? "").toUpperCase();
  if (old === newRank.toUpperCase()) return false;
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable("player_registry")
      .set({ klassierung: newRank, updated_at: sqliteNow() })
      .where("id", "=", row.id)
      .execute();
    const last = await trx
      .selectFrom("ranking_changes")
      .select("new_klassierung")
      .where("player_id", "=", row.id)
      .orderBy("changed_at", "desc")
      .orderBy("id", "desc")
      .limit(1)
      .executeTakeFirst();
    if (last?.new_klassierung.toUpperCase() === newRank.toUpperCase()) return;
    await trx
      .insertInto("ranking_changes")
      .values({
        player_id: row.id,
        player_name: row.display_name,
        myTennisID: row.profile_url,
        old_klassierung: old,
        new_klassierung: newRank,
      })
      .execute();
  });
  return true;
}

/** Kandidaten fürs Klassierungs-Update: alle Register-Einträge mit Profil-URL. */
export function selectKlassierungCandidates(db: TcwDb): Promise<RegistryRankRow[]> {
  return db
    .selectFrom("player_registry")
    .select(["id", "display_name", "profile_url", "klassierung"])
    .where(sql`trim(coalesce(profile_url, ''))`, "<>", "")
    .orderBy("id")
    .$narrowType<{ profile_url: string }>()
    .execute();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Verarbeitet einen Kandidaten: sucht bei MyTennis und trägt eine geänderte Klassierung in `summary` ein. */
async function processKlassierungCandidate(
  database: TcwDb,
  player: RegistryRankRow,
  timeoutMs: number,
  summary: RankingUpdateSummary,
): Promise<void> {
  const name = splitName(player.display_name);
  if (!name) {
    summary.skipped += 1;
    return;
  }
  const hits = await searchPlayers(player.display_name, timeoutMs);
  const targetUrl = normalizeUrl(player.profile_url);
  const hit = hits.find((candidate) => normalizeUrl(candidate.url) === targetUrl);
  if (!hit) {
    summary.skipped += 1;
    return;
  }
  const newRank = hit.classification.trim().toUpperCase();
  if (newRank === "") {
    summary.skipped += 1;
    return;
  }
  const currentRank = (player.klassierung ?? "").trim().toUpperCase();
  if (newRank === currentRank) {
    summary.unchanged += 1;
    return;
  }
  const changed = await applyRegistryKlassierung(database, player, newRank);
  if (!changed) {
    summary.unchanged += 1;
    return;
  }
  summary.updated += 1;
  summary.changes.push({ playerName: player.display_name, oldKlassierung: currentRank, newKlassierung: newRank });
}

/**
 * Aktualisiert Klassierungen aller Register-Einträge (`player_registry`) mit
 * gespeicherter MyTennis-URL — Mitglieder und Nicht-Mitglieder (Turnier-/IC-Gegner,
 * Gäste) gleichermassen. `players` wird hierbei nicht mehr gelesen oder
 * geschrieben — die Klassierung lebt ausschliesslich im Register. Die
 * MyTennis-Suchen werden über `opts.delayMs` gedrosselt, und `opts.onProgress`
 * wird nach jedem verarbeiteten Kandidaten aufgerufen (für Fortschrittsanzeigen
 * eines Hintergrundjobs).
 */
export async function updateKlassierungenFromMyTennis(
  database: TcwDb,
  timeoutMs: number,
  opts?: { delayMs?: number; onProgress?: (processed: number, total: number) => void },
): Promise<RankingUpdateSummary> {
  const players = await selectKlassierungCandidates(database);
  const total = players.length;
  const summary: RankingUpdateSummary = { updated: 0, unchanged: 0, skipped: 0, changes: [] };

  for (let index = 0; index < players.length; index += 1) {
    await processKlassierungCandidate(database, players[index]!, timeoutMs, summary);
    opts?.onProgress?.(index + 1, total);
    const isLast = index === players.length - 1;
    if (!isLast) {
      await sleep(opts?.delayMs ?? 4000);
    }
  }
  return summary;
}
