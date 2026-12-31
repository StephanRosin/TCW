/**
 * encounter-results/tableau-results → Begegnungsdetail mit Einzel- und
 * Doppeltabellen, Klassierungen, Gewinner- und Walkover-Erkennung.
 */
import {
  isRankingToken,
  type EncountDetailResponse,
  type EncountMatch,
  type ResultType,
} from "@tcw/shared";
import { cleanText, toNumber } from "./normalize.js";

interface RawSide {
  members?: Array<{ name?: string }>;
  wo?: number;
}
interface RawMatch {
  position?: number;
  players?: { home?: RawSide; away?: RawSide };
  results?: string[];
}
interface RawTeam {
  name?: string;
  clubNumber?: number;
  points?: number;
}
interface RawEncounter {
  title?: string;
  subtitle?: string;
  homeTeam?: RawTeam;
  awayTeam?: RawTeam;
  singles?: RawMatch[];
  doubles?: RawMatch[];
  groupId?: number;
}
type SetScore = readonly [home: number, away: number];

const MONTHS = ["jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];

/**
 * "Farsky David N4 (145)" → "Farsky David (N4)"; die Zahl ist die nationale Position.
 * Achtung: Die API nennt die heutige Klassierung, nicht die vom Spieltag.
 */
function formatPlayer(raw: string | undefined): string {
  const text = cleanText(raw) || "–";
  const match = /^(.+) (\S+)$/.exec(text.replace(/ \(\d+\)$/, ""));
  return match && isRankingToken(match[2]!) ? `${match[1]} (${match[2]})` : text;
}

function sideNames(side: RawSide | undefined): string[] {
  return (side?.members ?? []).map((member) => formatPlayer(member.name));
}

/** Gespielte Sätze; ungespielte liefert die API als leeren Text. */
function playedSets(raw: RawMatch): SetScore[] {
  return (raw.results ?? []).flatMap((set) => {
    const match = /^(\d+)\s*:\s*(\d+)$/.exec(cleanText(set));
    return match ? [[Number(match[1]), Number(match[2])] as const] : [];
  });
}

function toEncountMatch(raw: RawMatch): EncountMatch {
  // wo=1 markiert die Gewinnerseite (die Partie wird ihr per Walkover/Aufgabe
  // zugesprochen) – nicht die Seite, die aufgegeben hat.
  const homeByWalkover = raw.players?.home?.wo === 1;
  const walkover = homeByWalkover || raw.players?.away?.wo === 1;
  const sets = playedSets(raw);
  const setText = sets.some(([home, away]) => home + away > 0) ? sets.map((set) => set.join(":")).join(" ") : "";
  const homeSets = sets.filter(([home, away]) => home > away).length;
  const awaySets = sets.filter(([home, away]) => away > home).length;

  let homeWon: boolean | null = null;
  if (walkover) homeWon = homeByWalkover;
  else if (homeSets >= 2) homeWon = true;
  else if (awaySets >= 2) homeWon = false;

  return {
    position: String(raw.position ?? ""),
    homeNames: sideNames(raw.players?.home),
    awayNames: sideNames(raw.players?.away),
    // Bei Aufgabe/Walkover zeigt Swisstennis das Teilergebnis plus "w.o." an.
    score: [setText, walkover ? "w.o." : ""].filter(Boolean).join(" ") || "–",
    homeWon,
    walkover,
  };
}

/** "02. Mai 2026" / "30. Aug. 2026" → "2.5.2026". */
function formatEncountDate(subtitle: string | undefined): string {
  const match = /^(\d{1,2})\. (\p{L}{3})\S* (\d{4})$/u.exec(cleanText(subtitle));
  const month = MONTHS.indexOf(match?.[2]?.toLowerCase() ?? "") + 1;
  return match && month > 0 ? `${Number(match[1])}.${month}.${match[3]}` : "";
}

/** Der Titel beginnt mit der Liga: "NLC Herren,\n Gruppe 1, Runde 1,\n Waidberg ZH - Horgen,\n 2:7". */
export function encountTitleParts(title: string | undefined): string[] {
  return cleanText(title).split(",").map((part) => part.trim());
}

function buildSwisstennisUrl(
  mytennisPath: string,
  encountId: number,
  year: string,
  type: ResultType,
): string {
  const path = type === "tableau" ? "tableau-ergebnisse" : "begegnungsergebnisse";
  return `https://www.mytennis.ch/de/${mytennisPath}/${path}?encounterId=${encountId}&year=${encodeURIComponent(year)}`;
}

export function mapEncountDetail(
  payload: unknown,
  encountId: number,
  year: string,
  resultType: ResultType,
  mytennisPath = "interclub",
): EncountDetailResponse {
  const raw = payload as RawEncounter;
  return {
    homeTeam: cleanText(raw.homeTeam?.name) || "–",
    awayTeam: cleanText(raw.awayTeam?.name) || "–",
    homeClubNb: toNumber(raw.homeTeam?.clubNumber),
    totalResult: `${toNumber(raw.homeTeam?.points)}:${toNumber(raw.awayTeam?.points)}`,
    date: formatEncountDate(raw.subtitle),
    liga: encountTitleParts(raw.title)[0] ?? "",
    // Auf-/Abstiegsspiele tragen -1.
    group: toNumber(raw.groupId) > 0 ? String(raw.groupId) : "",
    singles: (raw.singles ?? []).map(toEncountMatch),
    doubles: (raw.doubles ?? []).map(toEncountMatch),
    swisstennisUrl: buildSwisstennisUrl(mytennisPath, encountId, year, resultType),
    resultType,
    year,
  };
}
