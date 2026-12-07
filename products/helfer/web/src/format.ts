const DATE = new Intl.DateTimeFormat("de-CH", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat("de-CH", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });

/** "Samstag, 12. Juni" from "2027-06-12" (a calendar date, no time zone shift). */
export const dateText = (day: string): string => DATE.format(new Date(`${day}T00:00:00Z`));
/** "Sa., 12.6." */
export const shortDate = (day: string): string => SHORT.format(new Date(`${day}T00:00:00Z`));
export const points = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ","));
export const pointsLabel = (n: number): string => `${points(n)} ${n === 1 ? "Punkt" : "Punkte"}`;

export const STATUS_TEXT: Record<string, string> = {
  registered: "Eingetragen", waitlisted: "Reserve", completed: "Durchgeführt", not_needed: "Nicht benötigt", no_show: "Nicht erschienen", cancelled: "Abgemeldet",
};
