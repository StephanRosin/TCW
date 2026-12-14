/**
 * Importierte Spieltermine (ClubResult) für die öffentliche Anzeige.
 *
 * Liefert die Begegnungen des jüngsten importierten Jahres samt Importstand.
 */
import type { MatchesResponse, PlayoffType, ScheduledMatch } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { getInterclubCalendar } from "./interclub-calendar.js";

interface MatchRow {
  year: string;
  round: string;
  date: string;
  time: string;
  liga: string;
  home: string;
  away: string;
  result: string;
  encount_id: number;
  validated: number;
  is_home_own: number;
  playoff: number;
  playoff_type: string;
  playoff_title: string;
  playoff_ligue_id: number;
}

function toScheduledMatch(row: MatchRow): ScheduledMatch {
  return {
    round: row.round,
    date: row.date,
    time: row.time,
    liga: row.liga,
    home: row.home,
    away: row.away,
    result: row.result,
    encountId: row.encount_id,
    validated: row.validated === 1,
    year: row.year,
    isHomeOwn: row.is_home_own === 1,
    playoff: row.playoff === 1,
    playoffType: row.playoff_type as PlayoffType,
    playoffTitle: row.playoff_title,
    playoffLigueId: row.playoff_ligue_id,
  };
}

/** Ohne `swisstennisUrl`: die Saison-Adresse kennt nur SwissTennis, die Route ergänzt sie. */
export async function getMatches(database: TcwDb): Promise<Omit<MatchesResponse, "swisstennisUrl">> {
  const calendar = await getInterclubCalendar(database);
  const latestYearRow = await database
    .selectFrom("matches")
    .select("year")
    .orderBy("year", "desc")
    .limit(1)
    .executeTakeFirst();
  const importState = await database
    .selectFrom("import_state")
    .select(["updated_at", "source"])
    .where("key", "=", "matches")
    .executeTakeFirst();

  const metadata = {
    source: importState?.source ?? "",
    updatedAt: importState?.updated_at ?? "",
    ...(calendar && { calendar }),
  };
  if (!latestYearRow) {
    return { ...metadata, year: "", matches: [] };
  }

  const rows: MatchRow[] = await database
    .selectFrom("matches")
    .selectAll()
    .where("year", "=", latestYearRow.year)
    .orderBy("sort_index")
    .orderBy("id")
    .execute();

  return {
    ...metadata,
    year: latestYearRow.year,
    matches: rows.map(toScheduledMatch),
  };
}
