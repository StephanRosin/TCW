/**
 * "In den Kalender" for a helper shift: an .ics file (RFC 5545; iOS/macOS, Outlook, Thunderbird) and a
 * Google Calendar link. Times are UTC instants, so no VTIMEZONE is needed. Without a fixed shift (collect
 * mode, "Einteilung folgt") the entry is an all-day event on the reported day.
 */

/** Every helper shift takes place at the club. */
export const HELFER_ORT = "Waidbadstrasse 151/b, 8037 Zürich";
/** "Meine Einsätze" of the member app: the entry links there, never to a token link. */
export const HELFER_EINSAETZE_URL = "https://helfer.sterostxc.ch/einsaetze";

export interface CalendarEntry {
  /** Stable per registration, so importing twice updates instead of duplicating. */
  uid: string;
  title: string;
  description: string;
  location: string;
  /** ISO date; used alone for an all-day event. */
  day: string;
  /** ISO instants; both set = timed event. */
  startsAt?: string;
  endsAt?: string;
}

/** Shift of "Meine Einsätze" as a calendar entry: event (+ shift), the club's address, the link to the app. */
export function helferCalendarEntry(r: { id: number; event: string; day: string; shift: { label: string; startsAt: string; endsAt: string } | null }): CalendarEntry {
  return {
    uid: `helfer-registration-${r.id}@helfer.sterostxc.ch`,
    title: r.shift ? `${r.event}: ${r.shift.label}` : r.event,
    description: `Meine Einsätze: ${HELFER_EINSAETZE_URL}`,
    location: HELFER_ORT,
    day: r.day,
    ...(r.shift ? { startsAt: r.shift.startsAt, endsAt: r.shift.endsAt } : {}),
  };
}

const MAX_OCTETS = 75;
const DAY_MS = 86_400_000;

/** 2027-06-12T07:00:00.000Z → 20270612T070000Z */
const utcBasic = (iso: string): string => new Date(iso).toISOString().replace(/\.\d{3}/, "").replace(/[-:]/g, "");
const dateBasic = (isoDay: string): string => isoDay.replaceAll("-", "");
const nextDay = (isoDay: string): string => new Date(Date.parse(`${isoDay}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** TEXT values: backslash, semicolon, comma and line breaks are escaped (RFC 5545 3.3.11). */
function escapeText(value: string): string {
  return value.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, String.raw`\n`);
}

/** Lines longer than 75 octets continue on lines starting with a space; a UTF-8 character is never split. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // Continuation lines start with a space, which counts towards their 75 octets.
    if (octets + size > MAX_OCTETS) {
      parts.push(current);
      current = " ";
      octets = 1;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n");
}

/** A complete VCALENDAR with one VEVENT; CRLF line ends, the last line included. */
export function icsCalendar(entry: CalendarEntry, stamp: Date): string {
  const timed = entry.startsAt !== undefined && entry.endsAt !== undefined;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TC Waidberg//Helfer-Anmeldung//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${entry.uid}`,
    `DTSTAMP:${utcBasic(stamp.toISOString())}`,
    ...(timed
      ? [`DTSTART:${utcBasic(entry.startsAt!)}`, `DTEND:${utcBasic(entry.endsAt!)}`]
      : [`DTSTART;VALUE=DATE:${dateBasic(entry.day)}`, `DTEND;VALUE=DATE:${dateBasic(nextDay(entry.day))}`]),
    `SUMMARY:${escapeText(entry.title)}`,
    `DESCRIPTION:${escapeText(entry.description)}`,
    `LOCATION:${escapeText(entry.location)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** Google Calendar's "create event" link; all-day events use dates with an exclusive end day. */
export function googleCalendarUrl(entry: CalendarEntry): string {
  const dates = entry.startsAt !== undefined && entry.endsAt !== undefined
    ? `${utcBasic(entry.startsAt)}/${utcBasic(entry.endsAt)}`
    : `${dateBasic(entry.day)}/${dateBasic(nextDay(entry.day))}`;
  const params = new URLSearchParams({ action: "TEMPLATE", text: entry.title, dates, details: entry.description, location: entry.location });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
