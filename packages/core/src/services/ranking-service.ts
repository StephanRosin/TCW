/**
 * Klassierungsänderungen für die öffentliche Anzeige.
 *
 * Sortierung: primär nach neuer Klassierung (Klassierungsordnung), dann
 * neueste Änderung zuerst, dann Name – stabil und nachvollziehbar.
 */
import {
  cleanPlayerName,
  rankingOrder,
  safeExternalUrl,
  type RankingChange,
  type RankingChangesResponse,
} from "@tcw/shared";
import { sql } from "kysely";
import { sqliteNow, type TcwDb } from "../db/kysely.js";
import { currentSeason } from "./roster.js";

interface RankingChangeRow {
  id: number;
  player_name: string;
  myTennisID: string;
  old_klassierung: string;
  new_klassierung: string;
  changed_at: string;
  roster_name: string | null;
}

function compareRankingChanges(a: RankingChange, b: RankingChange): number {
  const [groupA, valueA] = rankingOrder(a.newKlassierung);
  const [groupB, valueB] = rankingOrder(b.newKlassierung);
  if (groupA !== groupB) return groupA - groupB;
  if (valueA !== valueB) return valueA - valueB;
  const byDate = b.changedAt.localeCompare(a.changedAt);
  if (byDate !== 0) return byDate;
  return a.playerName.localeCompare(b.playerName, "de", { sensitivity: "base" });
}

/** Spielraum, in dem Einträge noch zum selben Klassierungslauf zählen. */
const LATEST_RUN_WINDOW_DAYS = 30;

// Input grammar of SQLite's datetime(): date, optional time (fraction truncated), optional Z/±HH:MM.
// shortcut: bare times and Julian day numbers give null, 24:xx always rolls over to the next day; stored values are all 'YYYY-MM-DD HH:MM:SS', extend if that changes.
// Applied after trimming trailing ASCII whitespace, so no two whitespace runs can compete for the same characters (no backtracking blow-up).
const SQLITE_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[ \t\n\v\f\rT]*(?:(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?[ \t\n\v\f\r]*(?:[Zz]|([+-])(\d{2}):(\d{2}))?)?$/;
const ASCII_SPACE = " \t\n\v\f\r";

/** Drops trailing whitespace as SQLite does (ASCII only; leading whitespace stays invalid), without a regex. */
function trimEndAsciiSpace(value: string): string {
  let end = value.length;
  while (end > 0 && ASCII_SPACE.includes(value[end - 1]!)) end -= 1;
  return value.slice(0, end);
}
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/** JS twin of SQLite `datetime(value, '<shiftDays> days')`: UTC 'YYYY-MM-DD HH:MM:SS', null when unparseable. */
export function sqliteDatetime(value: string, shiftDays = 0): string | null {
  const match = SQLITE_DATETIME.exec(trimEndAsciiSpace(value));
  if (!match) return null;
  const [year, month, day, hour, minute, second, tzHour, tzMinute] = [1, 2, 3, 4, 5, 6, 8, 9].map((i) => Number(match[i] ?? 0)) as [
    number, number, number, number, number, number, number, number,
  ];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 24 || minute > 59 || second > 59) return null;
  if (tzHour > 14 || tzMinute > 59) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second);
  const sign = match[7] === "-" ? -1 : 1;
  const offset = sign * (tzHour * 60 + tzMinute) * MS_PER_MINUTE;
  return sqliteNow(new Date(date.getTime() - offset + shiftDays * MS_PER_DAY));
}

/** Newest first like `ORDER BY datetime(changed_at) DESC, id DESC`: unparseable dates (NULL) last. */
export function compareNewestFirst(
  a: { at: string | null; id: number },
  b: { at: string | null; id: number },
): number {
  if (a.at !== b.at) {
    if (a.at === null) return 1;
    if (b.at === null) return -1;
    return a.at < b.at ? 1 : -1;
  }
  return b.id - a.id;
}

export async function getRankingChanges(database: TcwDb): Promise<RankingChangesResponse> {
  // Öffentlich nur echte Klassierungsänderungen von TCW-Mitgliedern:
  //  - nur Mitglieder (Join übers Register per Profil-URL, is_tcw_member = 1),
  //  - nur echte Änderungen (alte Klassierung nicht leer → sonst war es ein
  //    erstmaliges Erfassen, keine Änderung),
  //  - nur der letzte Lauf: Swiss Tennis klassiert zweimal im Jahr neu, ältere
  //    Runden bleiben in der Tabelle, werden aber nicht mehr gezeigt,
  //  - je Spieler nur die neueste Änderung,
  //  - Name aus dem Kader der aktuellen Saison ("Vorname Nachname"), nicht der Importname.
  const season = await currentSeason(database);
  const visible: RankingChangeRow[] = await database
    .selectFrom("ranking_changes as rc")
    .innerJoin("player_registry as r", (join) =>
      join.onRef("r.profile_url", "=", "rc.myTennisID").on("r.is_tcw_member", "=", 1),
    )
    .select((eb) => [
      "rc.id", "rc.player_name", "rc.myTennisID", "rc.old_klassierung", "rc.new_klassierung", "rc.changed_at",
      eb.selectFrom("team_assignment as a")
        .innerJoin("person as p", "p.id", "a.person_id")
        .select("p.name")
        .whereRef("p.registry_id", "=", "r.id")
        .where("a.season", "=", season)
        .orderBy("p.id")
        .limit(1)
        .as("roster_name"),
    ])
    .where(sql<string>`trim(coalesce(${sql.ref("rc.old_klassierung")}, ''))`, "<>", "")
    // The old window query emitted its rows grouped by myTennisID; the final sort is not total, so keep that order.
    .orderBy("rc.myTennisID")
    .orderBy("rc.id")
    .orderBy("r.id")
    .execute();

  // datetime() runs in JS: PostgreSQL has no lenient text-to-timestamp parse that yields NULL like SQLite.
  const keyed = visible.map((row) => ({ row, id: row.id, at: sqliteDatetime(row.changed_at) }));
  const newestPerPlayer = new Map<string, (typeof keyed)[number]>();
  for (const entry of keyed) {
    const current = newestPerPlayer.get(entry.row.myTennisID);
    if (!current || compareNewestFirst(entry, current) < 0) newestPerPlayer.set(entry.row.myTennisID, entry);
  }
  const latest = keyed.reduce<string | null>((max, { at }) => (at !== null && (max === null || at > max) ? at : max), null);
  const cutoff = latest === null ? null : sqliteDatetime(latest, -LATEST_RUN_WINDOW_DAYS);
  const rows = [...newestPerPlayer.values()]
    .filter(({ at }) => at !== null && cutoff !== null && at >= cutoff)
    .map(({ row }) => row);

  const items: RankingChange[] = rows
    .map((row) => ({
      id: row.id,
      playerName: row.roster_name ?? cleanPlayerName(row.player_name),
      myTennisUrl: safeExternalUrl(row.myTennisID),
      oldKlassierung: row.old_klassierung,
      newKlassierung: row.new_klassierung,
      changedAt: row.changed_at,
    }))
    .sort(compareRankingChanges);

  return { items };
}
