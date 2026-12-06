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
  clubResultUrl,
  drawResultsUrl,
  encountResultsUrl,
  entryPageUrl,
  normalizeYear,
  teamResultsUrl,
} from "../integrations/swisstennis/urls.js";
import { mapEntryPageToTeams } from "../integrations/swisstennis/map-teams.js";
import { mapTeamResults } from "../integrations/swisstennis/map-team-results.js";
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
  const { urlPrefix, hasBrackets, mytennisPath, normalize } = competition;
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
        ({ url }) => ({ url: clubResultPageUrl(url), ttl: pageTtlMs }),
        () => ({ url: pages.get(year)?.url ?? clubResultPageUrl(candidates.at(-1)!), ttl: 5 * 60_000 }),
      )
      .then(({ url, ttl }) => {
        pages.set(year, { url, until: Date.now() + ttl });
        return url;
      })
      .finally(() => resolving.delete(year));
    resolving.set(year, job);
    return job;
  }

  return {
    async listTeams(year) {
      const payload = normalize(await client.fetchSeasonData(entryPageUrl(urlPrefix, year)));
      return { items: mapEntryPageToTeams(payload) };
    },
    async getTeamResults(teamId, year) {
      const payload = normalize(await client.fetchSeasonData(teamResultsUrl(urlPrefix, teamId, year)));
      return mapTeamResults(payload, normalizeYear(year), { brackets: hasBrackets });
    },
    async getEncountDetail(encountId, year, type) {
      const payload = normalize(await client.fetchSeasonData(encountResultsUrl(urlPrefix, encountId, year, type)));
      return mapEncountDetail(payload, encountId, normalizeYear(year), type, mytennisPath);
    },
    async clubResultPage(year) {
      const candidates = clubResultUrl(urlPrefix, year);
      if (candidates.length === 1) return clubResultPageUrl(candidates[0]!);
      // Laufendes Jahr: ob die Saison schon archiviert ist, weiss nur SwissTennis (siehe seasonServlet).
      // A known link is answered at once and refreshed in the background: /api/matches never waits on SwissTennis.
      const year4 = normalizeYear(year);
      const known = pages.get(year4);
      if (known === undefined) return resolvePage(year4, candidates);
      if (known.until <= Date.now()) void resolvePage(year4, candidates);
      return known.url;
    },
    async getDraw(ligueId, promotion, year) {
      const payload = normalize(await client.fetchSeasonData(drawResultsUrl(urlPrefix, ligueId, promotion, year)));
      return mapDrawResults(payload);
    },
  };
}
