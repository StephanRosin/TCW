/**
 * Import der Spieltermine aus der Swisstennis-API (`club-results`).
 *
 * Ersetzt den bisherigen stündlichen `import_clubresult.py`-Cronjob. Idempotent:
 * Bei Erfolg werden die Spieltermine des Jahres atomar ersetzt; schlägt der
 * Abruf fehl, bleiben die bestehenden Daten erhalten.
 */
import { OWN_CLUB_NAME, toErrorMessage } from "@tcw/shared";
import type { AppConfig } from "../config.js";
import { sql } from "kysely";
import type { TcwDb } from "../db/kysely.js";
import { SwisstennisClient } from "../integrations/swisstennis/raw-client.js";
import { clubResultsUrl, normalizeYear, tableauUrlOfSeason } from "../integrations/swisstennis/urls.js";
import { mapClubResults, MONTHS_DE, type ClubEncounter } from "../integrations/swisstennis/map-club-results.js";
import { encountTitleParts } from "../integrations/swisstennis/map-encount.js";
import { toNumber } from "../integrations/swisstennis/normalize.js";

const NO_RESULT = "–:–";
const MATCHES_LOCK = 72_390_004;

/**
 * Kein Fehler, sondern der Normalfall vor einer neuen Saison: SwissTennis hat für das Jahr noch keine
 * Spieltermine veröffentlicht. Es wird nichts geschrieben, die gespeicherten Termine bleiben.
 */
export class MatchesNotPublishedError extends Error {}

interface ImportedMatch {
  year: string;
  round: string;
  date: string;
  time: string;
  liga: string;
  home: string;
  away: string;
  result: string;
  encountId: number;
  validated: number;
  isHomeOwn: number;
  playoff: number;
  playoffType: string;
  playoffTitle: string;
  playoffLigueId: number;
  sortMonth: number;
  sortDay: number;
}

function formatUpdatedAt(today: Date): string {
  return `${today.getDate()}. ${MONTHS_DE[today.getMonth()]} ${today.getFullYear()}`;
}

async function loadPlayoffMeta(
  client: SwisstennisClient,
  encountId: number,
  answeredUrl: string,
): Promise<{ type: string; title: string; ligueId: number }> {
  if (encountId <= 0) {
    return { type: "", title: "", ligueId: 0 };
  }
  // No catch: a failed lookup fails the import (data stays) instead of blanking the playoff fields.
  const payload = (await client.fetchData(tableauUrlOfSeason(answeredUrl, encountId))) as { title?: string; leagueId?: number } | null;
  // "NLC Herren,\n Abstieg Runde 4,\n Landskron - Waidberg ZH,\n 7:2"
  const [liga = "", round = ""] = encountTitleParts(payload?.title);
  const direction = /^(Aufstieg|Abstieg)\b/.exec(round)?.[1];
  if (!direction) {
    throw new Error(`Auf-/Abstiegsspiel ${encountId}: Richtung im Titel nicht erkannt („${payload?.title ?? ""}“).`);
  }
  return {
    type: direction === "Aufstieg" ? "promotion" : "relegation",
    title: `${liga}: ${direction}`,
    ligueId: toNumber(payload?.leagueId),
  };
}

async function toImportedMatch(
  encounter: ClubEncounter,
  isPlayoff: boolean,
  year: string,
  client: SwisstennisClient,
  answeredUrl: string,
): Promise<ImportedMatch> {
  const playoffMeta = isPlayoff
    ? await loadPlayoffMeta(client, encounter.encountId, answeredUrl)
    : { type: "", title: "", ligueId: 0 };
  return {
    year,
    round: encounter.round,
    date: encounter.date,
    time: encounter.time,
    liga: encounter.liga,
    home: encounter.home,
    away: encounter.away,
    result: encounter.result || NO_RESULT,
    encountId: encounter.encountId,
    validated: encounter.result ? 1 : 0,
    // startsWith: ein zweites Team in derselben Liga heisst "Waidberg ZH 2".
    isHomeOwn: encounter.home.startsWith(OWN_CLUB_NAME) ? 1 : 0,
    playoff: isPlayoff ? 1 : 0,
    playoffType: playoffMeta.type,
    playoffTitle: playoffMeta.title,
    playoffLigueId: playoffMeta.ligueId,
    sortMonth: encounter.month,
    sortDay: encounter.day,
  };
}

function compareMatches(a: ImportedMatch, b: ImportedMatch): number {
  return (
    a.sortMonth - b.sortMonth ||
    a.sortDay - b.sortDay ||
    // Ohne Uhrzeit ans Ende des Tages.
    (a.time || "99").localeCompare(b.time || "99") ||
    Number(a.round || 99) - Number(b.round || 99) ||
    a.playoff - b.playoff
  );
}

