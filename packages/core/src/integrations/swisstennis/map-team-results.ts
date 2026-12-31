/**
 * team-results → Gruppenspiele, Rangliste und – sofern die Gruppenphase
 * abgeschlossen ist – die zu ladende Auf-/Abstiegsrunde.
 */
import {
  OWN_CLUB_NAME,
  type BracketRequest,
  type GroupMatch,
  type StandingRow,
  type TeamResultsResponse,
} from "@tcw/shared";
import { cleanText, toNumber } from "./normalize.js";

interface RawStanding {
  rank?: number;
  teamName?: string;
  points?: number;
  sets?: string;
}

interface RawEncounter {
  encounterId?: number;
  round?: string;
  date?: string;
  homeTeamName?: string;
  visitTeamName?: string;
  homeTeamScore?: number;
  visitTeamScore?: number;
}

interface RawTeamResults {
  leagueId?: string;
  group?: number;
  subtitle?: { de?: string };
  results?: RawEncounter[];
  ranking?: RawStanding[];
  tableau?: { results?: unknown[] };
}

function toStandingRow(raw: RawStanding, index: number): StandingRow {
  const teamName = cleanText(raw.teamName) || "–";
  return {
    rank: index + 1,
    teamName,
    points: String(toNumber(raw.points)),
    sets: cleanText(raw.sets).replaceAll(" ", ""),
    isOwn: teamName === OWN_CLUB_NAME,
  };
}

function toGroupMatch(raw: RawEncounter, times: ReadonlyMap<number, string>): GroupMatch {
  const home = cleanText(raw.homeTeamName) || "–";
  const away = cleanText(raw.visitTeamName) || "–";
  const homeScore = toNumber(raw.homeTeamScore);
  const awayScore = toNumber(raw.visitTeamScore);
  // Ein Feld "gespielt" gibt es nicht. 0:0 ist als Endstand unmöglich, jede Partie zählt für eine Seite.
  const validated = homeScore + awayScore > 0;
  const encountId = toNumber(raw.encounterId);
  const date = cleanText(raw.date) || "–";
  const time = times.get(encountId);
  return {
    round: cleanText(raw.round),
    date: time ? `${date} · ${time.replace(/^0/, "")}` : date,
    home,
    away,
    homeIsOwn: home === OWN_CLUB_NAME,
    awayIsOwn: away === OWN_CLUB_NAME,
    validated,
    result: validated ? `${homeScore}:${awayScore}` : "",
    encountId,
  };
}

function isThirdLeague(lgName: string): boolean {
  const normalized = lgName.replace(/\s+/g, "").toUpperCase();
  return normalized.includes("3L") || normalized.includes("3.LIGA");
}

function determineBracket(
  standings: StandingRow[],
  ligueId: number,
  lgName: string,
  complete: boolean,
): BracketRequest | null {
  if (!complete || ligueId <= 0) {
    return null;
  }
  const ownIndex = standings.findIndex((row) => row.isOwn);
  if (ownIndex < 0) {
    return null;
  }
  const myRank = ownIndex + 1;
  if (isThirdLeague(lgName)) {
    return null;
  }
  if (myRank <= 2) {
    return { ligueId, promotion: 1, type: "promotion" };
  }
  if (standings.length === 4 && (myRank === 3 || myRank === 4)) {
    return { ligueId, promotion: 0, type: "relegation" };
  }
  return null;
}

/** @param times Uhrzeiten je Begegnung ("09:00"); team-results nennt nur den Tag. */
export function mapTeamResults(
  payload: unknown,
  options: { brackets?: boolean; times?: ReadonlyMap<number, string> } = {},
): TeamResultsResponse {
  const raw = payload as RawTeamResults;
  const matches = (raw.results ?? []).map((encounter) => toGroupMatch(encounter, options.times ?? new Map()));
  const standings = [...(raw.ranking ?? [])]
    .sort((a, b) => toNumber(a.rank) - toNumber(b.rank))
    .map((row, index) => toStandingRow(row, index));

  const liga = cleanText(raw.subtitle?.de);
  const complete = (raw.tableau?.results ?? []).length > 0 || (matches.length > 0 && matches.every((match) => match.validated));
  const bracket = (options.brackets ?? true) ? determineBracket(standings, toNumber(raw.leagueId), liga, complete) : null;

  return { title: liga, liga, group: cleanText(raw.group), matches, standings, bracket };
}
