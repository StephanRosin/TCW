/**
 * Datenbankzugriff für die nativ integrierten Turniere: Konfiguration lesen,
 * importierte Daten atomar ersetzen und für die öffentliche Anzeige aufbereiten.
 */
import {
  disciplineOf,
  registrationUrlForId,
  type Discipline,
  type PoolStanding,
  type RegistrationPlayer,
  type TournamentBracket,
  type TournamentEventView,
  type TournamentMatch,
  type TournamentMatchStatus,
  type TournamentsResponse,
  type TournamentView,
} from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../db/kysely.js";
import type { RegistrationRecord } from "../integrations/swisstennis/tournament-registrations.js";
import type { MatchRecord } from "../integrations/swisstennis/tournament-matches.js";
import type { TournamentEventMeta } from "../integrations/swisstennis/tournament-events.js";
import { upsertPlayer } from "./player-registry.js";

export interface TournamentConfig {
  id: number;
  name: string;
  swisstennisTournamentId: number;
  registrationUrl: string;
  active: boolean;
  sortOrder: number;
}

export interface ExistingPlayerUrl {
  licenseNumber: string | null;
  licenseNumber2: string | null;
  playerUrl: string | null;
  playerUrl2: string | null;
}

interface ConfigRow {
  id: number;
  name: string;
  swisstennis_tournament_id: number;
  registration_url: string | null;
  active: number;
  sort_order: number;
}

function toConfig(row: ConfigRow): TournamentConfig {
  return {
    id: row.id,
    name: row.name,
    swisstennisTournamentId: row.swisstennis_tournament_id,
    registrationUrl: row.registration_url ?? registrationUrlForId(row.swisstennis_tournament_id),
    active: row.active === 1,
    sortOrder: row.sort_order,
  };
}

export async function readTournamentConfigs(database: TcwDb, activeOnly: boolean): Promise<TournamentConfig[]> {
  const rows: ConfigRow[] = await database
    .selectFrom("tournaments")
    .select(["id", "name", "swisstennis_tournament_id", "registration_url", "active", "sort_order"])
    .$if(activeOnly, (qb) => qb.where("active", "=", 1))
    .orderBy("sort_order", "asc")
    .orderBy(sql`lower(name)`, "asc")
    .orderBy("id", "asc")
    .execute();
  return rows.map(toConfig);
}

export async function readExistingPlayerUrls(
  database: TcwDb,
  tournamentId: number,
): Promise<Map<string, ExistingPlayerUrl>> {
  // player_key repeats across events and the map keeps the last one: SQLite's primary-key order.
  const rows = await database
    .selectFrom("tournament_players")
    .select(["player_key", "license_number", "license_number_2", "player_url", "player_url_2"])
    .where("tournament_id", "=", tournamentId)
    .orderBy("event_id")
    .orderBy("player_key")
    .execute();
  const map = new Map<string, ExistingPlayerUrl>();
  for (const row of rows) {
    map.set(row.player_key, {
      licenseNumber: row.license_number,
      licenseNumber2: row.license_number_2,
      playerUrl: row.player_url,
      playerUrl2: row.player_url_2,
    });
  }
  return map;
}

export interface EventImport {
  meta: TournamentEventMeta;
  registrations: Array<RegistrationRecord & { playerUrl: string; playerUrl2: string }>;
  matches: MatchRecord[];
  pools: PoolStanding[];
  bracket: TournamentBracket | null;
}

/** Bestehende Match-Zeile (für den änderungsbewussten Abgleich). */
interface ExistingMatchRow {
  match_key: string;
  event_id: number;
  tournament_name: string | null;
  event_name: string | null;
  mode: string | null;
  pool_name: string | null;
  round_name: string | null;
  scheduled_date: string | null;
  scheduled_time: string | null;
  court: string | null;
  player1_name: string | null;
  player1_name_2: string | null;
  player2_name: string | null;
  player2_name_2: string | null;
  result: string | null;
  status: string | null;
  winner_side: number | null;
  sort_order: number | null;
  result_seen_at: string | null;
}

const MATCH_TEXT_FIELDS = [
  "tournament_name",
  "event_name",
  "mode",
  "pool_name",
  "round_name",
  "scheduled_date",
  "scheduled_time",
  "court",
  "player1_name",
  "player1_name_2",
  "player2_name",
  "player2_name_2",
  "result",
  "status",
] as const;

