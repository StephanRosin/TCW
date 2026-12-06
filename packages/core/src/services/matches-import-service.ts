/**
 * Import der Spieltermine aus der Swisstennis-ClubResult-API.
 *
 * Ersetzt den bisherigen stündlichen `import_clubresult.py`-Cronjob. Idempotent:
 * Bei Erfolg werden die Spieltermine des Jahres atomar ersetzt; schlägt der
 * Abruf fehl, bleiben die bestehenden Daten erhalten.
 */
import { toErrorMessage } from "@tcw/shared";
import type { AppConfig } from "../config.js";
import { sql } from "kysely";
import { isPostgres, type TcwDb } from "../db/kysely.js";
import { SwisstennisClient } from "../integrations/swisstennis/raw-client.js";
import { clubResultUrl, drawMetaByEncountUrl, normalizeYear } from "../integrations/swisstennis/urls.js";
import { asArray, cleanText, toNumber } from "../integrations/swisstennis/normalize.js";

const MONTHS_DE = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

const NO_RESULT = "–:–";
const MATCHES_LOCK = 72_390_004;

/**
 * Kein Fehler, sondern der Normalfall vor einer neuen Saison: SwissTennis hat für das Jahr noch keine
 * Spieltermine veröffentlicht. Es wird nichts geschrieben, die gespeicherten Termine bleiben.
 */
export class MatchesNotPublishedError extends Error {}

interface RawScheduleMatch {
  HomeTeam?: { content?: string };
  VisitTeam?: { content?: string };
  validated?: number;
  Schedule?: { Month?: number; Day?: number; Hour?: number; Minute?: number };
  nbRound?: number;
  Ligue?: { Text?: string };
  id?: number;
  Date?: string;
  home?: boolean;
  Result?: { Text?: string };
}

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
  sortHour: number;
  sortMinute: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatTime(schedule: RawScheduleMatch["Schedule"]): string {
  if (schedule?.Hour == null) {
    return "";
  }
  return `${pad2(schedule.Hour)}:${pad2(schedule.Minute ?? 0)}`;
}

function formatResult(match: RawScheduleMatch): string {
  if (match.validated !== 1) {
    return NO_RESULT;
  }
  const text = cleanText(match.Result?.Text ?? "").replace(" : ", ":");
  return text || NO_RESULT;
}

function formatUpdatedAt(today: { day?: number; month?: number; year?: number } | undefined): string {
  if (today?.day == null || today?.month == null || today?.year == null) {
    return "";
  }
  const monthName = MONTHS_DE[today.month] ?? "";
  return monthName ? `${today.day}. ${monthName} ${today.year}` : "";
}

async function loadPlayoffMeta(
  client: SwisstennisClient,
  encountId: number,
  clubResultUrl: string,
): Promise<{ type: string; title: string; ligueId: number }> {
  if (encountId <= 0) {
    return { type: "", title: "", ligueId: 0 };
  }
  // No catch: a failed lookup fails the import (data stays) instead of blanking the playoff fields.
  const payload = (await client.fetchData(drawMetaByEncountUrl(clubResultUrl, encountId))) as {
    I2cm?: { DrawResults?: { Promotion?: number; Title?: string; LigueId?: number } };
  };
  const draw = payload.I2cm?.DrawResults;
  const promotion = toNumber(draw?.Promotion, -1);
  const nonPromotion = promotion === 0 ? "relegation" : "";
  const type = promotion === 1 ? "promotion" : nonPromotion;
  return { type, title: cleanText(draw?.Title ?? ""), ligueId: toNumber(draw?.LigueId) };
}

async function toImportedMatch(
  raw: RawScheduleMatch,
  isPlayoff: boolean,
  year: string,
  client: SwisstennisClient,
  clubResultUrl: string,
): Promise<ImportedMatch> {
  const encountId = toNumber(raw.id);
  const playoffMeta = isPlayoff
    ? await loadPlayoffMeta(client, encountId, clubResultUrl)
    : { type: "", title: "", ligueId: 0 };
  const schedule = raw.Schedule;
  return {
    year,
    round: raw.nbRound == null ? "" : String(raw.nbRound),
    date: cleanText(raw.Date ?? ""),
    time: formatTime(schedule),
    liga: cleanText(raw.Ligue?.Text ?? ""),
    home: cleanText(raw.HomeTeam?.content ?? ""),
    away: cleanText(raw.VisitTeam?.content ?? ""),
    result: formatResult(raw),
    encountId,
    validated: raw.validated === 1 ? 1 : 0,
    isHomeOwn: raw.home ? 1 : 0,
    playoff: isPlayoff ? 1 : 0,
    playoffType: playoffMeta.type,
    playoffTitle: playoffMeta.title,
    playoffLigueId: playoffMeta.ligueId,
    sortMonth: toNumber(schedule?.Month, 99),
    sortDay: toNumber(schedule?.Day, 99),
    sortHour: toNumber(schedule?.Hour, 99),
    sortMinute: toNumber(schedule?.Minute, 99),
  };
}

function compareMatches(a: ImportedMatch, b: ImportedMatch): number {
  return (
    a.sortMonth - b.sortMonth ||
    a.sortDay - b.sortDay ||
    a.sortHour - b.sortHour ||
    a.sortMinute - b.sortMinute ||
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
    // Button and hourly job may overlap. SQLite serialises the two writers by itself; under READ
    // COMMITTED both deletes would see the old rows and both inserts would stay: the year twice.
    if (isPostgres(database)) await sql`SELECT pg_advisory_xact_lock(${MATCHES_LOCK})`.execute(trx);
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
 * einem anderen Jahr, liefert `/ic/` noch die alte Saison (Wechsel bei SwissTennis noch nicht erfolgt) –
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
        const season = await client.fetchSeason(clubResultUrl("ic", year));
        const payload = season.payload as {
          I2cm?: {
            Today?: { day?: number; month?: number; year?: number };
            Encounts?: { Encount?: unknown };
            Tableaux?: { Encount?: unknown };
          };
        };
        const root = payload.I2cm;
        if (root === undefined) {
          throw new Error("ClubResult lieferte keine lesbare Antwort.");
        }
        const group = asArray<RawScheduleMatch>(root.Encounts?.Encount as never);
        const tableaux = asArray<RawScheduleMatch>(root.Tableaux?.Encount as never);
        if (group.length === 0 && tableaux.length === 0) {
          throw new MatchesNotPublishedError(
            `SwissTennis hat für ${year} noch keine Interclub-Spieltermine veröffentlicht. Die bisherigen Spieltermine bleiben auf der Webseite.`,
          );
        }
        const heldBy = await yearAlreadyHolding(database, year, [...group, ...tableaux].map((raw) => toNumber(raw.id)));
        if (heldBy !== undefined) {
          throw new MatchesNotPublishedError(
            `SwissTennis zeigt noch die Spieltermine ${heldBy}, die Saison ${year} ist dort noch nicht eröffnet. Nichts importiert, damit keine Spiele doppelt gespeichert werden.`,
          );
        }

        const matches: ImportedMatch[] = [];
        for (const raw of group) {
          matches.push(await toImportedMatch(raw, false, year, client, season.url));
        }
        for (const raw of tableaux) {
          matches.push(await toImportedMatch(raw, true, year, client, season.url));
        }
        matches.sort(compareMatches);
        await writeMatches(database, year, matches, formatUpdatedAt(root.Today));
        return matches.length;
      } catch (error) {
        if (!(error instanceof MatchesNotPublishedError)) await recordImportError(database, toErrorMessage(error));
        throw error;
      }
    },
  };
}
