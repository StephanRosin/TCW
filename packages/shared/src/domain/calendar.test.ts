import assert from "node:assert/strict";
import { test } from "node:test";
import { googleCalendarUrl, helferCalendarEntry, icsCalendar } from "./calendar.js";

const STAMP = new Date("2026-12-09T10:15:30.123Z");
// Bar 09:00–13:00 Zurich summer time = 07:00–11:00 UTC.
const shift = helferCalendarEntry({ id: 42, event: "Clubturnier", day: "2027-06-12", shift: { label: "Bar", startsAt: "2027-06-12T07:00:00.000Z", endsAt: "2027-06-12T11:00:00.000Z" } });

test("ICS: CRLF everywhere, UID, DTSTAMP, PRODID, UTC times, escaped address", () => {
  const ics = icsCalendar(shift, STAMP);
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(ics), "every line ends with CRLF");
  const lines = ics.split("\r\n");
  for (const line of ["VERSION:2.0", "UID:helfer-registration-42@helfer.sterostxc.ch", "DTSTAMP:20261209T101530Z",
    "DTSTART:20270612T070000Z", "DTEND:20270612T110000Z", "SUMMARY:Clubturnier: Bar", String.raw`LOCATION:Waidbadstrasse 151/b\, 8037 Zürich`]) {
    assert.ok(lines.includes(line), line);
  }
  assert.ok(lines.some((l) => l.startsWith("PRODID:")));
  assert.ok(!ics.includes("token"), "no token in the entry");
});

test("ICS: without a shift an all-day event with an exclusive end day", () => {
  const ics = icsCalendar(helferCalendarEntry({ id: 7, event: "Waidcup", day: "2027-07-31", shift: null }), STAMP);
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20270731\r\nDTEND;VALUE=DATE:20270801\r\n"));
});

test("ICS: long lines fold at 75 octets without splitting umlauts; text is escaped", () => {
  const title = "Grün-Weiss Helfereinsatz; Bar, Grill und Kühlschrank ".repeat(3).trim();
  const ics = icsCalendar({ ...shift, title, description: "a\\b\nc" }, STAMP);
  const encoder = new TextEncoder();
  for (const line of ics.split("\r\n")) assert.ok(encoder.encode(line).length <= 75, `too long: ${line}`);
  const unfolded = ics.replace(/\r\n /g, "");
  assert.ok(unfolded.includes(`SUMMARY:${title.replace(/[;,]/g, (c) => `\\${c}`)}\r\n`), "unfolding gives the escaped title back");
  assert.ok(!unfolded.includes("�"));
  assert.ok(unfolded.includes(String.raw`DESCRIPTION:a\\b\nc`));
});

test("Google link: UTC basic dates, all-day with the next day as end", () => {
  const url = new URL(googleCalendarUrl(shift));
  assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    action: "TEMPLATE", text: "Clubturnier: Bar", dates: "20270612T070000Z/20270612T110000Z",
    details: "Meine Einsätze: https://helfer.sterostxc.ch/einsaetze", location: "Waidbadstrasse 151/b, 8037 Zürich",
  });
  const allDay = new URL(googleCalendarUrl(helferCalendarEntry({ id: 7, event: "Waidcup", day: "2027-12-31", shift: null })));
  assert.equal(allDay.searchParams.get("dates"), "20271231/20280101");
});