async function writeMatches(
  database: TcwDb,
  year: string,
  matches: ImportedMatch[],
  updatedAt: string,
): Promise<void> {
  await database.transaction().execute(async (trx) => {
    // Button and hourly job may overlap. Under READ COMMITTED both deletes would see the old rows
    // and both inserts would stay: the year twice.
    await sql`SELECT pg_advisory_xact_lock(${MATCHES_LOCK})`.execute(trx);
    await trx.deleteFrom("matches").where("year", "=", year).execute();
    await trx
      .insertInto("matches")
      .values(
        matches.map((match, index) => ({
          year: match.year,
          round: match.round,
          date: match.date,
          time: match.time,
          liga: match.liga,
          home: match.home,
          away: match.away,
          result: match.result,
          encount_id: match.encountId,
          validated: match.validated,
          is_home_own: match.isHomeOwn,
          playoff: match.playoff,
          playoff_type: match.playoffType,
          playoff_title: match.playoffTitle,
          playoff_ligue_id: match.playoffLigueId,
          sort_index: index,
        })),
      )
      .execute();
    await trx
      .insertInto("import_state")
      .values({ key: "matches", updated_at: updatedAt, source: "clubresult-json", last_run_at: new Date().toISOString(), last_error: "" })
      .onConflict((oc) =>
        oc.column("key").doUpdateSet((eb) => ({
          updated_at: eb.ref("excluded.updated_at"),
          source: eb.ref("excluded.source"),
          last_run_at: eb.ref("excluded.last_run_at"),
          last_error: "",
        })),
      )
      .execute();
  });
}

/**
 * Doppelt-Schutz: SwissTennis-Begegnungs-Ids sind saisonübergreifend eindeutig. Stehen sie schon unter
 * einem anderen Jahr, liefert SwissTennis noch die alte Saison (Wechsel bei SwissTennis noch nicht erfolgt) –
 * gespeichert unter dem neuen Jahr wären alle Spiele doppelt.
 */
async function yearAlreadyHolding(database: TcwDb, year: string, encountIds: number[]): Promise<string | undefined> {
  const ids = encountIds.filter((id) => id > 0);
  if (ids.length === 0) return undefined;
  const row = await database
    .selectFrom("matches")
    .select((eb) => ["year", eb.fn.countAll<number>().as("n")])
    .where("year", "<>", year)
    .where("encount_id", "in", ids)
    .groupBy("year")
    .orderBy("n", "desc")
    .orderBy("year", "desc")
    .limit(1)
    .executeTakeFirst();
  // A single coincidental id must not block a season: only a substantial overlap means "old season".
  return row !== undefined && Number(row.n) * 2 >= ids.length ? row.year : undefined;
}

async function recordImportError(database: TcwDb, message: string): Promise<void> {
  await database
    .insertInto("import_state")
    .values({ key: "matches", updated_at: "", source: "clubresult-json", last_run_at: new Date().toISOString(), last_error: message })
    .onConflict((oc) =>
      oc.column("key").doUpdateSet((eb) => ({
        last_run_at: eb.ref("excluded.last_run_at"),
        last_error: eb.ref("excluded.last_error"),
      })),
    )
    .execute();
}

export interface MatchesImporter {
  importMatches(year?: string): Promise<number>;
}

export function createMatchesImporter(config: AppConfig, database: TcwDb): MatchesImporter {
  // TTL 0 und ohne Altdaten bei Fehlern: jeder Import holt frisch oder scheitert, die DB behält den letzten Stand.
  const client = new SwisstennisClient(0, config.swisstennisTimeoutMs, false);

  return {
    async importMatches(yearInput) {
      const year = normalizeYear(yearInput);
      try {
        const season = await client.fetchSeason(clubResultsUrl("ic", year));
        const { group, playoff } = mapClubResults(season.payload);
        if (group.length === 0 && playoff.length === 0) {
          throw new MatchesNotPublishedError(
            `SwissTennis hat für ${year} noch keine Interclub-Spieltermine veröffentlicht. Die bisherigen Spieltermine bleiben auf der Webseite.`,
          );
        }
        const heldBy = await yearAlreadyHolding(database, year, [...group, ...playoff].map((encounter) => encounter.encountId));
        if (heldBy !== undefined) {
          throw new MatchesNotPublishedError(
            `SwissTennis zeigt noch die Spieltermine ${heldBy}, die Saison ${year} ist dort noch nicht eröffnet. Nichts importiert, damit keine Spiele doppelt gespeichert werden.`,
          );
        }

        const matches: ImportedMatch[] = [];
        for (const encounter of group) {
          matches.push(await toImportedMatch(encounter, false, year, client, season.url));
        }
        for (const encounter of playoff) {
          matches.push(await toImportedMatch(encounter, true, year, client, season.url));
        }
        matches.sort(compareMatches);
        await writeMatches(database, year, matches, formatUpdatedAt(new Date()));
        return matches.length;
      } catch (error) {
        if (!(error instanceof MatchesNotPublishedError)) await recordImportError(database, toErrorMessage(error));
        throw error;
      }
    },
  };
}
