/**
 * Bezahlt-Tracking für die Waidcup-Adminseite.
 *
 * Zählt nur Personen, die TATSÄCHLICH in einer Konkurrenz stehen – d. h. im
 * Tableau (bracket_json), im Round-robin-Pool (pools_json) oder in den Matches
 * auftauchen. Damit fallen automatisch weg: abgesagte Konkurrenzen (haben keine
 * dieser Daten) und rein Angemeldete, die nicht ausgelost wurden. Betrag:
 *   - Einzel (MS/WS):  CHF 60 pro Person
 *   - Mixed  (DM):     CHF 25 pro Person – aber nur CHF 15, wenn die Person
 *                      auch Einzel spielt.
 * Das „bezahlt/storniert"-Flag wird in der separaten Tabelle waidcup_payments
 * gepflegt (überlebt Importe). Personen und Matches werden einheitlich über den
 * normalisierten Namens-Schlüssel (playerNameKey) verknüpft.
 */
import {
  cleanPlayerName,
  playerNameKey,
  type PoolStanding,
  type TournamentBracket,
  type WaidcupPaymentPerson,
  type WaidcupPaymentStatus,
  type WaidcupPaymentsResponse,
} from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../db/kysely.js";
import { setWaidcupCheckin } from "./waidcup-checkin-service.js";

const BYE = /^(bye|noch offen)$/i;

const SINGLES = new Set(["MS", "WS"]);
const MIXED = new Set(["DM"]);
const COST_SINGLES = 60;
const COST_MIXED = 25;
const COST_MIXED_WITH_SINGLES = 15;

interface MatchNameRow {
  scheduled_date: string;
  scheduled_time: string;
  player1_name: string;
  player1_name_2: string | null;
  player2_name: string;
  player2_name_2: string | null;
}

interface PersonAcc {
  name: string;
  nameKey: string;
  disciplines: Set<string>;
}

interface FirstMatch {
  date: string;
  time: string;
}

function personKeyFor(name: string): string {
  return `name:${playerNameKey(name)}`;
}

/** Frühestes terminiertes Match je Spieler-Namens-Schlüssel. */
async function firstMatchByPlayer(database: TcwDb, tournamentId: number): Promise<Map<string, FirstMatch>> {
  const rows = (await database
    .selectFrom("tournament_matches")
    .select(["scheduled_date", "scheduled_time", "player1_name", "player1_name_2", "player2_name", "player2_name_2"])
    .where("tournament_id", "=", tournamentId)
    .where(sql<string>`trim(coalesce(scheduled_date, ''))`, "<>", "")
    .where(sql<string>`trim(coalesce(scheduled_time, ''))`, "<>", "")
    .orderBy("event_id")
    .orderBy("match_key")
    .execute()) as MatchNameRow[];
  const map = new Map<string, FirstMatch>();
  const consider = (name: string | null, date: string, time: string): void => {
    if (!name || name.trim() === "") return;
    const key = playerNameKey(name);
    const current = map.get(key);
    if (!current || date < current.date || (date === current.date && time < current.time)) {
      map.set(key, { date, time });
    }
  };
  for (const row of rows) {
    consider(row.player1_name, row.scheduled_date, row.scheduled_time);
    consider(row.player1_name_2, row.scheduled_date, row.scheduled_time);
    consider(row.player2_name, row.scheduled_date, row.scheduled_time);
    consider(row.player2_name_2, row.scheduled_date, row.scheduled_time);
  }
  return map;
}

/**
 * Sammelt je Person die Disziplinen, in denen sie tatsächlich spielt, aus den
 * Matches, dem Tableau (bracket_json) und den Round-robin-Pools (pools_json).
 * Rein Angemeldete ohne Auslosung und abgesagte Konkurrenzen tauchen hier nicht
 * auf. Verknüpfung über den Namens-Schlüssel.
 */
function addPlayer(persons: Map<string, PersonAcc>, rawName: string, discipline: string): void {
  const clean = cleanPlayerName(rawName);
  if (clean === "" || BYE.test(clean)) return;
  const key = personKeyFor(clean);
  let person = persons.get(key);
  if (!person) {
    person = { name: clean, nameKey: playerNameKey(rawName), disciplines: new Set() };
    persons.set(key, person);
  }
  if (discipline !== "") person.disciplines.add(discipline);
}

