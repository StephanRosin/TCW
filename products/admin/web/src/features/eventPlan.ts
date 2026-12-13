import { sameWeekdayIn, type PlanDay, type PlanShift } from "@tcw/shared";
import type { AdminEvent, EventInput } from "../api/helferClient.js";

export type EventPlan = Omit<EventInput, "id" | "visible" | "signupsCloseAt"> & {
  days: PlanDay[];
  closeDay: string;
  closeTime: string;
};

export function blankPlan(season: number): EventPlan {
  return { season, name: "", description: "", location: "TC Waidberg", points: 1, mode: "direct",
    cancelCutoffHours: 48, closeDay: "", closeTime: "23:59", link: "", days: [] };
}

export function fromTemplate(source: AdminEvent, season: number): EventPlan {
  const days = source.days.map((d) => ({
    day: sameWeekdayIn(d.day, season), need: d.need,
    shifts: d.shifts.map(({ id, hasNeeds, label, starts, ends, min, max }) =>
      ({ label, starts, ends, min, max, sourceShiftId: hasNeeds ? id : undefined })),
    windows: d.windows.map(({ label, starts, ends }) => ({ label, starts, ends })),
  }));
  const { description, location, points, mode, link, cancelCutoffHours } = source;
  const name = source.name.replace(/\b\d{4}\b/g, (s) => s === String(source.season) ? String(season) : s);
  return { ...blankPlan(season), name, description, location, points, mode, link, cancelCutoffHours, days };
}

export function templateError(plan: EventPlan): string {
  if (plan.days.some((d) => !d.day.startsWith(`${plan.season}-`))) return "Ein kopierter Tag läge ausserhalb der Saison. Bitte leer beginnen.";
  if (new Set(plan.days.map((d) => d.day)).size !== plan.days.length) return "Zwei Tage fielen auf dasselbe Datum. Bitte leer beginnen.";
  return "";
}

export const shift = (): PlanShift => ({ label: "Vormittag", starts: "09:00", ends: "13:00", min: 2, max: 3 });

export function dateRange(start: string, end: string, season: number): string[] {
  const result: string[] = [];
  if (!start.startsWith(`${season}-`) || !end.startsWith(`${season}-`) || start > end) return result;
  const date = new Date(`${start}T12:00Z`);
  const last = new Date(`${end}T12:00Z`);
  for (; date <= last; date.setUTCDate(date.getUTCDate() + 1)) result.push(date.toISOString().slice(0, 10));
  return result;
}

export function redate(days: PlanDay[], dates: string[]): PlanDay[] {
  return dates.map((day, i) => {
    const source = days.length === dates.length ? days[i] : days.find((d) => d.day === day);
    return source ? { ...source, day } : { day, need: null, shifts: [shift()], windows: [] };
  });
}

export function dayLabel(iso: string, short = false): string {
  return new Date(`${iso}T12:00Z`).toLocaleDateString("de-CH", {
    weekday: "short", day: "numeric", month: short ? "short" : "long", timeZone: "UTC",
  });
}
export function period(days: PlanDay[]): string {
  if (!days.length) return "Datum offen";
  const fmt = new Intl.DateTimeFormat("de-CH", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return fmt.formatRange(new Date(days[0]!.day), new Date(days.at(-1)!.day));
}
export const minimum = (day: PlanDay): number => day.shifts.reduce((sum, s) => sum + s.min, 0);
export function stats(days: PlanDay[]): string[] {
  const shifts = days.flatMap((d) => d.shifts);
  const max = shifts.reduce((sum, s) => sum + s.max, 0);
  return [days.length === 1 ? "1 Einsatztag" : `${days.length} Einsatztage`,
    shifts.length === 1 ? "1 Schicht" : `${shifts.length} Schichten`,
    max === 1 ? "1 Helferplatz" : `${Number.isFinite(max) ? max : "–"} Helferplätze`];
}
export function closeInstant(plan: EventPlan): string | null {
  if (!plan.closeDay || !plan.closeTime) return null;
  const time = new Date(`${plan.closeDay}T${plan.closeTime}`);
  return Number.isFinite(time.getTime()) ? time.toISOString() : null;
}

export function planPayload(plan: EventPlan, visible: boolean) {
  const { closeDay, closeTime, days, ...event } = plan;
  return { ...event, visible, signupsCloseAt: closeDay && closeTime ? closeInstant(plan) : null,
    days: event.mode === "collect" ? days : days.map((day) => ({ ...day, need: null, windows: [] })) };
}

export interface Problem { step: number; message: string; index?: number; windows?: boolean; draftOK?: boolean }
function dayProblem(day: PlanDay, collect: boolean, index: number): Problem | undefined {
  const problem = (message: string, windows = false, draftOK = false): Problem =>
    ({ step: 2, index, windows, draftOK, message: `${dayLabel(day.day)} · ${message}` });
  for (const windows of collect ? [false, true] : [false]) {
    for (const row of windows ? day.windows : day.shifts) {
      if (!row.label.trim()) return problem("Bitte eine Bezeichnung eingeben.", windows);
      if (!row.starts || !row.ends || row.starts >= row.ends) return problem(`${row.label} muss nach dem Beginn enden.`, windows);
    }
  }
  if (day.shifts.some((s) => !Number.isInteger(s.min) || !Number.isInteger(s.max) || s.min < 0 || s.max > 99 || s.max < 1 || s.min > s.max)) {
    return problem("Prüfe Minimum und Maximum der Schichten.");
  }
  if (!collect && !day.shifts.length) return problem("Mindestens eine Schicht anlegen.", false, true);
  if (collect && day.need !== null && (!Number.isInteger(day.need) || day.need < 0 || day.need > 999)) return problem("Bedarf von 0 bis 999 angeben.");
  if (collect && !(day.need ?? minimum(day))) return problem("Helferbedarf oder Minimum fehlt.", false, true);
  return undefined;
}
export function validLink(link: string): boolean {
  if (!link.trim()) return true;
  if (!/^https:\/\//i.test(link.trim()) || !URL.canParse(link)) return false;
  const url = new URL(link);
  return !url.username && !url.password && url.href.length <= 500;
}

export function problems(plan: EventPlan): Problem[] {
  const result: Problem[] = [];
  if (!plan.name.trim()) result.push({ step: 1, message: "Gib dem Anlass einen Namen." });
  if (!Number.isInteger(plan.points * 2) || plan.points < 0 || plan.points > 20) result.push({ step: 1, message: "Wähle 0 bis 20 Punkte in halben Schritten." });
  if (!plan.days.length) result.push({ step: 2, message: "Lege den ersten Einsatztag an.", draftOK: true });
  plan.days.forEach((d, i) => {
    const problem = dayProblem(d, plan.mode === "collect", i);
    if (problem) result.push(problem);
  });
  if (!Number.isInteger(plan.cancelCutoffHours) || plan.cancelCutoffHours < 0 || plan.cancelCutoffHours > 720) {
    result.push({ step: 3, message: "Abmeldefrist von 0 bis 720 Stunden angeben." });
  }
  if (!validLink(plan.link)) result.push({ step: 3, message: "Bitte einen vollständigen HTTPS-Link angeben." });
  const last = plan.days.at(-1)?.day;
  if (plan.closeDay && (!closeInstant(plan) || (last && plan.closeDay > last))) {
    result.push({ step: 3, message: "Prüfe Datum und Uhrzeit des Anmeldeschlusses." });
  }
  return result;
}