/** Ob sich ein inhaltliches Feld gegenüber dem gespeicherten Stand geändert hat. */
function matchChanged(previous: ExistingMatchRow, next: Record<string, unknown>): boolean {
  for (const field of MATCH_TEXT_FIELDS) {
    if (String(previous[field] ?? "") !== String((next[field] as string | null) ?? "")) return true;
  }
  return (
    Number(previous.winner_side ?? 0) !== Number(next.winner_side ?? 0) ||
    Number(previous.sort_order ?? 0) !== Number(next.sort_order ?? 0)
  );
}

/**
 * Zeitpunkt des ersten Ergebnisses (~ Spieltag). Einmal gesetzt, bleibt er
 * erhalten. Für Partien, die bereits mit Ergebnis in der DB lagen, bevor wir
 * dies verfolgt haben, bleibt er leer (kein erfundenes Datum).
 */
function computeResultSeen(
  previous: ExistingMatchRow | undefined,
  result: string,
  importedAt: string,
): string | null {
  const previousSeen = previous?.result_seen_at ?? null;
  if (previousSeen) return previousSeen;
  if (result.trim() === "") return null;
  if (!previous) return importedAt; // neue Partie, kommt bereits mit Ergebnis → gerade gespielt
  const hadResult = String(previous.result ?? "").trim() !== "";
  return hadResult ? null : importedAt; // vorbestehendes Ergebnis: unbekannt; sonst frischer Übergang
}

/* --- Geteilte Match-Statements (von replaceTournamentData UND dem gezielten
   Order-of-Play-Upsert genutzt, damit die SQL nur einmal existiert) --- */

/** Bestehende Matches eines Turniers nach match_key (bei gleichem Key gewinnt das letzte Event). */
async function readExistingMatches(database: TcwDb, tournamentId: number): Promise<Map<string, ExistingMatchRow>> {
  const rows: ExistingMatchRow[] = await database
    .selectFrom("tournament_matches")
    .select([
      "match_key", "event_id", "tournament_name", "event_name", "mode", "pool_name", "round_name",
      "scheduled_date", "scheduled_time", "court", "player1_name", "player1_name_2", "player2_name",
      "player2_name_2", "result", "status", "winner_side", "sort_order", "result_seen_at",
    ])
    .where("tournament_id", "=", tournamentId)
    .orderBy("event_id")
    .orderBy("match_key")
    .execute();
  return new Map(rows.map((row) => [row.match_key, row]));
}

type MatchParams = ReturnType<typeof buildMatchParams>;

async function insertMatch(database: TcwDb, params: MatchParams): Promise<void> {
  await database.insertInto("tournament_matches").values(params).execute();
}

const TOURNAMENT_LOCK = 72_390_003;

/**
 * Serialises writers of one tournament (refresh button, hourly job, cron script). Under READ
 * COMMITTED both would see a new row as missing and
 * the second insert fails on the primary key. Also taken by the CM dates (applyReservations) and the
 * order-of-play extras (upsertEventExtras), which read-modify-write bracket_json. Lock order:
 * tournament, then registry (upsertPlayer).
 */