async function disciplinesByEvent(database: TcwDb, tournamentId: number): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  const rows = await database
    .selectFrom("tournament_events")
    .select(["event_id", "discipline"])
    .where("tournament_id", "=", tournamentId)
    .execute();
  for (const row of rows) map.set(row.event_id, row.discipline);
  return map;
}

interface MatchPlayersRow {
  event_id: number;
  player1_name: string;
  player1_name_2: string | null;
  player2_name: string;
  player2_name_2: string | null;
}

async function collectFromMatches(
  database: TcwDb,
  tournamentId: number,
  disciplineOfEvent: Map<number, string>,
  persons: Map<string, PersonAcc>,
): Promise<void> {
  const matches: MatchPlayersRow[] = await database
    .selectFrom("tournament_matches")
    .select(["event_id", "player1_name", "player1_name_2", "player2_name", "player2_name_2"])
    .where("tournament_id", "=", tournamentId)
    .orderBy("event_id")
    .orderBy("match_key")
    .execute();
  for (const match of matches) {
    const discipline = disciplineOfEvent.get(match.event_id) ?? "";
    for (const name of [match.player1_name, match.player1_name_2, match.player2_name, match.player2_name_2]) {
      if (name) addPlayer(persons, name, discipline);
    }
  }
}

function collectFromBracket(bracketJson: string, discipline: string, persons: Map<string, PersonAcc>): void {
  const bracket = JSON.parse(bracketJson) as TournamentBracket;
  for (const round of bracket.rounds) {
    for (const match of round.matches) {
      for (const name of [...match.side1Names, ...match.side2Names]) addPlayer(persons, name, discipline);
    }
  }
}

function collectFromPools(poolsJson: string, discipline: string, persons: Map<string, PersonAcc>): void {
  const pools = JSON.parse(poolsJson) as PoolStanding[];
  for (const pool of pools) {
    for (const row of pool.rows) {
      for (const name of row.names) addPlayer(persons, name, discipline);
    }
  }
}

async function collectFromExtras(
  database: TcwDb,
  tournamentId: number,
  disciplineOfEvent: Map<number, string>,
  persons: Map<string, PersonAcc>,
): Promise<void> {
  const extras = await database
    .selectFrom("tournament_event_extras")
    .select(["event_id", "bracket_json", "pools_json"])
    .where("tournament_id", "=", tournamentId)
    .orderBy("event_id")
    .execute();
  for (const extra of extras) {
    const discipline = disciplineOfEvent.get(extra.event_id) ?? "";
    if (extra.bracket_json) collectFromBracket(extra.bracket_json, discipline, persons);
    if (extra.pools_json && extra.pools_json !== "[]") collectFromPools(extra.pools_json, discipline, persons);
  }
}

async function collectPersons(database: TcwDb, tournamentId: number): Promise<Map<string, PersonAcc>> {
  const disciplineOfEvent = await disciplinesByEvent(database, tournamentId);
  const persons = new Map<string, PersonAcc>();
  await collectFromMatches(database, tournamentId, disciplineOfEvent, persons);
  await collectFromExtras(database, tournamentId, disciplineOfEvent, persons);
  return persons;
}

function costFor(playsSingles: boolean, playsMixed: boolean): number {
  const singles = playsSingles ? COST_SINGLES : 0;
  let mixed = 0;
  if (playsMixed) mixed = playsSingles ? COST_MIXED_WITH_SINGLES : COST_MIXED;
  return singles + mixed;
}

