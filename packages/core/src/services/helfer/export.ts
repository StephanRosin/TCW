/**
 * CSV export of an event's registrations (C7f) for planners who work in Excel. Semicolons and a UTF-8
 * BOM, as Excel in de-CH expects. Every cell is quoted, so a comma or tab inside stays in the cell whatever
 * separator the program picks. Cells that start (after optional whitespace) with = + - @, their full-width
 * forms, or a tab/CR/LF get a leading apostrophe, so text typed by a member never runs as a formula (OWASP).
 */
import type { TcwDb } from "../../db/kysely.js";
import { eventRegistrations } from "./manage.js";

const STATUS_TEXT: Record<string, string> = {
  registered: "eingetragen", waitlisted: "Reserve", cancelled: "abgemeldet", completed: "erledigt", not_needed: "nicht gebraucht", no_show: "nicht erschienen",
};

const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;

export function csvCell(value: string | number | null): string {
  let s = value === null ? "" : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

/** ASCII-only filename for Content-Disposition: "anmeldungen-2026-herbst-arbeitstag.csv". */
export function registrationsCsvFilename(eventName: string, season: number, eventId: number): string {
  const slug = eventName.toLowerCase()
    .replaceAll("ä", "ae").replaceAll("ö", "oe").replaceAll("ü", "ue").replaceAll("ß", "ss")
    .normalize("NFKD").replaceAll(/[\u0300-\u036f]/g, "")
    .replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "").slice(0, 60);
  return `anmeldungen-${season}-${slug || `anlass-${eventId}`}.csv`;
}

export async function registrationsCsv(db: TcwDb, eventId: number): Promise<string> {
  const rows = await eventRegistrations(db, eventId);
  const ids = [...new Set(rows.map((r) => r.personId))];
  // One address per person: a confirmed one first.
  const emails = new Map<number, string>();
  if (ids.length > 0) {
    const all = await db.selectFrom("person_email").select(["person_id", "email"]).where("person_id", "in", ids)
      .orderBy("person_id").orderBy("verified_at", (o) => o.asc().nullsLast()).orderBy("email").execute();
    for (const e of all) if (!emails.has(e.person_id)) emails.set(e.person_id, e.email);
  }
  const head = ["Name", "E-Mail", "Team", "Tag", "Schicht", "Aufgabe", "Verfügbarkeit", "Status", "Reserveplatz", "Notiz"];
  const lines = rows.map((r) => [r.name, emails.get(r.personId) ?? null, r.team, r.day, r.shift, r.task, r.availability,
    STATUS_TEXT[r.status] ?? r.status, r.waitlistPosition, r.note].map(csvCell).join(";"));
  return `\uFEFF${[head.map(csvCell).join(";"), ...lines].join("\r\n")}\r\n`;
}
