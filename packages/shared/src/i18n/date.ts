/** Calendar dates in the reader's locale (de-CH "4.7.2026", en-GB "04/07/2026", fr-CH "04.07.2026", it-CH "04.07.2026"). */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DOTTED_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;

/** Parses "2026-07-04" or "04.07.2026" as a local calendar day (no time zone shift); null otherwise. */
function parseDay(value: string): Date | null {
  const iso = ISO_DAY.exec(value);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const dotted = DOTTED_DAY.exec(value);
  if (dotted) return new Date(Number(dotted[3]), Number(dotted[2]) - 1, Number(dotted[1]));
  return null;
}

/** Day with month and year; unparseable input comes back unchanged. */
export function formatDay(value: string, locale: string): string {
  const day = parseDay(value.trim());
  return day ? day.toLocaleDateString(locale, { day: "numeric", month: "numeric", year: "numeric" }) : value;
}

/** Day and month only, for compact boards (de-CH "4.7.", en-GB "04/07"); unparseable input comes back unchanged. */
export function formatDayMonth(value: string, locale: string): string {
  const day = parseDay(value.trim());
  return day ? day.toLocaleDateString(locale, { day: "numeric", month: "numeric" }) : value;
}
