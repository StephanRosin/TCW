/** Helfer (Modul "helfer"): Schichtplaner für Anlässe mit Verfügbarkeiten, Aufgabenkatalog, Bedarf. */
import type { PlanDay } from "@tcw/shared";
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

export interface AdminShift { id: number; label: string; starts: string; ends: string; min: number; max: number; sort: number; taken: number; waitlist: number; hasNeeds: boolean }
export interface AdminWindow { id: number; label: string; starts: string; ends: string; sort: number; used: number }
export interface AdminDay {
  id: number; day: string; need: number | null; taken: number; waitlist: number;
  registered: number; completed: number; notNeeded: number; noShow: number; cancelled: number;
  shifts: AdminShift[]; windows: AdminWindow[];
}
export interface AdminEvent {
  id: number; season: number; name: string; description: string; location: string; link: string; points: number; mode: "direct" | "collect";
  visible: boolean; cancelCutoffHours: number; signupsCloseAt: string | null; registrations: number; days: AdminDay[];
}
export type EventInput = Omit<AdminEvent, "id" | "registrations" | "days"> & { id?: number };

export interface EventRegistration {
  id: number; personId: number; name: string; team: string | null; dayId: number; day: string; shiftId: number | null;
  shift: string | null; task: string | null; availability: string | null; status: string; verified: boolean; hasEmail: boolean; note: string; waitlistPosition: number | null;
}
export type StatusResult = { id: number; ok: true; status: string } | { id: number; ok: false; error: string; full?: true };

/** Server text when a shift lies outside the reported time; the admin may then assign anyway. */
export const OUTSIDE_AVAILABILITY = "Diese Schicht liegt ausserhalb der gemeldeten Zeit.";

const send = <T,>(method: string, url: string, body: unknown): Promise<T> => request<T>(url, { method, body: JSON.stringify(body) });

export const helferApi = {
  seasons: () => request<{ seasons: { year: number; current: boolean }[] }>("/api/helfer/seasons").then((d) => d.seasons),
  planner: (season: number) => request<{ events: PlannerEvent[] }>(`/api/helfer/planner?season=${season}`).then((d) => d.events),
  day: (dayId: number) => request<PlannerDay>(`/api/helfer/days/${dayId}/plan`),
  assign: (b: { registrationId: number; shiftId: number | null; taskId: number | null; override?: boolean }) => send("POST", "/api/helfer/assign", b),
  publish: (dayId: number) => send<{ assigned: number; changed: number }>("POST", `/api/helfer/days/${dayId}/publish`, {}),
  tasks: () => request<{ tasks: Task[] }>("/api/helfer/tasks").then((d) => d.tasks),
  saveTask: (t: Partial<Task> & { name: string }) => send<{ id: number }>("POST", "/api/helfer/tasks", t),
  setNeeds: (shiftId: number, needs: { taskId: number; count: number }[]) => send("PUT", `/api/helfer/shifts/${shiftId}/needs`, { needs }),
  events: (season: number) => request<{ events: AdminEvent[] }>(`/api/helfer/events?season=${season}`).then((d) => d.events),
  createPlan: (plan: Omit<EventInput, "id"> & { days: PlanDay[] }) => send<{ id: number }>("POST", "/api/helfer/event-plans", plan),
  saveEvent: (e: EventInput) => send<{ id: number }>("POST", "/api/helfer/events", e),
  deleteEvent: (id: number) => request(`/api/helfer/events/${id}`, { method: "DELETE" }),
  saveDay: (d: { id?: number; eventId: number; day: string; need: number | null }) => send<{ id: number }>("POST", "/api/helfer/days", d),
  deleteDay: (id: number) => request(`/api/helfer/days/${id}`, { method: "DELETE" }),
  saveShift: (s: { id?: number; dayId: number; label: string; starts: string; ends: string; min: number; max: number; sort?: number }) =>
    send<{ id: number }>("POST", "/api/helfer/shifts", s),
  deleteShift: (id: number) => request(`/api/helfer/shifts/${id}`, { method: "DELETE" }),
  saveWindow: (w: { id?: number; dayId: number; label: string; starts: string; ends: string; sort?: number }) => send<{ id: number }>("POST", "/api/helfer/windows", w),
  deleteWindow: (id: number) => request(`/api/helfer/windows/${id}`, { method: "DELETE" }),
  registrations: (eventId: number) => request<{ registrations: EventRegistration[] }>(`/api/helfer/events/${eventId}/registrations`).then((d) => d.registrations),
  findPersons: (q: string, season?: number) =>
    request<{ persons: { id: number; name: string; kind: string; team: string | null }[] }>(
      `/api/helfer/persons?q=${encodeURIComponent(q)}${season === undefined ? "" : `&season=${season}`}`,
    ).then((d) => d.persons),
  add: (input: { personId?: number; newPerson?: string; shiftId?: number; dayId?: number; status: "registered" | "completed"; overCapacity?: boolean }) =>
    send<{ id: number; personId: number }>("POST", "/api/helfer/registrations", input),
  move: (registrationId: number, toShiftId: number, overCapacity = false) =>
    send<{ promoted: number[] }>("POST", `/api/helfer/registrations/${registrationId}/move`, { toShiftId, overCapacity }),
  setStatus: (registrationIds: number[], to: string, overCapacity = false) =>
    send<{ results: StatusResult[] }>("POST", "/api/helfer/registrations/status", { registrationIds, to, overCapacity }).then((d) => d.results),
  copyNeeds: (dayId: number, fromDayId: number) => send<{ copied: number }>("POST", `/api/helfer/days/${dayId}/copy-needs`, { fromDayId }),
};
