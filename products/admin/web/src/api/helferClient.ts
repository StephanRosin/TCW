/** Helfer (Modul "helfer"): Schichtplaner für Anlässe mit Verfügbarkeiten, Aufgabenkatalog, Bedarf. */
import { request } from "./adminClient.js";

export interface PlannerEvent { id: number; name: string; days: { id: number; day: string; unpublished: number }[] }
export interface PlannerShift {
  id: number; label: string; starts: string; ends: string; max: number; planned: number;
  needs: { taskId: number; task: string; count: number; planned: number }[];
}
export interface PlannerRegistration {
  id: number; personId: number; name: string; team: string | null; status: string; verified: boolean;
  wholeDay: boolean; windowIds: number[]; note: string;
  plannedShiftId: number | null; plannedTaskId: number | null; shiftId: number | null; taskId: number | null; changed: boolean;
}
export interface PlannerDay {
  id: number; day: string; eventId: number; event: string; need: number | null;
  windows: { id: number; label: string; starts: string; ends: string }[];
  shifts: PlannerShift[]; registrations: PlannerRegistration[]; unpublished: number;
}
export interface Task { id: number; name: string; description: string; colour: string | null; active: boolean; sort: number }

/** Server text when a shift lies outside the reported time; the admin may then assign anyway. */
export const OUTSIDE_AVAILABILITY = "Diese Schicht liegt ausserhalb der gemeldeten Zeit.";

const send = <T,>(method: string, url: string, body: unknown): Promise<T> => request<T>(url, { method, body: JSON.stringify(body) });

export const helferApi = {
  planner: (season: number) => request<{ events: PlannerEvent[] }>(`/api/helfer/planner?season=${season}`).then((d) => d.events),
  day: (dayId: number) => request<PlannerDay>(`/api/helfer/days/${dayId}/plan`),
  assign: (b: { registrationId: number; shiftId: number | null; taskId: number | null; override?: boolean }) => send("POST", "/api/helfer/assign", b),
  publish: (dayId: number) => send<{ assigned: number; changed: number }>("POST", `/api/helfer/days/${dayId}/publish`, {}),
  tasks: () => request<{ tasks: Task[] }>("/api/helfer/tasks").then((d) => d.tasks),
  saveTask: (t: Partial<Task> & { name: string }) => send<{ id: number }>("POST", "/api/helfer/tasks", t),
  setNeeds: (shiftId: number, needs: { taskId: number; count: number }[]) => send("PUT", `/api/helfer/shifts/${shiftId}/needs`, { needs }),
  copyNeeds: (dayId: number, fromDayId: number) => send<{ copied: number }>("POST", `/api/helfer/days/${dayId}/copy-needs`, { fromDayId }),
};
