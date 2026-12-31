/**
 * Ergebnis-Dienst: lädt team-basierte Resultate (Interclub oder Team-Challenge)
 * serverseitig von Swisstennis und gibt normalisierte DTOs zurück. Hält einen
 * gemeinsamen, gecachten Client.
 */
import type {
  BracketResponse,
  EncountDetailResponse,
  ResultsTeamsResponse,
  ResultType,
  TeamResultsResponse,
} from "@tcw/shared";
import type { AppConfig } from "../config.js";
import { SwisstennisClient } from "../integrations/swisstennis/raw-client.js";
import { INTERCLUB, type Competition } from "../integrations/swisstennis/competition.js";
import {
  clubResultPageUrl,
  clubResultsUrl,
  clubTeamsUrl,
  drawResultsUrl,
  encountResultsUrl,
  normalizeYear,
  teamResultsUrl,
} from "../integrations/swisstennis/urls.js";
import { mapClubTeams } from "../integrations/swisstennis/map-teams.js";
import { mapTeamResults } from "../integrations/swisstennis/map-team-results.js";
import { mapClubTimes } from "../integrations/swisstennis/map-club-results.js";
import { mapEncountDetail } from "../integrations/swisstennis/map-encount.js";
import { mapDrawResults } from "../integrations/swisstennis/map-draw.js";

export interface ResultsService {
  listTeams(year: string): Promise<ResultsTeamsResponse>;
  getTeamResults(teamId: number, year: string): Promise<TeamResultsResponse>;
  getEncountDetail(encountId: number, year: string, type: ResultType): Promise<EncountDetailResponse>;
  getDraw(ligueId: number, promotion: 0 | 1, year: string): Promise<BracketResponse>;
  /** Öffentliche SwissTennis-Seite mit den Spielterminen des Vereins für dieses Jahr. */
  clubResultPage(year: string): Promise<string>;
}

export function createResultsService(
  config: AppConfig,
  competition: Competition = INTERCLUB,
): ResultsService {
  const client = new SwisstennisClient(
    config.resultsCacheTtlSeconds * 1000,
    config.swisstennisTimeoutMs,
  );
  const { code, hasBrackets, mytennisPath } = competition;
  const pageTtlMs = config.resultsCacheTtlSeconds * 1000;
  const pages = new Map<string, { url: string; until: number }>();
  const resolving = new Map<string, Promise<string>>();

  /** Which season address answers for the current year; a failure retries after 5 minutes. */
  function resolvePage(year: string, candidates: string[]): Promise<string> {
    const running = resolving.get(year);
    if (running) return running;
    const job = client
      .fetchSeason(candidates)
      .then(
        ({ url }) => ({ url: clubResultPageUrl(url, mytennisPath), ttl: pageTtlMs }),
        () => ({ url: pages.get(year)?.url ?? clubResultPageUrl(candidates.at(-1)!, mytennisPath), ttl: 5 * 60_000 }),
      )
      .then(({ url, ttl }) => {
        pages.set(year, { url, until: Date.now() + ttl });
        return url;
      })
      .finally(() => resolving.delete(year));
    resolving.set(year, job);
    return job;
  }

  /** team-results nennt nur den Tag, die Uhrzeit unserer Begegnungen steht in den Vereinsresultaten. */
  async function clubTimes(year: string): Promise<ReadonlyMap<number, string>> {
    try {
      return mapClubTimes(await client.fetchSeasonData(clubResultsUrl(code, year)));
    } catch (error) {
      console.warn(`Swisstennis: Uhrzeiten nicht abrufbar, zeige nur das Datum. ${(error as Error).message}`);
      return new Map();
    }
  }

  /** Eine unbekannte Id beantwortet die API mit 200 und `null`. */
  async function fetchExisting(urls: string[]): Promise<unknown> {
    const payload = await client.fetchSeasonData(urls);
    if (payload === null) throw new Error(`Swisstennis kennt den Eintrag nicht: ${urls[0]}`);
    return payload;
  }

  return {
    async listTeams(year) {
      return { items: mapClubTeams(await client.fetchSeasonData(clubTeamsUrl(code, year))) };
    },
    async getTeamResults(teamId, year) {
      const [payload, times] = await Promise.all([fetchExisting(teamResultsUrl(code, teamId, year)), clubTimes(year)]);
      return mapTeamResults(payload, { brackets: hasBrackets, times });
    },
    async getEncountDetail(encountId, year, type) {
      const payload = await fetchExisting(encountResultsUrl(code, encountId, year, type));
      return mapEncountDetail(payload, encountId, normalizeYear(year), type, mytennisPath);
    },
    async clubResultPage(year) {
      const candidates = clubResultsUrl(code, year);
      if (candidates.length === 1) return clubResultPageUrl(candidates[0]!, mytennisPath);
      // Laufendes Jahr: ob die Saison schon archiviert ist, weiss nur SwissTennis (siehe seasonUrls).
      // A known link is answered at once and refreshed in the background: /api/matches never waits on SwissTennis.
      const year4 = normalizeYear(year);
      const known = pages.get(year4);
      if (known === undefined) return resolvePage(year4, candidates);
      if (known.until <= Date.now()) void resolvePage(year4, candidates);
      return known.url;
    },
    async getDraw(ligueId, promotion, year) {
      return mapDrawResults(await client.fetchSeasonData(drawResultsUrl(code, ligueId, promotion, year)));
    },
  };
}
