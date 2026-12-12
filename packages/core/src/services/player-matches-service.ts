/**
 * Spielerzentrierte Matchhistorie (aktuelles Jahr) über alle Wettbewerbe.
 *
 * Datenquellen (alle öffentlich):
 *  - IC-Begegnungen aus der `matches`-Tabelle → Detail live via EncountResults.
 *  - TC-Begegnungen über den Team-Challenge-Results-Walk (listTeams → team).
 *  - Waidcup/Clubmeisterschaft aus den bereits gespeicherten `tournament_matches`.
 *
 * Schonend: pro Begegnung wird nur dann (erneut) geladen, wenn sie neu oder ihr
 * Resultat geändert ist (`encounter_detail_state`). Gegner-Profil-URLs werden
 * über das zentrale Spieler-Register (`player_registry`) aufgelöst; nur wenn
 * das Register noch nichts weiss, wird einmalig über die Namenssuche gesucht
 * und das Ergebnis (auch „nichts gefunden") ins Register geschrieben.
 */
import { sql } from "kysely";
import {
  OWN_CLUB_ID,
  cleanPlayerName,
  playerNameKey,
  safeExternalUrl,
  type EncountDetailResponse,
  type PlayerMatchView,
  type PlayerMatchParticipant,
  type PlayerSuggestion,
  type ResultType,
  type TickerMatch,
} from "@tcw/shared";
import type { AppConfig } from "../config.js";
import type { TcwDb } from "../db/kysely.js";
import { currentSeason, rosterOf } from "./roster.js";
import { createResultsService } from "./results-service.js";
import { INTERCLUB, TEAM_CHALLENGE } from "../integrations/swisstennis/competition.js";
import { registrationUrl } from "../integrations/swisstennis/tournament-urls.js";
import { chooseBestHit, searchPlayers } from "../integrations/mytennis/search.js";
import { likePattern, upsertPlayer, resolveUrlByNameKey, registryIdForKey } from "./player-registry.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface SyncOptions {
  /** Pause zwischen Swisstennis-Abrufen (Begegnungen, Namenssuche). */
  delayMs?: number;
  /** true = bereits importierte Begegnungen ignorieren und alles neu laden. */
  force?: boolean;
  /** Gegner-Profil-URLs über die Namenssuche auflösen (kostet API-Calls). */
  resolveUrls?: boolean;
  /** Obergrenze neuer Detail-Abrufe je Wettbewerb und Lauf (Schonung der API). */
  maxEncounters?: number;
  /** Obergrenze neuer Gegner-Namenssuchen je Lauf. */
  maxUrlLookups?: number;
  log?: (message: string) => void;
}

interface MatchRecord {
  matchUid: string;
  /** Saison der Partie, wenn sie nicht die des Imports ist (Turniere: aus dem Spieldatum). */
  season?: number;
  competitionCode: string;
  competitionLabel: string;
  discipline: "single" | "double";
  date: string;
  side1: string[];
  side2: string[];
  result: string;
  winnerSide: number;
  matchUrl: string | null;
}

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

/** Aktuelles Saison-Jahr = jüngstes Jahr in der Begegnungstabelle. */
async function currentYear(db: TcwDb): Promise<string> {
  const row = await db
    .selectFrom("matches")
    .select(sql<number | null>`max(cast(year as integer))`.as("y"))
    .executeTakeFirstOrThrow();
  return String(row.y ?? new Date().getFullYear());
}

/** "35+ NLC Herren (Grp 7)" → "35+ NLC" (ohne Gruppe/Geschlecht). */
function shortLiga(liga: string): string {
  return liga
    .replace(/\(grp[^)]*\)/gi, "")
    .replace(/\b(herren|damen|mixed|men|women)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Dreht Satzergebnisse um: "6:3 6:4" → "3:6 4:6". Lässt w.o./leer unberührt-gespiegelt. */
function flipScore(score: string): string {
  return score
    .split(/\s+/)
    .map((token) => {
      const match = /^(\d+):(\d+)$/.exec(token);
      return match ? `${match[2]}:${match[1]}` : token;
    })
    .join(" ");
}

/** Sortierschlüssel (ISO YYYY-MM-DD) aus "D.M.YYYY" oder ISO; sonst "". */
/** ISO-Datum (YYYY-MM-DD) → Schweizer Anzeige (D.M.YYYY, ohne führende Nullen) wie bei IC/TC. */
export function isoToSwissDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : value.trim();
}