export async function getWaidcupPayments(database: TcwDb, tournamentId: number): Promise<WaidcupPaymentsResponse> {
  const persons = await collectPersons(database, tournamentId);
  const firstMatch = await firstMatchByPlayer(database, tournamentId);
  const statusRows = await database
    .selectFrom("waidcup_payments")
    .select(["person_key", "status"])
    .where("tournament_id", "=", tournamentId)
    .execute();
  const statusByKey = new Map<string, WaidcupPaymentStatus>();
  for (const row of statusRows) {
    if (row.status === "paid" || row.status === "cancelled") statusByKey.set(row.person_key, row.status);
  }

  const list: WaidcupPaymentPerson[] = [];
  let totalOpen = 0;
  let totalPaid = 0;
  let totalCancelled = 0;
  for (const [key, person] of persons) {
    const playsSingles = [...person.disciplines].some((discipline) => SINGLES.has(discipline));
    const playsMixed = [...person.disciplines].some((discipline) => MIXED.has(discipline));
    const cost = costFor(playsSingles, playsMixed);
    const status = statusByKey.get(key) ?? "open";
    if (status === "paid") totalPaid += cost;
    else if (status === "cancelled") totalCancelled += cost;
    else totalOpen += cost;
    const match = firstMatch.get(person.nameKey);
    list.push({
      personKey: key,
      name: person.name,
      disciplines: [...person.disciplines].sort((a, b) => a.localeCompare(b)),
      playsSingles,
      playsMixed,
      cost,
      firstMatchDate: match?.date ?? "",
      firstMatchTime: match?.time ?? "",
      status,
    });
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return { persons: list, totalOpen, totalPaid, totalCancelled };
}

/**
 * Setzt den Zahlungsstatus einer Person. „open" entfernt die Zeile (Standard),
 * „paid"/„cancelled" legen sie an bzw. aktualisieren sie. Beide gelten als
 * abgeschlossen und fallen aus dem Offen-Betrag.
 */
export async function setWaidcupPayment(
  database: TcwDb,
  tournamentId: number,
  personKey: string,
  status: WaidcupPaymentStatus,
  at: string,
): Promise<void> {
  if (status === "open") {
    await database
      .deleteFrom("waidcup_payments")
      .where("tournament_id", "=", tournamentId)
      .where("person_key", "=", personKey)
      .execute();
    return;
  }
  await database
    .insertInto("waidcup_payments")
    .values({ tournament_id: tournamentId, person_key: personKey, paid: status === "paid" ? 1 : 0, paid_at: at, status })
    .onConflict((oc) =>
      oc.columns(["tournament_id", "person_key"]).doUpdateSet((eb) => ({
        paid: eb.ref("excluded.paid"),
        paid_at: eb.ref("excluded.paid_at"),
        status: eb.ref("excluded.status"),
      })),
    )
    .execute();
}

export interface WaidcupDeskState {
  status: WaidcupPaymentStatus;
  present: boolean;
}

/**
 * Rückgängig am Empfang: setzt Zahlung und heutige Anwesenheit einer Person auf `restore`, aber nur, wenn
 * beides noch genau `expected` ist (der Stand direkt nach der rückgängig zu machenden Aktion). Sonst hat
 * inzwischen jemand anders etwas geändert: nichts wird geschrieben, Ergebnis false. Beides oder keines.
 */
export function revertWaidcupDesk(
  database: TcwDb,
  tournamentId: number,
  personKey: string,
  day: string,
  expected: WaidcupDeskState,
  restore: WaidcupDeskState,
  at: string,
): Promise<boolean> {
  const lockKey = `waidcup-desk:${tournamentId}:${personKey}`;
  return database.transaction().execute(async (trx) => {
    // Fehlende Zeilen lassen sich nicht sperren: eine Sperre pro Person reiht zwei Rückgängig hintereinander.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
    const payment = await trx.selectFrom("waidcup_payments").select("status")
      .where("tournament_id", "=", tournamentId).where("person_key", "=", personKey).executeTakeFirst();
    const checkin = await trx.selectFrom("waidcup_checkin").select("person_key")
      .where("tournament_id", "=", tournamentId).where("person_key", "=", personKey).where("day", "=", day).executeTakeFirst();
    const status: WaidcupPaymentStatus = payment?.status === "paid" || payment?.status === "cancelled" ? payment.status : "open";
    if (status !== expected.status || (checkin !== undefined) !== expected.present) return false;
    if (status !== restore.status) await setWaidcupPayment(trx, tournamentId, personKey, restore.status, at);
    if (expected.present !== restore.present) await setWaidcupCheckin(trx, tournamentId, personKey, day, restore.present, at);
    return true;
  });
}
