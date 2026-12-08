/** Clock times ("18:00") the way each language writes them: de "18:00 Uhr", en "6:00 PM", fr "18h00", it "ore 18:00". */

const CLOCK = /^(\d{1,2}):(\d{2})$/;

function parts(time: string): { hour: number; minute: string } | null {
  const m = CLOCK.exec(time);
  return m ? { hour: Number(m[1]), minute: m[2]! } : null;
}

const en12 = (hour: number, minute: string): string => `${((hour + 11) % 12) + 1}:${minute}`;
const amPm = (hour: number): string => (hour < 12 ? "AM" : "PM");

/** One time; anything that is not HH:MM comes back unchanged. */
export function formatTimeBand(time: string, language: string): string {
  const p = parts(time);
  if (!p) return time;
  switch (language) {
    case "en":
      return `${en12(p.hour, p.minute)} ${amPm(p.hour)}`;
    case "fr":
      return `${String(p.hour).padStart(2, "0")}h${p.minute}`;
    case "it":
      return `ore ${time}`;
    default:
      return `${time} Uhr`;
  }
}

/** A range: de "18:00–20:00" (as the club writes shifts), en "6:00–8:00 PM" / "11:00 AM–1:00 PM", fr "18h00–20h00", it "ore 18:00–20:00". */
export function formatTimeRange(from: string, to: string, language: string): string {
  const a = parts(from);
  const b = parts(to);
  if (!a || !b) return `${from}–${to}`;
  switch (language) {
    case "en":
      return amPm(a.hour) === amPm(b.hour)
        ? `${en12(a.hour, a.minute)}–${en12(b.hour, b.minute)} ${amPm(b.hour)}`
        : `${formatTimeBand(from, "en")}–${formatTimeBand(to, "en")}`;
    case "fr":
      return `${formatTimeBand(from, "fr")}–${formatTimeBand(to, "fr")}`;
    case "it":
      return `ore ${from}–${to}`;
    default:
      return `${from}–${to}`;
  }
}
