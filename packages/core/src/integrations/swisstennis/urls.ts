/**
 * URL-Bildung für die Swisstennis-Wettbewerbs-Endpunkte.
 *
 * Beide Wettbewerbe nutzen dieselben Servlets, nur mit eigenem Pfad-Präfix:
 * Interclub `/ic.../`, Team-Challenge `/hic.../`. Die laufende SwissTennis-Saison
 * liegt unter dem Pfad ohne Jahr (`/ic/`), archivierte Saisons mit Jahr
 * (`/ic{YYYY}/`) – siehe `seasonServlet`.
 */
import { OWN_CLUB_ID, type ResultType } from "@tcw/shared";

const BASE = "https://comp.swisstennis.ch";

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
 * Swisstennis führt die laufende Saison unter `/ic/` und verschiebt sie nach
 * `/ic{YYYY}/`, sobald die nächste Saison eröffnet ist – nicht zum Jahreswechsel.
 * Im Dezember 2026 war `/ic/` bereits leer, 2026 nur noch unter `/ic2026/`.
 * Für das laufende Jahr wird deshalb zuerst der Jahrespfad versucht und nur bei
 * HTTP 404 (Saison noch nicht archiviert) der Pfad ohne Jahr.
 */
function seasonServlet(competition: string, year: string | undefined, path: string): string[] {
  const normalized = normalizeYear(year);
  const archived = `${BASE}/${competition}${normalized}/servlet/${path}`;
  return normalized === currentYear() ? [archived, `${BASE}/${competition}/servlet/${path}`] : [archived];
}

export function entryPageUrl(competition: string, year: string | undefined): string[] {
  return seasonServlet(competition, year, `EntryPage?ClubName=${OWN_CLUB_ID}&outputFormat=XML`);
}

export function clubResultUrl(competition: string, year: string | undefined): string[] {
  return seasonServlet(competition, year, `ClubResult?ClubName=${OWN_CLUB_ID}&Lang=de&outputFormat=XML`);
}

/**
 * DrawResults nach EncountId (Playoff-Metadaten der Spieltermine), unter derselben Saison-Adresse
 * wie der ClubResult, der geantwortet hat – so stammen Termine und Playoff-Daten nie aus zwei Saisons.
 */
export function drawMetaByEncountUrl(clubResultUrl: string, encountId: number): string {
  const servletBase = clubResultUrl.slice(0, clubResultUrl.indexOf("/servlet/") + "/servlet/".length);
  return `${servletBase}DrawResults?EncountId=${encountId}&Lang=D&outputFormat=XML`;
}

/** Öffentliche (HTML-)Seite zu einer ClubResult-Abfrage. */
export function clubResultPageUrl(clubResultUrl: string): string {
  return clubResultUrl.replace("&outputFormat=XML", "");
}

export function teamResultsUrl(competition: string, teamId: number, year: string | undefined): string[] {
  return seasonServlet(competition, year, `TeamResults?TeamId=${teamId}&Lang=de&outputFormat=XML`);
}

export function encountResultsUrl(
  competition: string,
  encountId: number,
  year: string | undefined,
  type: ResultType,
): string[] {
  const servletName = type === "tableau" ? "TableauResults" : "EncountResults";
  return seasonServlet(competition, year, `${servletName}?EncountId=${encountId}&Lang=de&outputFormat=XML`);
}

export function drawResultsUrl(
  competition: string,
  ligueId: number,
  promotion: 0 | 1,
  year: string | undefined,
): string[] {
  return seasonServlet(
    competition,
    year,
    `DrawResults?LigueId=${ligueId}&Promotion=${promotion}&Lang=de&outputFormat=XML`,
  );
}
