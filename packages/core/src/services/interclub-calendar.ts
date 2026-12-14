import type { InterclubCalendar, InterclubDate, InterclubPhase } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { currentSeason } from "./roster.js";

function validDay(value: string, year: number): boolean {
  if (typeof value !== "string" || !value.startsWith(`${year}-`)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function validDate(entry: InterclubDate, year: number): boolean {
  return Number.isInteger(entry?.number) && entry.number > 0 && validDay(entry.date, year)
    && (entry.end === undefined || (validDay(entry.end, year) && entry.end > entry.date))
    && (entry.note === undefined || typeof entry.note === "string");
}

function validPhase(phase: InterclubPhase, year: number): boolean {
  return typeof phase?.name === "string" && Array.isArray(phase.dates) && phase.dates.length > 0
    && phase.dates.every((date) => validDate(date, year))
    && (phase.deadline === undefined || typeof phase.deadline === "boolean")
    && (phase.note === undefined || typeof phase.note === "string");
}

export async function getInterclubCalendar(database: TcwDb): Promise<InterclubCalendar | undefined> {
  const year = await currentSeason(database);
  const key = `interclub_calendar_${year}`;
  const row = await database.selectFrom("settings").select("value").where("key", "=", key).executeTakeFirst();
  if (!row) return undefined;

  const calendar: InterclubCalendar = JSON.parse(row.value);
  if (calendar?.year !== year || !Array.isArray(calendar.leagues) || !calendar.leagues.length ||
    !calendar.leagues.every((group) => typeof group?.league === "string" && Array.isArray(group.phases)
      && group.phases.length && group.phases.every((phase) => validPhase(phase, year)))) {
    throw new Error(`Ungültige Interclub-Spieldaten in spielbetrieb.settings: ${key}`);
  }
  return calendar;
}
