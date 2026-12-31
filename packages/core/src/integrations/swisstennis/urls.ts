/**
 * URL-Bildung für Interclub (`ic`) und Team-Challenge (`hic`) auf der API, die mytennis.ch benutzt.
 * Beide Wettbewerbe haben dieselben Endpunkte und unterscheiden sich nur im Parameter `competition`.
 */
import { OWN_CLUB_ID, type ResultType } from "@tcw/shared";

const BASE = "https://low-scalability.microservices.swisstennis.ch/interclub";

function currentYear(): string {
  return String(new Date().getFullYear());
}

/** Normalisiert eine Jahresangabe auf eine 4-stellige Zahl oder das aktuelle Jahr. */
export function normalizeYear(year: string | undefined): string {
  const trimmed = (year ?? "").trim();
  return /^\d{4}$/.test(trimmed) ? trimmed : currentYear();
}

/**
 * Kandidaten-URLs einer Saison, in Abrufreihenfolge.
 *
 * Mit `year` liefert Swisstennis nur archivierte Saisons, die laufende ohne `year`. Archiviert wird,
 * sobald die nächste Saison eröffnet ist, nicht zum Jahreswechsel. Für das laufende Jahr wird deshalb
 * zuerst mit Jahr gefragt und nur bei 404 (noch nicht archiviert) ohne.
 */
function seasonUrls(competition: string, year: string | undefined, path: string, params: Record<string, string | number>): string[] {
  const normalized = normalizeYear(year);
  const url = (extra: Record<string, string>): string => {
    const query = new URLSearchParams({ competition, lang: "de", ...extra });
    for (const [key, value] of Object.entries(params)) query.set(key, String(value));
    return `${BASE}/${path}?${query.toString()}`;
  };
  const archived = url({ year: normalized });
  return normalized === currentYear() ? [archived, url({})] : [archived];
}

export function clubTeamsUrl(competition: string, year: string | undefined): string[] {
  return seasonUrls(competition, year, "club-teams", { clubId: OWN_CLUB_ID });
}

export function clubResultsUrl(competition: string, year: string | undefined): string[] {
  return seasonUrls(competition, year, "club-results", { clubName: OWN_CLUB_ID });
}

/**
 * Tableau-Begegnung in derselben Saison wie die Vereinsresultate, die geantwortet haben –
 * so stammen Termine und Playoff-Daten nie aus zwei Saisons.
 */
export function tableauUrlOfSeason(answeredClubResultsUrl: string, encountId: number): string {
  const url = new URL(answeredClubResultsUrl.replace("/club-results?", "/tableau-results?"));
  url.searchParams.delete("clubName");
  url.searchParams.set("encounterId", String(encountId));
  return url.toString();
}

/** Öffentliche Seite auf mytennis.ch zu einer Abfrage der Vereinsresultate. */
export function clubResultPageUrl(answeredClubResultsUrl: string, mytennisPath: string): string {
  const year = new URL(answeredClubResultsUrl).searchParams.get("year");
  const page = `https://www.mytennis.ch/de/${mytennisPath}/vereinsergebnisse?clubId=${OWN_CLUB_ID}`;
  return year ? `${page}&year=${year}` : page;
}

export function teamResultsUrl(competition: string, teamId: number, year: string | undefined): string[] {
  return seasonUrls(competition, year, "team-results", { teamId });
}

export function encountResultsUrl(
  competition: string,
  encountId: number,
  year: string | undefined,
  type: ResultType,
): string[] {
  return seasonUrls(competition, year, type === "tableau" ? "tableau-results" : "encounter-results", { encounterId: encountId });
}

export function drawResultsUrl(
  competition: string,
  ligueId: number,
  promotion: 0 | 1,
  year: string | undefined,
): string[] {
  return seasonUrls(competition, year, "draw-results", { leagueId: ligueId, promotion });
}
