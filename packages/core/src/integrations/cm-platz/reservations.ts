/**
 * Übernimmt die BESTÄTIGTEN Spieltermine aus der CM-Platz-App (separate SQLite-
 * DB `cm.db`, Tabelle `court_requests`) in die Clubmeisterschafts-Matches.
 *
 * Hintergrund: Swisstennis liefert für die CM nur ein „zu spielen bis"-Datum,
 * kein echtes Spieldatum. In der CM-Platz-App reservieren die Spieler:innen
 * Plätze; bestätigte Reservationen (`status = 'bestätigt'`) tragen das echte
 * Datum/Uhrzeit/Platz. Diese werden hier auf die offenen CM-Partien geschrieben
 * – in `tournament_matches` (Matchliste + Round-robin) und im `bracket_json`
 * (Tableau). Läuft NACH dem Swisstennis-Import (der die Termine zurücksetzt) und
 * wird bei jedem Import erneut angewandt. Gespielte Partien bleiben unberührt.
 *
 * Zuordnung über die Swisstennis-IDs: `court_requests.event_id` = TCW-event_id;
 * `match_id` ist entweder die Round-robin-Match-ID (→ `rr:<event>:<id>`) oder
 * "Level_Position" für Tableau-Partien (→ `draw:<event>:<level>:<position>`).
 */
import Database from "better-sqlite3";
import type { TournamentBracket } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { lockTournament } from "../../services/tournament-store.js";

const DRAW_MATCH_ID = /^(\d+)_(\d+)$/;
const REQ_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/;

export interface CmReservation {
  tournamentId: number;
  eventId: number;
  matchKey: string;
  /** Draw-Partie? Dann sind level/position gesetzt (fürs Tableau). */
  isDraw: boolean;
  level: number;
  position: number;
  date: string;
  time: string;
  court: string;
}

export interface CmReservationApplyResult {
  reservations: number;
  matchesUpdated: number;
  bracketNodesUpdated: number;
}

/** Für die Zuordnung relevante Spalten der `court_requests`-Zeile. */
export interface CourtRequestRow {
  tournament_id: number;
  event_id: number;
  match_id: string;
  req_datetime: string | null;
  court_nb: number | null;
}

/**
 * Wandelt eine `court_requests`-Zeile in eine CmReservation um. Gibt `null`
 * zurück, wenn kein gültiger Termin gesetzt ist. Exportiert für Tests.
 */
export function mapCourtRequestToReservation(row: CourtRequestRow): CmReservation | null {
  const time = REQ_DATETIME.exec(row.req_datetime ?? "");
  if (!time) return null;
  const draw = DRAW_MATCH_ID.exec(String(row.match_id));
  const eventId = row.event_id;
  const court = row.court_nb != null ? `Platz ${row.court_nb}` : "";
  const base = {
    tournamentId: row.tournament_id,
    eventId,
    date: time[1]!,
    time: time[2]!,
    court,
  };
  if (draw) {
    const level = Number(draw[1]);
    const position = Number(draw[2]);
    return { ...base, matchKey: `draw:${eventId}:${level}:${position}`, isDraw: true, level, position };
  }
  return { ...base, matchKey: `rr:${eventId}:${row.match_id}`, isDraw: false, level: -1, position: -1 };
}

/** Liest die bestätigten Reservationen (mit gültigem Termin) aus der cm.db. */
export function readConfirmedCmReservations(cmDbPath: string): CmReservation[] {
  const db = new Database(cmDbPath, { readonly: true, fileMustExist: true });
  try {
    const rows = db
      .prepare(
        `SELECT tournament_id, event_id, match_id, req_datetime, court_nb
         FROM court_requests WHERE status = 'bestätigt'`,
      )
      .all() as CourtRequestRow[];
    const reservations: CmReservation[] = [];
    for (const row of rows) {
      const reservation = mapCourtRequestToReservation(row);
      if (reservation) reservations.push(reservation);
    }
    return reservations;
  } finally {
    db.close();
  }
}

