/** Calendar dates in the reader's locale (de-CH "04.07.2026", en-GB "04/07/2026", fr-CH "04.07.2026", it-CH "04.07.2026"). */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DOTTED_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;

/** Parses "2026-07-04" or "04.07.2026" as a local calendar day (no time zone shift); null otherwise. */
export function parseDay(value: string): Date | null {
  const iso = ISO_DAY.exec(value);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const dotted = DOTTED_DAY.exec(value);
  if (dotted) return new Date(Number(dotted[3]), Number(dotted[2]) - 1, Number(dotted[1]));
  return null;
}

const GERMAN_MONTHS = ["jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];

/** Swisstennis fixtures carry German day and month without a year ("2 Mai", "13. Juni"); null if it is not that. */
export function parseGermanDayMonth(value: string, year: number): Date | null {
  const m = /^(\d{1,2})\.?\s+(\p{L}+)\.?$/u.exec(value.trim());
  const month = m ? GERMAN_MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) : -1;
  return m && month >= 0 ? new Date(year, month, Number(m[1])) : null;
}

/** "2 Mai" as de-CH "2. Mai", en-GB "2 May", fr-CH "2 mai", it-CH "2 maggio"; other input unchanged. */
export function formatGermanDayMonth(value: string, year: number, locale: string): string {
  const day = parseGermanDayMonth(value, year);
  return day ? day.toLocaleDateString(locale, { day: "numeric", month: "long" }) : value;
}

/** Day with month and year; unparseable input comes back unchanged. */
export function formatDay(value: string, locale: string): string {
  const day = parseDay(value.trim());
  return day ? day.toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" }) : value;
}

/** Day and month only, for compact boards (de-CH "04.07.", en-GB "04/07"); unparseable input comes back unchanged. */
export function formatDayMonth(value: string, locale: string): string {
  const day = parseDay(value.trim());
  return day ? day.toLocaleDateString(locale, { day: "2-digit", month: "2-digit" }) : value;
}
