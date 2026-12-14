import type { AgendaEvent } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { buildDateLabel } from "../integrations/tcw-agenda/agenda-source.js";
import { currentSeason } from "./roster.js";

interface Preview {
  start: string;
  end: string;
  title: string;
  info: string;
  supplement?: string;
  aliases: string[];
}

function normalized(text: string): string {
  return text.toLowerCase().replaceAll(/[^a-z0-9äöü]/g, "");
}

function sameEvent(entry: Preview, start: string, title: string): boolean {
  // Fairgate kann Termine verschieben oder anders benennen. Mehrere Feriencamps im
  // selben Monat sind eigene Anlässe, daher nur innerhalb derselben Woche abgleichen.
  const offset = Math.abs(Date.parse(entry.start.slice(0, 10)) - Date.parse(start.slice(0, 10)));
  const week = 7 * 24 * 60 * 60 * 1000;
  return offset < week && entry.aliases.some((alias) => normalized(title).includes(normalized(alias)));
}

function valid(entry: Preview, year: number): boolean {
  return typeof entry?.start === "string" && entry.start.startsWith(`${year}-`)
    && typeof entry.end === "string" && entry.end.startsWith(`${year}-`) && entry.start <= entry.end
    && Number.isFinite(Date.parse(entry.start)) && Number.isFinite(Date.parse(entry.end))
    && typeof entry.title === "string" && typeof entry.info === "string"
    && (entry.supplement === undefined || typeof entry.supplement === "string")
    && Array.isArray(entry.aliases) && entry.aliases.every((name) => typeof name === "string" && normalized(name));
}

interface DatedEvent {
  start: string;
  event: AgendaEvent;
}

/** Nur beim Lesen ergänzen. Der Import ersetzt weiterhin ausschliesslich die Live-Daten. */
export async function includePreview(database: TcwDb, live: DatedEvent[], now: string): Promise<AgendaEvent[]> {
  const year = await currentSeason(database);
  const key = `agenda_preview_${year}`;
  const row = await database.selectFrom("settings").select("value").where("key", "=", key).executeTakeFirst();
  if (!row) return live.map((item) => item.event);
  const entries: Preview[] = JSON.parse(row.value);
  if (!Array.isArray(entries) || !entries.every((entry) => valid(entry, year))) {
    throw new Error(`Ungültige Agenda-Vorschau in spielbetrieb.settings: ${key}`);
  }

  // Auch bereits beendete Live-Anlässe abgleichen, damit die Vorschau nach dem
  // offiziellen Ende nicht wieder auftaucht. Opening, Waidcup und Closing markieren
  // zusammen das veröffentlichte Jahresprogramm.
  const published = await database.selectFrom("agenda_events").select(["start_date", "title"])
    .where("start_date", ">=", `${year}-01-01`).where("start_date", "<", `${year + 1}-01-01`).execute();
  const titles = published.map(({ title }) => normalized(title));
  if (titles.some((title) => /opening|saisoneröffnung/.test(title))
    && titles.some((title) => title.includes("waidcup"))
    && titles.some((title) => /closing|einwinterung/.test(title))) {
    return live.map((item) => item.event);
  }
  const events = [...live];
  for (const entry of entries) {
    if (entry.end < now) continue;
    if (entry.supplement) {
      const match = live.find(({ start, event }) => entry.start === start && sameEvent(entry, start, event.title));
      if (match) match.event = { ...match.event, supplement: entry.supplement };
    }
    if (published.some(({ start_date, title }) => sameEvent(entry, start_date, title))) continue;
    events.push({
      start: entry.start,
      event: {
        provisional: true,
        dateLabel: buildDateLabel(entry.start, entry.end, entry.start.endsWith("00:00:00")),
        title: entry.title,
        registrationLabel: entry.info,
        category: "",
        detailUrl: "",
      },
    });
  }
  return events.sort((a, b) => a.start.localeCompare(b.start)).map((item) => item.event);
}