/** Setzt die Termine der Draw-Reservationen eines Events im bracket_json. */
async function applyToBracket(
  database: TcwDb,
  tournamentId: number,
  eventId: number,
  draws: CmReservation[],
): Promise<number> {
  const row = await database
    .selectFrom("tournament_event_extras")
    .select("bracket_json")
    .where("tournament_id", "=", tournamentId)
    .where("event_id", "=", eventId)
    .executeTakeFirst();
  if (!row?.bracket_json) return 0;
  const bracket = JSON.parse(row.bracket_json) as TournamentBracket;
  let changed = 0;
  for (const reservation of draws) {
    // rounds werden für level = maxLevel-1 … 0 gebaut → roundIndex = len-1-level.
    const round = bracket.rounds[bracket.rounds.length - 1 - reservation.level];
    const node = round?.matches[reservation.position];
    if (!node) continue;
    // Gespielte Partien nicht anfassen (haben ein Ergebnis) – analog zu status='open'.
    if (node.result.trim() !== "" || node.winnerSide > 0) continue;
    node.scheduledDate = reservation.date;
    node.scheduledTime = reservation.time;
    node.court = reservation.court;
    changed += 1;
  }
  if (changed > 0) {
    await database
      .updateTable("tournament_event_extras")
      .set({ bracket_json: JSON.stringify(bracket) })
      .where("tournament_id", "=", tournamentId)
      .where("event_id", "=", eventId)
      .execute();
  }
  return changed;
}

/**
 * Schreibt eine Liste von Reservationen auf die offenen CM-Partien: Termin/Platz
 * in `tournament_matches` und – für Draw-Partien – zusätzlich ins `bracket_json`.
 * Reine DB-Operation (ohne cm.db-Zugriff), damit gut testbar.
 */
export async function applyReservations(database: TcwDb, reservations: CmReservation[]): Promise<CmReservationApplyResult> {
  const at = new Date().toISOString();
  let matchesUpdated = 0;
  let bracketNodesUpdated = 0;

  await database.transaction().execute(async (trx) => {
    // Same lock as the tournament import, taken first and in ascending order: otherwise both
    // deadlock (they touch matches and extras in opposite order), and a refresh between reading
    // and writing bracket_json would be overwritten with the old bracket.
    const tournamentIds = [...new Set(reservations.map((r) => r.tournamentId))].sort((a, b) => a - b);
    for (const tournamentId of tournamentIds) await lockTournament(trx, tournamentId);
    for (const reservation of reservations) {
      const result = await trx
        .updateTable("tournament_matches")
        .set({ scheduled_date: reservation.date, scheduled_time: reservation.time, court: reservation.court, updated_at: at })
        .where("tournament_id", "=", reservation.tournamentId)
        .where("event_id", "=", reservation.eventId)
        .where("match_key", "=", reservation.matchKey)
        .where("status", "=", "open")
        .executeTakeFirst();
      matchesUpdated += Number(result.numUpdatedRows);
    }
    // Draw-Reservationen je Event bündeln und ins bracket_json übertragen.
    const drawsByEvent = new Map<string, { tournamentId: number; eventId: number; draws: CmReservation[] }>();
    for (const reservation of reservations) {
      if (!reservation.isDraw) continue;
      const key = `${reservation.tournamentId}:${reservation.eventId}`;
      const group = drawsByEvent.get(key) ?? {
        tournamentId: reservation.tournamentId,
        eventId: reservation.eventId,
        draws: [],
      };
      group.draws.push(reservation);
      drawsByEvent.set(key, group);
    }
    for (const group of drawsByEvent.values()) {
      bracketNodesUpdated += await applyToBracket(trx, group.tournamentId, group.eventId, group.draws);
    }
  });
  return { reservations: reservations.length, matchesUpdated, bracketNodesUpdated };
}

/**
 * Liest die bestätigten CM-Termine aus der cm.db und schreibt sie auf die
 * offenen CM-Partien (siehe {@link applyReservations}). Ist `cmDbPath` leer,
 * passiert nichts.
 */
export async function applyCmReservationDates(database: TcwDb, cmDbPath: string): Promise<CmReservationApplyResult> {
  if (cmDbPath.trim() === "") return { reservations: 0, matchesUpdated: 0, bracketNodesUpdated: 0 };
  return await applyReservations(database, readConfirmedCmReservations(cmDbPath));
}
