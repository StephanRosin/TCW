/** club-results → alle Begegnungen des Vereins in einer Saison, mit Datum und Uhrzeit. */
import { cleanText, toNumber } from "./normalize.js";

export const MONTHS_DE = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

interface RawClubEncounter {
  date?: string;
  encounterId?: number;
  leagueName?: string;
  round?: number | string;
  homeTeam?: { name?: string };
  awayTeam?: { name?: string };
  results?: string;
}

export interface ClubEncounter {
  encountId: number;
  round: string;
  /** "2 Mai", wie Swisstennis es schreibt (ohne Jahr). */
  date: string;
  /** "09:00" oder leer. */
  time: string;
  /** Monat ab 0 und Tag zum Sortieren; 99 ohne lesbares Datum. */
  month: number;
  day: number;
  liga: string;
  home: string;
  away: string;
  /** "2:7", leer solange nicht gespielt. */
  result: string;
}

function toClubEncounter(raw: RawClubEncounter): ClubEncounter {
  const [date = "", time = ""] = cleanText(raw.date).split(" - ");
  const day = /^(\d{1,2})\.? (\p{L}+)/u.exec(date);
  const month = MONTHS_DE.findIndex((name) => name === day?.[2]);
  const score = /^(\d+) ?: ?(\d+)$/.exec(cleanText(raw.results));
  return {
    encountId: toNumber(raw.encounterId),
    round: cleanText(raw.round),
    date,
    time: /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, "0") : "",
    month: month < 0 ? 99 : month,
    day: day ? Number(day[1]) : 99,
    liga: cleanText(raw.leagueName),
    home: cleanText(raw.homeTeam?.name),
    away: cleanText(raw.awayTeam?.name),
    // 0:0 ist als Endstand unmöglich, jede Partie zählt für eine Seite.
    result: score && Number(score[1]) + Number(score[2]) > 0 ? `${score[1]}:${score[2]}` : "",
  };
}

/** Gruppenspiele und Auf-/Abstiegsspiele. `payload` ist `null`, solange die neue Saison noch leer ist. */
export function mapClubResults(payload: unknown): { group: ClubEncounter[]; playoff: ClubEncounter[] } {
  const raw = payload as { encounts?: RawClubEncounter[]; board?: RawClubEncounter[] } | null;
  if (raw !== null && !Array.isArray(raw?.encounts)) {
    throw new Error("club-results lieferte keine lesbare Antwort.");
  }
  return { group: (raw?.encounts ?? []).map(toClubEncounter), playoff: (raw?.board ?? []).map(toClubEncounter) };
}

export function mapClubTimes(payload: unknown): ReadonlyMap<number, string> {
  const { group, playoff } = mapClubResults(payload);
  return new Map([...group, ...playoff].filter((e) => e.time !== "").map((e) => [e.encountId, e.time]));
}
