/**
 * Check-In (Anwesenheitskontrolle) für die Waidcup-Adminseite.
 *
 * Listet je Tag alle Personen, die an dem Tag ein Match haben (bekannte Spieler),
 * mit Anwesend-Flag. Die Anwesenheit steht tagesbezogen in der Tabelle
 * `waidcup_checkin` (vorhandene Zeile = anwesend). Personen werden – wie beim
 * Bezahlt-Tracking – über den einheitlichen `waidcupPersonKey` verknüpft, damit
 * „bezahlt setzt heute automatisch anwesend" und die Order-of-Play-Anzeige exakt
 * dieselbe Person treffen.
 */
import {
  cleanPlayerName,
  waidcupPersonKey,
  type WaidcupCheckinPerson,
  type WaidcupCheckinResponse,
} from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../db/kysely.js";

const BYE = /^(bye|noch offen)$/i;

interface DayMatchRow {
  scheduled_time: string;
  court: string | null;
  player1_name: string;
  player1_name_2: string | null;
  player2_name: string;
  player2_name_2: string | null;
}

interface PersonAcc {
  key: string;
  name: string;
  /** Früheste Startzeit der Person an dem Tag. */
  time: string;
  /** Platz des frühesten Matches an dem Tag. */
  court: string;
}

function considerPlayer(
  persons: Map<string, PersonAcc>,
  rawName: string | null,
  time: string,
  court: string,
): void {
  if (!rawName) return;
  const clean = cleanPlayerName(rawName);
  if (clean === "" || BYE.test(clean)) return;
  const key = waidcupPersonKey(rawName);
  const existing = persons.get(key);
  if (!existing) {
    persons.set(key, { key, name: clean, time, court });
  } else if (time !== "" && (existing.time === "" || time < existing.time)) {
    existing.time = time;
    existing.court = court;
  }
}

/** Personen mit einem für `day` angesetzten Match (nur bekannte Spieler). */
export async function personsPlayingOn(database: TcwDb, tournamentId: number, day: string): Promise<Map<string, PersonAcc>> {
  const rows = (await database
    .selectFrom("tournament_matches")
    .select(["scheduled_time", "court", "player1_name", "player1_name_2", "player2_name", "player2_name_2"])
    .where("tournament_id", "=", tournamentId)
    .where("scheduled_date", "=", day)
    .where(sql<string>`trim(coalesce(player1_name, ''))`, "<>", "")
    .where(sql<string>`trim(coalesce(player2_name, ''))`, "<>", "")
    .orderBy("event_id")
    .orderBy("match_key")
    .execute()) as DayMatchRow[];
  const persons = new Map<string, PersonAcc>();
  for (const row of rows) {
    const court = row.court ?? "";
    considerPlayer(persons, row.player1_name, row.scheduled_time, court);
    considerPlayer(persons, row.player1_name_2, row.scheduled_time, court);
    considerPlayer(persons, row.player2_name, row.scheduled_time, court);
    considerPlayer(persons, row.player2_name_2, row.scheduled_time, court);
  }
  return persons;
}

/** person_keys, die an `day` als anwesend eingetragen sind. */
export async function readPresentPersonKeys(database: TcwDb, tournamentId: number, day: string): Promise<Set<string>> {
  const rows = await database
    .selectFrom("waidcup_checkin")
    .select("person_key")
    .where("tournament_id", "=", tournamentId)
    .where("day", "=", day)
    .orderBy("person_key")
    .execute();
  return new Set(rows.map((row) => row.person_key));
}

export async function getWaidcupCheckin(
  database: TcwDb,
  tournamentId: number,
  day: string,
): Promise<WaidcupCheckinResponse> {
  const persons = await personsPlayingOn(database, tournamentId, day);
  const present = await readPresentPersonKeys(database, tournamentId, day);
  const list: WaidcupCheckinPerson[] = [];
  let presentCount = 0;
  for (const person of persons.values()) {
    const isPresent = present.has(person.key);
    if (isPresent) presentCount += 1;
    list.push({
      personKey: person.key,
      name: person.name,
      matchTime: person.time,
      matchCourt: person.court,
      present: isPresent,
    });
  }
  list.sort((a, b) => a.matchTime.localeCompare(b.matchTime) || a.name.localeCompare(b.name));
  return { day, persons: list, presentCount, totalCount: list.length };
}

/**
 * Setzt/entfernt die Anwesenheit einer Person an einem Tag. `present=false`
 * löscht die Zeile (auch für bereits bezahlte Personen wieder abwählbar).
 */
export async function setWaidcupCheckin(
  database: TcwDb,
  tournamentId: number,
  personKey: string,
  day: string,
  present: boolean,
  at: string,
): Promise<void> {
  if (!present) {
    await database
      .deleteFrom("waidcup_checkin")
      .where("tournament_id", "=", tournamentId)
      .where("person_key", "=", personKey)
      .where("day", "=", day)
      .execute();
    return;
  }
  await database
    .insertInto("waidcup_checkin")
    .values({ tournament_id: tournamentId, person_key: personKey, day, checked_in_at: at })
    .onConflict((oc) =>
      oc.columns(["tournament_id", "person_key", "day"]).doUpdateSet((eb) => ({ checked_in_at: eb.ref("excluded.checked_in_at") })),
    )
    .execute();
}
