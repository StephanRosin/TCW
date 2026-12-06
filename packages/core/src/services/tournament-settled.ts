/**
 * Erkennt abgeschlossene Turniere, damit der wiederkehrende Import sie nicht
 * endlos weiter von Swisstennis abholt.
 *
 * Ein Turnier gilt als abgeschlossen, wenn es Partien gibt, ALLE gespielt sind
 * und die letzte vor dem heutigen Tag lag. Am Spieltag selbst wird bewusst
 * weiter abgerufen: dort laufen Ergebnisse nachträglich ein, und solange noch
 * gespielt wird, darf der Import nicht verstummen. Ein neu aufgeschaltetes
 * Turnier hat noch keine Partien und wird ganz normal importiert – der
 * Jahreswechsel braucht also keinen Handgriff.
 *
 * Der manuelle Sofort-Refresh der Adminseite geht an dieser Prüfung vorbei und
 * holt jederzeit frische Daten.
 */
import type { TcwDb } from "../db/kysely.js";

/**
 * Zusätzliche Tage nach der letzten Partie, in denen weiter importiert wird.
 * 0 = der Abruf endet am Tag nach der letzten Partie; der Spieltag selbst
 * zählt durch den Vergleich `> graceDays` ohnehin noch dazu.
 */
export const SETTLED_GRACE_DAYS = 0;

interface StateRow {
  total: number;
  open: number | null;
  lastDate: string | null;
}

/** "YYYY-MM-DD" → Tage zwischen diesem Datum und `now` (lokale Kalendertage). */
function daysSince(date: string, now: Date): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return 0;
  const [, year, month, day] = match;
  const then = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - then) / 86_400_000);
}

/**
 * Ist das Turnier durchgespielt und liegt die letzte Partie vor dem heutigen
 * Tag (plus etwaiger Karenz)? Nur dann darf der Import es überspringen.
 */
export async function isTournamentSettled(
  database: TcwDb,
  tournamentId: number,
  now = new Date(),
  graceDays = SETTLED_GRACE_DAYS,
): Promise<boolean> {
  const row: StateRow | undefined = await database
    .selectFrom("tournament_matches")
    .select((eb) => [
      eb.fn.countAll<number>().as("total"),
      eb.fn.sum<number | null>(eb.case().when("status", "<>", "played").then(eb.lit(1)).else(eb.lit(0)).end()).as("open"),
      eb.fn.max("scheduled_date").as("lastDate"),
    ])
    .where("tournament_id", "=", tournamentId)
    .executeTakeFirst();

  if (!row || row.total === 0) return false; // noch nicht ausgelost → importieren
  if ((row.open ?? 0) > 0) return false; // läuft noch
  const lastDate = row.lastDate ?? "";
  if (lastDate === "") return false; // ohne Termine lässt sich nichts beurteilen
  return daysSince(lastDate, now) > graceDays;
}
