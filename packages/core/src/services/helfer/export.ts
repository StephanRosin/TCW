/**
 * CSV export of an event's registrations (C7f) for planners who work in Excel. Semicolons and a UTF-8
 * BOM, as Excel in de-CH expects. Cells that start with = + - @ (or a tab/CR) get a leading apostrophe,
 * so a name or note typed by a member never runs as a formula.
 */
import type { TcwDb } from "../../db/kysely.js";
import { eventRegistrations } from "./manage.js";

const STATUS_TEXT: Record<string, string> = {
  registered: "eingetragen", waitlisted: "Reserve", cancelled: "abgemeldet", completed: "erledigt", not_needed: "nicht gebraucht", no_show: "nicht erschienen",
};

export function csvCell(value: string | number | null): string {
  let s = value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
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
  return `\uFEFF${[head.join(";"), ...lines].join("\r\n")}\r\n`;
}
