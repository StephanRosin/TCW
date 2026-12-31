/**
 * draw-results → Bracket-Grid.
 *
 * Die API nennt Zellen nur mit Position: Spalte 1 die Teams, danach je Begegnung eine Zelle mit
 * Sieger und Resultat. Der Sieger steht dort, das Resultat eine Zeile tiefer; die Verbindungslinien
 * ergeben sich aus den beiden Zulieferern in der Spalte davor.
 */
import { OWN_CLUB_NAME, type BracketCell, type BracketResponse } from "@tcw/shared";
import { cleanText, toNumber } from "./normalize.js";

interface RawLink {
  label?: string;
  searchParams?: string;
  linkPath?: string;
}
interface RawItem {
  position?: { column?: number; row?: number };
  team?: RawLink;
  score?: RawLink;
}

const EMPTY_CELL: BracketCell = {
  kind: "empty",
  text: "",
  isHome: false,
  isOwn: false,
  isPending: false,
  encountId: 0,
  resultType: "encount",
  borderBottom: false,
  borderRight: false,
};

function teamCell(team: RawLink | undefined): BracketCell {
  const label = cleanText(team?.label);
  const name = label.replace(/^\*/, "").trim();
  return {
    ...EMPTY_CELL,
    kind: "team",
    text: name,
    isHome: label.startsWith("*"),
    isOwn: name === OWN_CLUB_NAME,
    isPending: !/TeamId=\d/.test(team?.searchParams ?? ""),
    borderBottom: true,
  };
}

function scoreCell(score: RawLink): BracketCell {
  return {
    ...EMPTY_CELL,
    kind: "result",
    text: cleanText(score.label),
    encountId: toNumber(/EncountId=(\d+)/.exec(score.searchParams ?? "")?.[1]),
    resultType: score.linkPath === "tableau-results" ? "tableau" : "encount",
  };
}

export function mapDrawResults(payload: unknown): BracketResponse {
  const raw = payload as { results?: RawItem[] } | null;
  const items = (raw?.results ?? [])
    .map((item) => ({ ...item, col: toNumber(item.position?.column) - 1, row: toNumber(item.position?.row) - 1 }))
    .filter((item) => item.col >= 0 && item.row >= 0);
  if (items.length === 0) {
    return { rows: 0, cols: 0, grid: [] };
  }

  const cols = Math.max(...items.map((item) => item.col)) + 1;
  // Eine Zeile mehr: Das Resultat steht unter dem Sieger.
  const rows = Math.max(...items.map((item) => item.row + (item.score ? 1 : 0))) + 1;
  const grid: Array<Array<BracketCell | null>> = Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));
  for (const item of items) {
    grid[item.row]![item.col] = teamCell(item.team);
    if (item.score) grid[item.row + 1]![item.col] = scoreCell(item.score);
  }
  for (const item of items) {
    const feeders = items.filter((other) => other.col === item.col - 1).map((other) => other.row);
    const above = Math.max(...feeders.filter((row) => row < item.row));
    const below = Math.min(...feeders.filter((row) => row > item.row));
    if (!Number.isFinite(above) || !Number.isFinite(below)) continue;
    for (let row = above + 1; row <= below; row++) {
      grid[row]![item.col - 1] = { ...(grid[row]![item.col - 1] ?? EMPTY_CELL), borderRight: true };
    }
  }
  return { rows, cols, grid };
}