export function toSortKey(date: string): string {
  const value = date.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  if (match) return `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
  return "";
}

function hashResult(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return String(hash);
}

// ---------------------------------------------------------------------------
// Extraktion einzelner Matches aus einer Begegnung
// ---------------------------------------------------------------------------

function extractEncounter(
  detail: EncountDetailResponse,
  encountId: number,
  competitionCode: string,
  fallbackLiga: string,
): MatchRecord[] {
  const liga = detail.liga || fallbackLiga;
  const label = competitionCode === "tc" ? "TC" : `IC ${shortLiga(liga)}`.trim();
  const records: MatchRecord[] = [];
  const groups: Array<{ discipline: "single" | "double"; matches: EncountDetailResponse["singles"] }> = [
    { discipline: "single", matches: detail.singles },
    { discipline: "double", matches: detail.doubles },
  ];
  for (const { discipline, matches } of groups) {
    for (const m of matches) {
      const played = m.score.trim() !== "" || m.homeWon !== null;
      if (!played) continue;
      let winnerSide = 0;
      if (m.homeWon === true) winnerSide = 1;
      else if (m.homeWon === false) winnerSide = 2;
      records.push({
        matchUid: `${competitionCode}:${encountId}:${discipline}:${m.position}`,
        competitionCode,
        competitionLabel: label,
        discipline,
        date: detail.date,
        side1: m.homeNames, // Heim = Seite 1 (Resultat aus Heimsicht)
        side2: m.awayNames,
        result: m.score,
        winnerSide,
        matchUrl: detail.swisstennisUrl || null,
      });
    }
  }
  return records;
}

// ---------------------------------------------------------------------------
// Persistenz
// ---------------------------------------------------------------------------

async function upsertRecords(db: TcwDb, year: string, records: MatchRecord[], now: string): Promise<void> {
  await db.transaction().execute(async (trx) => {
    // One statement per row: a batch with a repeated match_uid fails on PostgreSQL, SQLite let the last row win.
    for (const r of records) {
      // Anzeigename mit Klassierung erhalten; der Schlüssel ist klassierungsfrei.
      const s1 = r.side1.map((n) => n.trim());
      const s2 = r.side2.map((n) => n.trim());
      const row = {
        match_uid: r.matchUid,
        year: r.season ?? Number(year),
        competition_code: r.competitionCode,
        competition_label: r.competitionLabel,
        discipline: r.discipline,
        match_date: r.date,
        sort_key: toSortKey(r.date),
        s1p1_name: s1[0] ?? "",
        s1p1_key: s1[0] ? playerNameKey(s1[0]) : "",
        s1p2_name: s1[1] ?? "",
        s1p2_key: s1[1] ? playerNameKey(s1[1]) : "",
        s2p1_name: s2[0] ?? "",
        s2p1_key: s2[0] ? playerNameKey(s2[0]) : "",
        s2p2_name: s2[1] ?? "",
        s2p2_key: s2[1] ? playerNameKey(s2[1]) : "",
        result: r.result,
        winner_side: r.winnerSide,
        match_url: r.matchUrl,
        updated_at: now,
      };
      // INSERT OR REPLACE deleted the old row, so the columns not supplied fell back to NULL.
      const replaced = {
        ...row,
        s1p1_url: null,
        s1p2_url: null,
        s2p1_url: null,
        s2p2_url: null,
        s1p1_registry_id: null,
        s1p2_registry_id: null,
        s2p1_registry_id: null,
        s2p2_registry_id: null,
      };
      await trx
        .insertInto("player_matches")
        .values(row)
        .onConflict((oc) => oc.column("match_uid").doUpdateSet(replaced))
        .execute();
    }
  });
}

// ---------------------------------------------------------------------------
// Import: IC / TC-Begegnungen (inkrementell)
// ---------------------------------------------------------------------------

interface EncounterRef {
  encountId: number;
  result: string;
  liga: string;
  playoff: boolean;
}

async function importEncounters(
  db: TcwDb,
  config: AppConfig,
  competitionCode: "ic" | "tc",
  year: string,
  refs: EncounterRef[],
  opts: Required<Pick<SyncOptions, "delayMs" | "force">> & { maxEncounters: number; log: (m: string) => void },
): Promise<{ imported: number; failed: number }> {
  const service = createResultsService(config, competitionCode === "ic" ? INTERCLUB : TEAM_CHALLENGE);
  const now = new Date().toISOString();
  let imported = 0;
  let failed = 0;
  let fetched = 0;
  for (const ref of refs) {
    if (fetched >= opts.maxEncounters) {
      opts.log(`  ${competitionCode}: Limit ${opts.maxEncounters} erreicht, Rest folgt im nächsten Lauf`);
      break;
    }
    const hash = hashResult(ref.result);
    if (!opts.force && (await isEncounterUnchanged(db, competitionCode, ref.encountId, hash))) continue;
    fetched++;
    const outcome = await importEncounterDetail(service, db, { ref, competitionCode, year, hash, now, log: opts.log });
    if (outcome === "imported") imported++;
    if (outcome === "failed") failed++;
    await sleep(opts.delayMs);
  }
  return { imported, failed };
}

/** Liegt für diese Begegnung bereits derselbe Ergebnis-Hash vor? */
async function isEncounterUnchanged(
  db: TcwDb,
  competitionCode: "ic" | "tc",
  encountId: number,
  hash: string,
): Promise<boolean> {
  const state = await db
    .selectFrom("encounter_detail_state")
    .select("result_hash")
    .where("competition_code", "=", competitionCode)
    .where("encount_id", "=", encountId)
    .executeTakeFirst();
  return !!state && state.result_hash === hash;
}

/** Holt die Begegnungsdetails, speichert Waidberg-Matches und merkt den Hash.
 *  "imported": Waidberg-Matches gespeichert; "none": ohne Waidberg; "failed": Abruf oder Speichern scheiterte. */
async function importEncounterDetail(
  service: ReturnType<typeof createResultsService>,
  db: TcwDb,
  ctx: {
    ref: EncounterRef;
    competitionCode: "ic" | "tc";
    year: string;
    hash: string;
    now: string;
    log: (m: string) => void;
  },
): Promise<"imported" | "none" | "failed"> {
  const { ref, competitionCode, year, hash, now, log } = ctx;
  const type: ResultType = ref.playoff ? "tableau" : "encount";
  try {
    const detail = await service.getEncountDetail(ref.encountId, year, type);
    // Nur Begegnungen mit Waidberg-Beteiligung (Sicherheitsnetz).
    const involvesOwn = detail.homeClubNb === OWN_CLUB_ID || /waidberg/i.test(detail.awayTeam);
    if (involvesOwn) {
      const records = extractEncounter(detail, ref.encountId, competitionCode, ref.liga);
      await upsertRecords(db, year, records, now);
      log(`  ${competitionCode} ${ref.encountId}: ${records.length} Matches`);
    }
    await db
      .insertInto("encounter_detail_state")
      .values({ competition_code: competitionCode, encount_id: ref.encountId, result_hash: hash, imported_at: now })
      .onConflict((oc) => oc.columns(["competition_code", "encount_id"]).doUpdateSet({ result_hash: hash, imported_at: now }))
      .execute();
    return involvesOwn ? "imported" : "none";
  } catch (err) {
    log(`  ! ${competitionCode} ${ref.encountId}: ${(err as Error).message}`);
    return "failed";
  }
}

/** IC-Begegnungs-Referenzen aus der `matches`-Tabelle (nur mit Resultat). */
async function icRefs(db: TcwDb, year: string): Promise<EncounterRef[]> {
  const rows = await db
    .selectFrom("matches")
    .select(["encount_id", "result", "liga", "playoff"])
    .where("year", "=", year)
    .where("encount_id", ">", 0)
    .where(sql`trim(result)`, "<>", "")
    .orderBy("date")
    .orderBy("id")
    .execute();
  return rows.map((r) => ({ encountId: r.encount_id, result: r.result, liga: r.liga, playoff: r.playoff === 1 }));
}

/** TC-Begegnungs-Referenzen über den Team-Challenge-Results-Walk. */
async function tcRefs(config: AppConfig, year: string, delayMs: number, log: (m: string) => void): Promise<{ refs: EncounterRef[]; teams: number; failedTeams: number }> {
  const service = createResultsService(config, TEAM_CHALLENGE);
  const teams = await service.listTeams(year);
  const seen = new Map<number, EncounterRef>();
  let failedTeams = 0;
  for (const team of teams.items) {
    try {
      const result = await service.getTeamResults(team.teamId, year);
      for (const m of result.matches) {
        if (m.encountId > 0 && m.result.trim() !== "" && !seen.has(m.encountId)) {
          seen.set(m.encountId, { encountId: m.encountId, result: m.result, liga: result.liga, playoff: false });
        }
      }
    } catch (err) {
      // Ein Team darf die übrigen nicht aufhalten, zählt aber als Fehler im Bericht.
      failedTeams++;
      log(`  ! tc Team ${team.teamId}: ${(err as Error).message}`);
    }
    await sleep(delayMs);
  }
  return { refs: [...seen.values()], teams: teams.items.length, failedTeams };
}

// ---------------------------------------------------------------------------
// Import: Turniere (Waidcup / Clubmeisterschaft) aus der DB
// ---------------------------------------------------------------------------

function tournamentCode(name: string): { code: string; label: string } {
  if (/waidcup/i.test(name)) return { code: "waidcup", label: "Waidcup" };
  if (/clubmeister|^cm$/i.test(name)) return { code: "cm", label: "CM" };
  return { code: "tournament", label: name };
}

/**
 * Saison einer Turnierpartie, nie die Laufzeit des Imports: ein aktiv gebliebenes Vorjahresturnier soll
 * beim Saisonwechsel nicht in den neuen Ticker rutschen. Reihenfolge: eigenes Spieldatum → das Jahr der
 * terminierten Partien desselben Turniers → die schon gespeicherte Saison → undefined (Import-Jahr).
 * Die erste Ergebnissichtung taugt nicht: ein Nachimport kann im Folgejahr liegen.
 */
async function tournamentSeasons(
  db: TcwDb,
  rows: ReadonlyArray<{ tournament_id: number; scheduled_date: string | null }>,
): Promise<(r: { tournament_id: number; scheduled_date: string | null }, uid: string) => number | undefined> {
  const yearOf = (date: string | null): number | undefined => (/^\d{4}-/.test(date ?? "") ? Number(date!.slice(0, 4)) : undefined);
  const byTournament = new Map<number, number>();
  for (const r of rows) {
    const y = yearOf(r.scheduled_date);
    if (y !== undefined) byTournament.set(r.tournament_id, Math.min(byTournament.get(r.tournament_id) ?? y, y));
  }
  const stored = new Map(
    (await db.selectFrom("player_matches").select(["match_uid", "year"]).where(sql`lower(match_uid)`, "like", "tour:%").execute())
      .map((m) => [m.match_uid, Number(m.year)]),
  );
  return (r, uid) => yearOf(r.scheduled_date) ?? byTournament.get(r.tournament_id) ?? stored.get(uid);
}

export async function importTournaments(db: TcwDb, year: string, now: string): Promise<number> {
  // Alles entfernen, was dieser Import nicht mehr erzeugen wuerde: inaktive
  // Turniere (z. B. Testdaten), geloeschte Partien und - der praktisch
  // wichtigste Fall - Partien, deren `match_key` sich geaendert hat.
  //
  // Am 06.09.2026 traf das jede Gruppenpartie auf einmal: Die neue
  // Swisstennis-API liefert keine `rRMatchId` mehr, weshalb der Import auf
  // einen Namens-Hash umstellte. Die Zeilen unter dem alten Schluessel blieben
  // liegen und erschienen im Ticker ein zweites Mal.
  await db
    .deleteFrom("player_matches")
    .where(sql`lower(match_uid)`, "like", "tour:%")
    .where(({ exists, not, selectFrom }) =>
      not(
        exists(
          selectFrom("tournament_matches as tm")
            .innerJoin("tournaments as t", "t.swisstennis_tournament_id", "tm.tournament_id")
            .select(sql.lit(1).as("one"))
            .where(
              sql`'tour:' || cast(tm.tournament_id as text) || ':' || cast(tm.event_id as text) || ':' || tm.match_key`,
              "=",
              sql.ref("player_matches.match_uid"),
            )
            .where(sql`trim(tm.result)`, "<>", "")
            .where("t.active", "=", 1),
        ),
      ),
    )
    .execute();
  const rows = await db
    .selectFrom("tournament_matches as tm")
    .innerJoin("tournaments as t", "t.swisstennis_tournament_id", "tm.tournament_id")
    .select([
      "tm.tournament_id",
      "tm.event_id",
      "tm.match_key",
      "tm.player1_name",
      "tm.player1_name_2",
      "tm.player2_name",
      "tm.player2_name_2",
      "tm.result",
      "tm.winner_side",
      "tm.scheduled_date",
      "tm.result_seen_at",
      "t.name as tournament_name",
      "t.swisstennis_tournament_id as st_id",
    ])
    .where(sql`trim(tm.result)`, "<>", "")
    .where("t.active", "=", 1)
    .orderBy("tm.tournament_id").orderBy("tm.event_id").orderBy("tm.match_key")
    .execute();
  const seasons = await tournamentSeasons(db, rows);
  const records: MatchRecord[] = rows.map((r) => {
    const { code, label } = tournamentCode(String(r.tournament_name ?? ""));
    const side1 = [r.player1_name, r.player1_name_2].filter(Boolean).map(String);
    const side2 = [r.player2_name, r.player2_name_2].filter(Boolean).map(String);
    // Kein Termin (z. B. CM-Gruppenspiele)? Dann der Zeitpunkt, an dem wir das
    // Ergebnis zuerst gesehen haben (~ Spieltag). Anzeige im IC/TC-Format.
    const isoDate = String(r.scheduled_date ?? "") || String(r.result_seen_at ?? "").slice(0, 10);
    return {
      matchUid: `tour:${r.tournament_id}:${r.event_id}:${r.match_key}`,
      season: seasons(r, `tour:${r.tournament_id}:${r.event_id}:${r.match_key}`),
      competitionCode: code,
      competitionLabel: label,
      discipline: side1.length > 1 ? "double" : "single",
      date: isoToSwissDate(isoDate),
      side1,
      side2,
      result: String(r.result ?? ""),
      winnerSide: Number(r.winner_side ?? 0),
      matchUrl: registrationUrl(Number(r.st_id)),
    };
  });
  await upsertRecords(db, year, records, now);
  return records.length;
}

// ---------------------------------------------------------------------------
// Profil-URLs: eigene Spieler aus `players`, Gegner über die Namenssuche
// ---------------------------------------------------------------------------

const SLOTS = [
  ["s1p1_name", "s1p1_key", "s1p1_url"],
  ["s1p2_name", "s1p2_key", "s1p2_url"],
  ["s2p1_name", "s2p1_key", "s2p1_url"],
  ["s2p2_name", "s2p2_key", "s2p2_url"],
] as const;

/** Füllt leere Spieler-/Gegner-URL-Slots aus dem zentralen Register (ohne Netz). */
export async function syncOpponentUrlsFromRegistry(db: TcwDb): Promise<number> {
  let filled = 0;
  for (const [, keyCol, urlCol] of SLOTS) {
    const rows = await db
      .selectFrom("player_matches")
      .select(`${keyCol} as k`)
      .distinct()
      .where(keyCol, "<>", "")
      .where((eb) => eb.or([eb(urlCol, "is", null), eb(urlCol, "=", "")]))
      .orderBy("k")
      .execute();
    for (const { k } of rows) {
      const url = await resolveUrlByNameKey(db, k);
      if (!url) continue;
      await db
        .updateTable("player_matches")
        .set(urlCol, url)
        .where(keyCol, "=", k)
        .where((eb) => eb.or([eb(urlCol, "is", null), eb(urlCol, "=", "")]))
        .execute();
      filled++;
    }
  }
  return filled;
}

const REGISTRY_ID_SLOTS = [
  ["s1p1_key", "s1p1_registry_id"],
  ["s1p2_key", "s1p2_registry_id"],
  ["s2p1_key", "s2p1_registry_id"],
  ["s2p2_key", "s2p2_registry_id"],
] as const;

/** Setzt die weichen Slot-registry_id in player_matches aus dem Register (eindeutige Treffer). */
export async function syncPlayerMatchRegistryIds(db: TcwDb): Promise<number> {
  let filled = 0;
  for (const [keyCol, idCol] of REGISTRY_ID_SLOTS) {
    const rows = await db
      .selectFrom("player_matches")
      .select(`${keyCol} as k`)
      .distinct()
      .where(keyCol, "<>", "")
      .where(idCol, "is", null)
      .orderBy("k")
      .execute();
    for (const { k } of rows) {
      const id = await registryIdForKey(db, k);
      if (!id) continue;
      await db.updateTable("player_matches").set(idCol, id).where(keyCol, "=", k).where(idCol, "is", null).execute();
      filled++;
    }
  }
  return filled;
}

/** Löst fehlende Gegner-URLs übers Spieler-Register auf; Netzsuche nur für unbekannte Namen. */
async function resolveOpponentUrls(
  db: TcwDb,
  config: AppConfig,
  delayMs: number,
  maxLookups: number,
  log: (m: string) => void,
): Promise<number> {
  // 1) Was das Register schon kennt, ohne Netz auffüllen.
  let resolved = await syncOpponentUrlsFromRegistry(db);
  // 2) Verbleibende Lücken sammeln.
  const needed = new Map<string, string>(); // key → Anzeigename
  for (const [nameCol, keyCol, urlCol] of SLOTS) {
    // SQLite's order here was the hidden rowid; key then name is the closest stable order.
    const rows = await db
      .selectFrom("player_matches")
      .select([`${keyCol} as k`, `${nameCol} as n`])
      .distinct()
      .where(keyCol, "<>", "")
      .where((eb) => eb.or([eb(urlCol, "is", null), eb(urlCol, "=", "")]))
      .orderBy("k")
      .orderBy("n")
      .execute();
    for (const r of rows) if (!needed.has(r.k)) needed.set(r.k, r.n);
  }
  let lookups = 0;
  for (const [key, displayName] of needed) {
    // Schon im Register (in Schritt 1 aufgelöst, mehrdeutig, oder zuvor erfolglos gesucht) → nicht erneut suchen.
    const known = await db.selectFrom("player_registry").select("id").where("name_key", "=", key).limit(1).executeTakeFirst();
    if (known) continue;
    if (lookups >= maxLookups) {
      log(`  URL-Lookup-Limit ${maxLookups} erreicht, Rest folgt`);
      break;
    }
    lookups++;
    const url = await lookupUrl(displayName, config.swisstennisTimeoutMs);
    // Register-Zeile IMMER anlegen (auch ohne URL = name-only) → Negativ-Cache, kein erneutes Suchen.
    await upsertPlayer(db, { name: displayName, url });
    log(`  url ${displayName} → ${url ?? "—"}`);
    if (url) {
      await applyOpponentUrl(db, key, url);
      resolved++;
    }
    await sleep(delayMs);
  }
  return resolved;
}

/** Schreibt die gefundene Profil-URL in alle noch leeren Gegner-Slots des Keys. */
async function applyOpponentUrl(db: TcwDb, key: string, url: string): Promise<void> {
  for (const [, keyCol, urlCol] of SLOTS) {
    await db
      .updateTable("player_matches")
      .set(urlCol, url)
      .where(keyCol, "=", key)
      .where((eb) => eb.or([eb(urlCol, "is", null), eb(urlCol, "=", "")]))
      .execute();
  }
}

async function lookupUrl(name: string, timeoutMs: number): Promise<string | null> {
  const clean = cleanPlayerName(name);
  const tokens = clean.split(/\s+/).filter((t) => t !== "");
  if (tokens.length < 2) return null;
  const hits = await searchPlayers(clean, timeoutMs);
  const best = chooseBestHit(hits, tokens[0]!, tokens[tokens.length - 1]!);
  return best ? best.url : null;
}

// ---------------------------------------------------------------------------
// Öffentliche Sync-Funktion
// ---------------------------------------------------------------------------

/** Was ein Lauf geschafft hat; failed > 0 heisst Teilerfolg (die übrigen Daten sind trotzdem gespeichert). */
export interface PlayerMatchesReport {
  ic: { imported: number; failed: number };
  tc: { teams: number; failedTeams: number; imported: number; failed: number };
  tournaments: number;
}

/** Fehler über alle Quellen; > 0 bei Teilerfolg. */
export const syncFailures = (r: PlayerMatchesReport): number => r.ic.failed + r.tc.failedTeams + r.tc.failed;

export async function syncPlayerMatches(db: TcwDb, config: AppConfig, opts: SyncOptions = {}): Promise<PlayerMatchesReport> {
  const delayMs = opts.delayMs ?? 4000;
  const force = opts.force ?? false;
  const resolveUrls = opts.resolveUrls ?? true;
  const maxEncounters = opts.maxEncounters ?? Number.POSITIVE_INFINITY;
  const maxUrlLookups = opts.maxUrlLookups ?? Number.POSITIVE_INFINITY;
  const log = opts.log ?? (() => {});
  const year = await currentYear(db);
  const now = new Date().toISOString();

  log(`Sync Spielermatches ${year} (delay ${delayMs}ms, force=${force})`);

  const ic = await importEncounters(db, config, "ic", year, await icRefs(db, year), { delayMs, force, maxEncounters, log });
  log(`IC: ${ic.imported} Begegnungen importiert, ${ic.failed} fehlgeschlagen`);

  const tcReferences = await tcRefs(config, year, delayMs, log);
  const tc = await importEncounters(db, config, "tc", year, tcReferences.refs, { delayMs, force, maxEncounters, log });
  log(`TC: ${tc.imported} Begegnungen importiert, ${tc.failed} fehlgeschlagen (${tcReferences.refs.length} bekannt; Teams ${tcReferences.teams}, davon ${tcReferences.failedTeams} nicht lesbar)`);

  const tour = await importTournaments(db, year, now);
  log(`Turniere: ${tour} Matches`);

  const ownUrls = await syncOpponentUrlsFromRegistry(db);
  log(`Eigene/bekannte URLs aus dem Register befüllt: ${ownUrls}`);
  if (resolveUrls) {
    const urls = await resolveOpponentUrls(db, config, delayMs, maxUrlLookups, log);
    log(`Gegner-URLs aufgelöst: ${urls}`);
  }
  const registryIds = await syncPlayerMatchRegistryIds(db);
  log(`Register-IDs aufgelöst: ${registryIds}`);
  log("Sync fertig.");
  return { ic, tc: { teams: tcReferences.teams, failedTeams: tcReferences.failedTeams, ...tc }, tournaments: tour };
}

// ---------------------------------------------------------------------------
// Read: Vorschläge + Matchliste
// ---------------------------------------------------------------------------

/** Autocomplete: erfasste Vereinsspieler, deren Name `q` enthält (ab 3 Zeichen). */
export async function suggestPlayers(db: TcwDb, q: string, limit = 10): Promise<PlayerSuggestion[]> {
  const query = q.trim();
  if (query.length < 3) return [];
  // Kader der aktuellen Saison; Klassierung + Profil-URL kommen aus dem zentralen Register.
  const pattern = likePattern(`%${query}%`);
  const rows = await rosterOf(db, await currentSeason(db))
    .leftJoin("player_registry as r", "r.id", "p.registry_id")
    .select(["p.name as name", "r.klassierung as klassierung", "r.profile_url as profile_url"])
    .where(sql`lower(p.name)`, "like", sql`lower(${pattern})`)
    .orderBy("p.name")
    .orderBy("p.id")
    .execute();
  const byKey = new Map<string, PlayerSuggestion>();
  for (const r of rows) {
    const key = playerNameKey(r.name);
    if (byKey.has(key)) continue;
    byKey.set(key, {
      name: r.name,
      key,
      klassierung: r.klassierung ?? "",
      url: safeExternalUrl(r.profile_url) || null,
    });
    if (byKey.size >= limit) break;
  }
  return [...byKey.values()];
}

interface PlayerMatchRow {
  competition_code: string;
  competition_label: string;
  discipline: "single" | "double";
  match_date: string;
  s1p1_name: string; s1p1_key: string; s1p1_url: string | null;
  s1p2_name: string; s1p2_key: string; s1p2_url: string | null;
  s2p1_name: string; s2p1_key: string; s2p1_url: string | null;
  s2p2_name: string; s2p2_key: string; s2p2_url: string | null;
  result: string;
  winner_side: number;
  match_url: string | null;
}

/** Alle Matches des aktuellen Jahres für den Spieler mit dem Namens-Schlüssel `key`. */
export async function getPlayerMatches(db: TcwDb, key: string): Promise<PlayerMatchView[]> {
  const year = await currentYear(db);
  const rows = await db
    .selectFrom("player_matches")
    .selectAll()
    .where("year", "=", Number(year))
    .where((eb) => eb.or([eb("s1p1_key", "=", key), eb("s1p2_key", "=", key), eb("s2p1_key", "=", key), eb("s2p2_key", "=", key)]))
    .orderBy("sort_key", "desc")
    .orderBy("match_uid", "desc")
    .$castTo<PlayerMatchRow>()
    .execute();

  return rows.map((row) => {
    const playerSide = row.s1p1_key === key || row.s1p2_key === key ? 1 : 2;
    const own = playerSide === 1
      ? [{ name: row.s1p1_name, key: row.s1p1_key, url: row.s1p1_url }, { name: row.s1p2_name, key: row.s1p2_key, url: row.s1p2_url }]
      : [{ name: row.s2p1_name, key: row.s2p1_key, url: row.s2p1_url }, { name: row.s2p2_name, key: row.s2p2_key, url: row.s2p2_url }];
    const opp = playerSide === 1
      ? [{ name: row.s2p1_name, url: row.s2p1_url }, { name: row.s2p2_name, url: row.s2p2_url }]
      : [{ name: row.s1p1_name, url: row.s1p1_url }, { name: row.s1p2_name, url: row.s1p2_url }];

    const playerSlot = own.find((p) => p.key === key) ?? own[0]!;
    const partnerSlot = own.find((p) => p.key !== key && p.name !== "");
    const player: PlayerMatchParticipant = { name: playerSlot.name, url: playerSlot.url };
    const partner: PlayerMatchParticipant | null = partnerSlot ? { name: partnerSlot.name, url: partnerSlot.url } : null;
    const opponents: PlayerMatchParticipant[] = opp.filter((o) => o.name !== "").map((o) => ({ name: o.name, url: o.url }));

    return {
      competition: row.competition_label,
      competitionCode: row.competition_code,
      discipline: row.discipline,
      date: row.match_date,
      player,
      partner,
      opponents,
      result: playerSide === 2 ? flipScore(row.result) : row.result,
      won: row.winner_side === 0 ? null : row.winner_side === playerSide,
      matchUrl: row.match_url,
    };
  });
}

/**
 * Die zuletzt gespielten Matches clubweit (Ergebnis-Ticker), neueste zuerst.
 * Ohne `limit` werden ALLE Matches des Jahres geliefert (SQLite `LIMIT -1` =
 * unbegrenzt); die Web-Ansicht blättert client-seitig in 30er-Schritten.
 */
export async function getTickerMatches(db: TcwDb, limit?: number): Promise<TickerMatch[]> {
  const year = await currentYear(db);
  // Ohne Namen (z. B. namenlose Walkover) ist ein Eintrag im Ticker wertlos.
  let query = db
    .selectFrom("player_matches")
    .selectAll()
    .where("year", "=", Number(year))
    .where("s1p1_name", "<>", "")
    .where("s2p1_name", "<>", "")
    .orderBy("sort_key", "desc")
    .orderBy("updated_at", "desc")
    .orderBy("match_uid", "desc")
    .$castTo<PlayerMatchRow & { match_uid: string }>();
  // SQLite's LIMIT -1 meant "no limit"; PostgreSQL rejects a negative limit.
  if (limit !== undefined && limit >= 0) query = query.limit(limit);
  const rows = await query.execute();

  const side = (
    first: string,
    firstUrl: string | null,
    second: string,
    secondUrl: string | null,
  ): PlayerMatchParticipant[] =>
    [
      { name: first, url: firstUrl },
      { name: second, url: secondUrl },
    ].filter((player) => player.name.trim() !== "");

  return rows.map((row) => ({
    date: row.match_date,
    competitionCode: row.competition_code,
    competition: row.competition_label,
    discipline: row.discipline,
    side1: side(row.s1p1_name, row.s1p1_url, row.s1p2_name, row.s1p2_url),
    side2: side(row.s2p1_name, row.s2p1_url, row.s2p2_name, row.s2p2_url),
    result: row.result,
    winnerSide: row.winner_side,
    matchUrl: row.match_url,
  }));
}