export async function lockTournament(trx: TcwDb, tournamentId: number): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(${TOURNAMENT_LOCK}, ${tournamentId})`.execute(trx);
}

async function updateMatch(database: TcwDb, params: MatchParams): Promise<void> {
  const { tournament_id, event_id, match_key, ...fields } = params;
  await database
    .updateTable("tournament_matches")
    .set(fields)
    .where("tournament_id", "=", tournament_id)
    .where("event_id", "=", event_id)
    .where("match_key", "=", match_key)
    .execute();
}

/** Baut die (benannten) Parameter für Insert/Update einer Match-Zeile. */
function buildMatchParams(
  tournamentId: number,
  tournamentName: string,
  match: MatchRecord,
  previous: ExistingMatchRow | undefined,
  sortOrder: number,
  importedAt: string,
) {
  // Gespielte Partien behalten ihren zuletzt bekannten Termin, falls Swisstennis
  // ihn nach dem Spiel entfernt (z. B. bei W/O den Platz/die Zeit): sonst würden
  // sie mangels Termin aus dem Order of Play verschwinden, statt dort mit
  // Ergebnis an ihrem Slot sichtbar zu bleiben.
  const played = match.result.trim() !== "" || match.status === "played";
  const keepIfPlayed = (incoming: string, previousValue: string | null | undefined): string => {
    if (incoming !== "") return incoming;
    return played ? (previousValue ?? "") : incoming;
  };
  return {
    tournament_id: tournamentId,
    event_id: match.eventId,
    match_key: match.matchKey,
    tournament_name: tournamentName,
    event_name: match.eventName,
    mode: match.mode,
    pool_name: match.poolName,
    round_name: match.roundName,
    scheduled_date: keepIfPlayed(match.scheduledDate, previous?.scheduled_date),
    scheduled_time: keepIfPlayed(match.scheduledTime, previous?.scheduled_time),
    court: keepIfPlayed(match.court, previous?.court),
    player1_name: match.player1Name,
    player1_name_2: match.player1Name2,
    player2_name: match.player2Name,
    player2_name_2: match.player2Name2,
    result: match.result,
    status: match.status,
    winner_side: match.winnerSide,
    sort_order: sortOrder,
    updated_at: importedAt,
    result_seen_at: computeResultSeen(previous, match.result, importedAt),
  };
}

/** Ob eine Match-Zeile geschrieben werden muss (neu oder inhaltlich geändert). */
function matchNeedsWrite(
  previous: ExistingMatchRow | undefined,
  params: MatchParams,
): boolean {
  return (
    !previous ||
    matchChanged(previous, params) ||
    (previous.result_seen_at ?? null) !== params.result_seen_at
  );
}

/**
 * Gezielter Sofort-Update einzelner Match-Zeilen (Termin + Ergebnis) OHNE die
 * übrigen Importdaten anzufassen: nur die übergebenen Matches werden per
 * (tournament_id, event_id, match_key) upgesertet, es wird nichts gelöscht und
 * keine Player/Events/Extras berührt. Für den Order-of-Play-Sofort-Refresh.
 * Gibt die Anzahl tatsächlich geschriebener Zeilen zurück.
 */
export async function upsertScheduledMatches(
  database: TcwDb,
  tournamentId: number,
  tournamentName: string,
  matches: MatchRecord[],
  importedAt: string,
): Promise<number> {
  let written = 0;
  await database.transaction().execute(async (trx) => {
    await lockTournament(trx, tournamentId);
    const existing = await readExistingMatches(trx, tournamentId);
    for (const match of matches) {
      const previous = existing.get(match.matchKey);
      // Bestehende Reihenfolge beibehalten (kein Reordering bei gezieltem Update).
      const params = buildMatchParams(
        tournamentId,
        tournamentName,
        match,
        previous,
        previous?.sort_order ?? 0,
        importedAt,
      );
      if (!previous) {
        await insertMatch(trx, params);
        written += 1;
      } else if (matchNeedsWrite(previous, params)) {
        await updateMatch(trx, params);
        written += 1;
      }
    }
  });
  return written;
}

/**
 * Aktualisiert gezielt die Zusatzdaten (Tableau/Round-robin-Pools) eines Events,
 * ohne den übrigen Import anzufassen. Für den Order-of-Play-Refresh, der damit
 * auch das Tableau aktuell hält. Unter der Turniersperre: sonst überschreibt die CM-Termin-Übernahme
 * (liest bracket_json, schreibt es zurück) ein gerade geschriebenes Tableau mit dem alten.
 */
export async function upsertEventExtras(
  database: TcwDb,
  tournamentId: number,
  eventId: number,
  pools: PoolStanding[],
  bracket: TournamentBracket | null,
): Promise<void> {
  await database.transaction().execute(async (trx) => {
    await lockTournament(trx, tournamentId);
    await trx
      .insertInto("tournament_event_extras")
      .values({
        tournament_id: tournamentId,
        event_id: eventId,
        pools_json: JSON.stringify(pools),
        bracket_json: bracket ? JSON.stringify(bracket) : null,
      })
      .onConflict((oc) =>
        oc.columns(["tournament_id", "event_id"]).doUpdateSet((eb) => ({
          pools_json: eb.ref("excluded.pools_json"),
          bracket_json: eb.ref("excluded.bracket_json"),
        })),
      )
      .execute();
  });
}

/** Ersetzt alle importierten Daten eines Turniers atomar (alte bleiben bei Fehler erhalten). */
export async function replaceTournamentData(
  database: TcwDb,
  tournamentId: number,
  tournamentName: string,
  events: EventImport[],
  importedAt: string,
): Promise<void> {
  await database.transaction().execute(async (trx) => {
    await lockTournament(trx, tournamentId);
    await trx.deleteFrom("tournament_players").where("tournament_id", "=", tournamentId).execute();
    await trx.deleteFrom("tournament_event_extras").where("tournament_id", "=", tournamentId).execute();
    await trx.deleteFrom("tournament_events").where("tournament_id", "=", tournamentId).execute();

    // Matches werden änderungsbewusst abgeglichen (kein blindes Löschen), damit
    // updated_at und result_seen_at nur bei echten Änderungen wandern.
    const existingMatches = await readExistingMatches(trx, tournamentId);
    const incomingKeys = new Set<string>();

    const syncPlayer = async (event: EventImport, player: EventImport["registrations"][number]): Promise<void> => {
      await trx
        .insertInto("tournament_players")
        .values({
          tournament_id: tournamentId,
          event_id: event.meta.eventId,
          player_key: player.playerKey,
          player_name: player.playerName,
          player_name_2: player.playerName2,
          license_number: player.licenseNumber,
          license_number_2: player.licenseNumber2,
          player_url: player.playerUrl || null,
          player_url_2: player.playerUrl2 || null,
          confirmed: player.confirmed,
          registered_on: player.registeredOn,
          note: player.note,
          sort_order: player.sortOrder,
        })
        .onConflict((oc) => oc.columns(["tournament_id", "event_id", "player_key"]).doNothing())
        .execute();

      // Turnier-Import spiegelt beide Doppel-Spieler als Nicht-Mitglieder ins
      // zentrale Register (kein Datenverlust, kein member-Flag) und verknüpft
      // tournament_players weich (kein FK) mit der so entstandenen Register-Zeile.
      const regId = await upsertPlayer(trx, {
        name: player.playerName,
        url: player.playerUrl,
        license: player.licenseNumber,
        klassierung: player.ranking,
        klassierungIfEmpty: true,
      });
      let regId2 = 0;
      if (player.playerName2) {
        regId2 = await upsertPlayer(trx, {
          name: player.playerName2,
          url: player.playerUrl2,
          license: player.licenseNumber2,
          klassierung: player.ranking2,
          klassierungIfEmpty: true,
        });
      }
      if (regId > 0 || regId2 > 0) {
        await trx
          .updateTable("tournament_players")
          .set({ registry_id: regId > 0 ? regId : null, registry_id_2: regId2 > 0 ? regId2 : null })
          .where("tournament_id", "=", tournamentId)
          .where("event_id", "=", event.meta.eventId)
          .where("player_key", "=", player.playerKey)
          .execute();
      }
    };

    const syncMatch = async (match: EventImport["matches"][number], index: number): Promise<void> => {
      incomingKeys.add(match.matchKey);
      const previous = existingMatches.get(match.matchKey);
      const params = buildMatchParams(tournamentId, tournamentName, match, previous, index, importedAt);
      if (!previous) {
        await insertMatch(trx, params);
      } else if (matchNeedsWrite(previous, params)) {
        await updateMatch(trx, params);
      }
      // unverändert: nichts schreiben (updated_at/result_seen_at bleiben erhalten)
    };

    for (const event of events) {
      await trx
        .insertInto("tournament_events")
        .values({
          tournament_id: tournamentId,
          event_id: event.meta.eventId,
          tournament_name: tournamentName,
          event_name: event.meta.eventName,
          discipline: event.meta.discipline,
          source_descr: null,
          sort_order: event.meta.sortOrder,
          updated_at: importedAt,
        })
        .execute();
      for (const player of event.registrations) {
        await syncPlayer(event, player);
      }
      for (const [index, match] of event.matches.entries()) {
        await syncMatch(match, index);
      }
      await trx
        .insertInto("tournament_event_extras")
        .values({
          tournament_id: tournamentId,
          event_id: event.meta.eventId,
          pools_json: JSON.stringify(event.pools),
          bracket_json: event.bracket ? JSON.stringify(event.bracket) : null,
        })
        // Safety net only: every extras writer takes the tournament lock, and the rows were deleted above.
        .onConflict((oc) =>
          oc.columns(["tournament_id", "event_id"]).doUpdateSet((eb) => ({
            pools_json: eb.ref("excluded.pools_json"),
            bracket_json: eb.ref("excluded.bracket_json"),
          })),
        )
        .execute();
    }

    // Nicht mehr gelieferte Matches entfernen.
    for (const [key, row] of existingMatches) {
      if (!incomingKeys.has(key)) {
        await trx
          .deleteFrom("tournament_matches")
          .where("tournament_id", "=", tournamentId)
          .where("event_id", "=", row.event_id)
          .where("match_key", "=", key)
          .execute();
      }
    }

    await trx
      .updateTable("tournaments")
      .set({ last_imported_at: importedAt, last_error: "", updated_at: importedAt })
      .where("swisstennis_tournament_id", "=", tournamentId)
      .execute();
  });
}

export async function recordRefreshError(
  database: TcwDb,
  tournamentId: number,
  message: string,
): Promise<void> {
  await database
    .updateTable("tournaments")
    .set({ last_error: message })
    .where("swisstennis_tournament_id", "=", tournamentId)
    .execute();
}

/**
 * match_keys aller Matches eines Turniers, die aktuell auf einen der `dates`
 * ("YYYY-MM-DD") terminiert sind. Für den Order-of-Play-Refresh, damit eine
 * gespielte Partie (die ihren Termin verloren hat) trotzdem aktualisiert wird.
 */
export async function readScheduledMatchKeys(
  database: TcwDb,
  tournamentId: number,
  dates: string[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const rows = await database
    .selectFrom("tournament_matches")
    .select("match_key")
    .where("tournament_id", "=", tournamentId)
    .where("scheduled_date", "in", dates)
    .execute();
  return new Set(rows.map((row) => row.match_key));
}

/** Anzahl der aktuell gespeicherten Matches eines Turniers. */
export async function countTournamentMatches(database: TcwDb, tournamentId: number): Promise<number> {
  const row = await database
    .selectFrom("tournament_matches")
    .select((eb) => eb.fn.countAll<number>().as("n"))
    .where("tournament_id", "=", tournamentId)
    .executeTakeFirstOrThrow();
  return row.n;
}

// --------------------------------------------------------------------------
// Öffentliche Aufbereitung
// --------------------------------------------------------------------------

function sideNames(name: string, name2: string | null): string[] {
  return [name, name2 ?? ""].map((value) => value.trim()).filter((value) => value !== "");
}

/**
 * Lädt alle Events eines Turniers inkl. Anmeldungen, Matches, Pools und
 * Tableau (aufbereitet für die öffentliche Anzeige) sowie den jüngsten
 * Import-Zeitpunkt.
 */
export async function loadTournamentEvents(
  database: TcwDb,
  tournamentId: number,
): Promise<{ events: TournamentEventView[]; updatedAt: string }> {
  // Tiebreakers on the primary key reproduce SQLite's order for equal sort_order.
  const eventRows = await database
    .selectFrom("tournament_events")
    .select(["event_id", "event_name", "discipline", "sort_order", "updated_at"])
    .where("tournament_id", "=", tournamentId)
    .orderBy("sort_order", "asc")
    .orderBy("event_id", "asc")
    .execute();

  // Three queries for the whole tournament instead of three per event; grouped by event below.
  // ranking/ranking_2 kommen aus dem zentralen Register (aktuelle Klassierung),
  // nicht mehr aus dem Import-Snapshot in tournament_players. LEFT JOIN, damit
  // eine (noch) fehlende Verknüpfung (registry_id NULL) die Registrierung nicht
  // aus der Liste wirft – die Klassierung ist dann einfach leer.
  const playerRows = await database
    .selectFrom("tournament_players as tp")
    .leftJoin("player_registry as r", "r.id", "tp.registry_id")
    .leftJoin("player_registry as r2", "r2.id", "tp.registry_id_2")
    .select([
      "tp.event_id",
      "tp.player_key", "tp.player_name", "tp.player_name_2",
      "r.klassierung as ranking",
      "r2.klassierung as ranking_2",
      "tp.player_url", "tp.player_url_2", "tp.confirmed", "tp.registered_on", "tp.note",
    ])
    .where("tp.tournament_id", "=", tournamentId)
    .orderBy("tp.sort_order", "asc")
    .orderBy("tp.player_key", "asc")
    .execute();
  const matchRows: TournamentMatchRow[] = await database
    .selectFrom("tournament_matches")
    .selectAll()
    .where("tournament_id", "=", tournamentId)
    .orderBy("sort_order", "asc")
    .orderBy("match_key", "asc")
    .execute();
  const extraRows = await database
    .selectFrom("tournament_event_extras")
    .select(["event_id", "pools_json", "bracket_json"])
    .where("tournament_id", "=", tournamentId)
    .execute();
  const byEvent = <T extends { event_id: number }>(rows: T[]): Map<number, T[]> => {
    const map = new Map<number, T[]>();
    for (const row of rows) map.set(row.event_id, [...(map.get(row.event_id) ?? []), row]);
    return map;
  };
  const playersByEvent = byEvent(playerRows);
  const matchesByEvent = byEvent(matchRows);
  const extrasByEvent = new Map(extraRows.map((row) => [row.event_id, row]));

  let latestUpdate = "";
  const events: TournamentEventView[] = [];
  for (const eventRow of eventRows) {
    if (eventRow.updated_at > latestUpdate) latestUpdate = eventRow.updated_at;
    const players: RegistrationPlayerRow[] = playersByEvent.get(eventRow.event_id) ?? [];
    const matches = matchesByEvent.get(eventRow.event_id) ?? [];
    const extras = extrasByEvent.get(eventRow.event_id);

    events.push({
      eventId: eventRow.event_id,
      eventName: eventRow.event_name,
      discipline: (eventRow.discipline || disciplineOf(eventRow.event_name)) as Discipline | "",
      sortOrder: eventRow.sort_order,
      players: players.map(toRegistrationPlayer),
      matches: matches.map(toTournamentMatch),
      pools: parsePools(extras?.pools_json),
      bracket: parseBracket(extras?.bracket_json),
    });
  }

  return { events, updatedAt: latestUpdate };
}

export async function getPublicTournaments(database: TcwDb): Promise<TournamentsResponse> {
  const configs = await readTournamentConfigs(database, true);
  const tournaments: TournamentView[] = [];
  for (const config of configs) {
    const tournamentId = config.swisstennisTournamentId;
    const { events, updatedAt } = await loadTournamentEvents(database, tournamentId);
    tournaments.push({
      id: tournamentId,
      name: config.name,
      registrationUrl: config.registrationUrl,
      updatedAt,
      showsMatches: events.some((event) => event.matches.length > 0),
      events,
    });
  }

  return { tournaments };
}

interface RegistrationPlayerRow {
  player_key: string;
  player_name: string | null;
  player_name_2: string | null;
  ranking: string | null;
  ranking_2: string | null;
  player_url: string | null;
  player_url_2: string | null;
  confirmed: number;
  registered_on: string | null;
  note: string | null;
}

function toRegistrationPlayer(row: RegistrationPlayerRow): RegistrationPlayer {
  return {
    playerKey: row.player_key,
    name: row.player_name ?? "",
    name2: row.player_name_2 ?? "",
    ranking: row.ranking ?? "",
    ranking2: row.ranking_2 ?? "",
    playerUrl: row.player_url ?? "",
    playerUrl2: row.player_url_2 ?? "",
    confirmed: row.confirmed === 1,
    registeredOn: row.registered_on ?? "",
    note: row.note ?? "",
  };
}

function parsePools(json: string | undefined): PoolStanding[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as PoolStanding[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseBracket(json: string | null | undefined): TournamentBracket | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as TournamentBracket;
  } catch {
    return null;
  }
}

interface TournamentMatchRow {
  match_key: string;
  event_id: number;
  event_name: string | null;
  mode: string | null;
  pool_name: string | null;
  round_name: string | null;
  scheduled_date: string | null;
  scheduled_time: string | null;
  court: string | null;
  player1_name: string | null;
  player1_name_2: string | null;
  player2_name: string | null;
  player2_name_2: string | null;
  result: string | null;
  status: string | null;
  winner_side: number | null;
}

function toTournamentMatch(row: TournamentMatchRow): TournamentMatch {
  return {
    matchKey: row.match_key,
    eventId: row.event_id,
    eventName: row.event_name ?? "",
    mode: row.mode ?? "",
    poolName: row.pool_name ?? "",
    roundName: row.round_name ?? "",
    scheduledDate: row.scheduled_date ?? "",
    scheduledTime: row.scheduled_time ?? "",
    court: row.court ?? "",
    side1Names: sideNames(row.player1_name ?? "", row.player1_name_2),
    side2Names: sideNames(row.player2_name ?? "", row.player2_name_2),
    result: row.result ?? "",
    status: (row.status ?? "open") as TournamentMatchStatus,
    winnerSide: row.winner_side ?? 0,
  };
}
